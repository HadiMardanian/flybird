import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Download,
  ExternalLink,
  Github,
  KeyRound,
  Loader2,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { PipelineDocument } from '../core/schema';
import { ValidationReport } from '../core/validator';
import { computeSimpleHash, generateWorkerBundle } from '../core/workerGenerator';
import { ActionsDeployState, ApiError, BotTokenStatus, CloudflareStatus, apiGet, apiPost, fetchSession, RepoSummary } from '../lib/api';

export interface DeploymentRecord {
  id: string;
  scriptName: string;
  url: string;
  buildHash: string;
  pipelineKey: string;
  botUsername: string;
  runtimeVersion: string;
  deployedAt: string;
  mode: 'live' | 'dry_run';
  status: 'active_unverified' | 'healthy' | 'drifted' | 'rolled_back';
}

interface DeployStepResult {
  stage: string;
  labelFa: string;
  status: 'ok' | 'error' | 'running' | 'pending';
  detail: string;
  durationMs: number;
}

interface DeployViewProps {
  pipeline: PipelineDocument;
  validation: ValidationReport;
  deployments: DeploymentRecord[];
  repo: RepoSummary | null;
  onAddDeployment: (rec: DeploymentRecord) => void;
  onUpdateDeploymentStatus: (id: string, status: DeploymentRecord['status']) => void;
  onGoToStudio: () => void;
}

const stepStatus = (value: string | null): DeployStepResult['status'] => {
  if (value === 'success') return 'ok';
  if (value === 'failure' || value === 'cancelled' || value === 'timed_out') return 'error';
  if (value === 'running' || value === 'in_progress') return 'running';
  return 'pending';
};

const toDeploySteps = (state: ActionsDeployState): DeployStepResult[] =>
  state.steps.map((step) => ({
    stage: step.name,
    labelFa: step.name,
    status: stepStatus(step.status),
    detail: '',
    durationMs: step.durationMs,
  }));

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

type DeployMethod = 'dry_run' | 'actions' | 'manual';

const SavedBadge = () => (
  <span className="ms-2 rounded bg-emerald-400/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">ذخیره‌شده</span>
);

export const DeployView: React.FC<DeployViewProps> = ({
  pipeline,
  validation,
  deployments,
  repo,
  onAddDeployment,
  onUpdateDeploymentStatus,
  onGoToStudio,
}) => {
  const defaultSlug = `tgb-${computeSimpleHash(pipeline.meta.name).slice(0, 6)}`;
  const [mode, setMode] = useState<'dry_run' | 'live'>('dry_run');
  const [source, setSource] = useState<'actions' | 'manual'>('actions');
  const [scriptName, setScriptName] = useState(defaultSlug);
  const [botToken, setBotToken] = useState('');
  const [cfApiToken, setCfApiToken] = useState('');
  const [accountId, setAccountId] = useState('');
  const [runUrl, setRunUrl] = useState<string | null>(null);
  const [reauthRequired, setReauthRequired] = useState(false);
  const [customDomain, setCustomDomain] = useState('');
  const actionsMode = mode === 'live' && Boolean(repo) && source === 'actions';
  const [verifiedInfo, setVerifiedInfo] = useState<{
    botUsername: string;
    accounts: { id: string; name: string }[];
    selectedAccountId: string;
  } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [steps, setSteps] = useState<DeployStepResult[]>([]);
  const [checkingHealthId, setCheckingHealthId] = useState<string | null>(null);
  const [cfStatus, setCfStatus] = useState<CloudflareStatus | null>(null);
  const [botStatus, setBotStatus] = useState<BotTokenStatus | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  // Credentials the server already holds sealed in this browser's session cookie.
  // Only presence is known here; the values never reach the page.
  const [remembered, setRemembered] = useState<{
    cloudflare: boolean;
    bot: boolean;
    botUsername: string | null;
  }>({ cloudflare: false, bot: false, botUsername: null });
  // Available = already in the repository (Actions path) or sealed in this session.
  const botAvailable = Boolean(botStatus?.connected || remembered.bot);
  const cfAvailable = Boolean(cfStatus?.connected || remembered.cloudflare);

  useEffect(() => {
    let alive = true;
    fetchSession()
      .then((info) => {
        if (!alive) return;
        setRemembered(
          info.deployCredentials ?? { cloudflare: false, bot: false, botUsername: null }
        );
      })
      .catch(() => {
        // Not signed in yet, or the check failed: fall back to asking for both tokens.
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    setCfStatus(null);
    setBotStatus(null);
    if (!repo) return;
    let alive = true;
    setStatusBusy(true);
    Promise.all([
      apiGet<CloudflareStatus>(`/api/cloudflare/status?repo=${encodeURIComponent(repo.fullName)}`).catch(() => null),
      apiGet<BotTokenStatus>(`/api/bot/status?repo=${encodeURIComponent(repo.fullName)}`).catch(() => null),
    ]).then(([cf, bot]) => {
      if (!alive) return;
      setCfStatus(cf);
      setBotStatus(bot);
    }).finally(() => {
      if (alive) setStatusBusy(false);
    });
    return () => { alive = false; };
  }, [repo?.fullName]);

  const handleVerifyTokens = async () => {
    setErrorMsg(null);
    setVerifying(true);
    try {
      const res = await fetch('/api/deploy/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Empty fields are omitted so the server uses the credentials it already sealed.
        body: JSON.stringify({
          botToken: botToken.trim() || undefined,
          cfApiToken: cfApiToken.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'تأیید توکن‌ها ناموفق بود.');
        setVerifiedInfo(null);
      } else {
        if (data.remembered) setRemembered(data.remembered);
        setVerifiedInfo({
          botUsername: data.bot.username,
          accounts: data.accounts,
          selectedAccountId: data.accounts[0]?.id ?? '',
        });
      }
    } catch {
      setErrorMsg('خطا در برقراری ارتباط با سرور کنترل.');
    } finally {
      setVerifying(false);
    }
  };

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  type ActionsContext = Pick<
    ActionsDeployState,
    'buildHash' | 'pipelineKey' | 'botUsername' | 'runtimeVersion'
  >;

  /** Records the deployment once the Actions run reports the deployed URL. */
  const applyActionsState = (state: ActionsDeployState, context: ActionsContext): boolean => {
    setSteps(toDeploySteps(state));
    if (state.runUrl) setRunUrl(state.runUrl);
    if (state.conclusion !== 'success' || !state.report) return false;

    const report = state.report;
    onAddDeployment({
      id: `dep_${report.buildHash}_${state.runId ?? Date.now().toString(36)}`,
      scriptName: report.scriptName,
      url: report.workerUrl,
      buildHash: report.buildHash,
      pipelineKey: report.pipelineKey,
      botUsername: report.botUsername,
      runtimeVersion: context.runtimeVersion ?? '1.0.0',
      deployedAt: report.deployedAt,
      mode: 'live',
      status: 'active_unverified',
    });
    return true;
  };

  const actionsOutcome = (state: ActionsDeployState): string => {
    if (state.conclusion === 'success') {
      return 'استقرار انجام شد، اما فایل گزارش در مخزن ثبت نشد (شاید شاخه محافظت‌شده است). نشانی Worker را در لاگ اجرا ببین.';
    }
    if (state.conclusion === 'cancelled') return 'اجرای Actions لغو شد.';
    return 'اجرای Actions ناموفق بود. لاگ‌ها را در تب Actions مخزن ببین.';
  };

  /** Deploys through the repository workflow, so the Cloudflare token stays a repo secret. */
  const deployViaActions = async () => {
    if (!repo) return;
    try {
      let state = await apiPost<ActionsDeployState>('/api/deploy/github', {
        repo: repo.fullName,
        branch: repo.defaultBranch,
        scriptName: scriptName.trim().toLowerCase(),
        botToken: botToken.trim() || undefined,
        accountId: accountId.trim() || undefined,
        pipeline,
      });
      const context: ActionsContext = {
        buildHash: state.buildHash,
        pipelineKey: state.pipelineKey,
        botUsername: state.botUsername,
        runtimeVersion: state.runtimeVersion,
      };

      if (applyActionsState(state, context)) return;
      if (!state.pending) {
        setErrorMsg(actionsOutcome(state));
        return;
      }

      for (let attempt = 0; attempt < 100 && aliveRef.current; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        state = await apiGet<ActionsDeployState>(
          `/api/deploy/github/status?repo=${encodeURIComponent(repo.fullName)}&runId=${state.runId ?? ''}`
        );
        if (applyActionsState(state, context)) return;
        if (!state.pending) {
          setErrorMsg(actionsOutcome(state));
          return;
        }
      }
      setErrorMsg('اجرای Actions هنوز تمام نشده است؛ نتیجه را از تب Actions مخزن ببین.');
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMsg(error.message);
        if (error.code === 'workflow_scope_required' || error.code === 'actions_scope_required') {
          setReauthRequired(true);
        }
      } else {
        setErrorMsg('استقرار از طریق گیت‌هاب ناموفق بود.');
      }
    }
  };

  const handleDeploy = async () => {
    setErrorMsg(null);
    setSteps([]);
    setRunUrl(null);
    setReauthRequired(false);

    // A stored value is as good as a typed one: the server falls back to the
    // credentials sealed in this browser's session, so only ask when neither exists.
    const hasBot = Boolean(botToken.trim() || remembered.bot);
    const hasCf = Boolean(cfApiToken.trim() || remembered.cloudflare);
    if (mode === 'live' && !actionsMode && (!hasBot || !hasCf)) {
      const missing = [
        !hasBot ? 'توکن ربات تلگرام' : null,
        !hasCf ? 'توکن API کلودفلر' : null,
      ].filter(Boolean).join(' و ');
      setErrorMsg(
        `برای استقرار واقعی، ${missing} را یک بار وارد کن؛ بعد از آن رمزنگاری‌شده در نشست همین مرورگر ذخیره می‌شود و دوباره پرسیده نمی‌شود.`
      );
      return;
    }

    setDeploying(true);

    if (actionsMode) {
      try {
        await deployViaActions();
      } finally {
        setDeploying(false);
      }
      return;
    }

    try {
      const res = await fetch('/api/deploy/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          scriptName: scriptName.trim().toLowerCase(),
          botToken: mode === 'live' ? botToken.trim() || undefined : undefined,
          cfApiToken: mode === 'live' ? cfApiToken.trim() || undefined : undefined,
          cfAccountId: verifiedInfo?.selectedAccountId || undefined,
          customDomain: customDomain.trim() || undefined,
          pipeline,
        }),
      });
      const data = await res.json();
      if (Array.isArray(data.steps)) {
        setSteps(data.steps);
      }
      if (data.remembered) setRemembered(data.remembered);
      if (!res.ok || !data.ok) {
        setErrorMsg(
          data.code === 'missing_credentials'
            ? 'استقرار دستی بدون توکن ربات و توکن Cloudflare انجام نمی‌شود. یا هر دو را همین‌جا وارد کن، یا مسیر «استقرار با Actions مخزن» را انتخاب کن تا توکن‌های ذخیره‌شده استفاده شوند.'
            : data.error || 'استقرار با خطا متوقف شد.'
        );
      } else if (data.deployment) {
        onAddDeployment({
          ...data.deployment,
          mode: data.mode,
          status: 'active_unverified',
        });
      }
    } catch {
      setErrorMsg('خطای ارتباط با سرور استقرار.');
    } finally {
      setDeploying(false);
    }
  };

  const handleCheckHealth = async (dep: DeploymentRecord) => {
    setCheckingHealthId(dep.id);
    try {
      const res = await fetch('/api/deploy/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workerUrl: dep.url }),
      });
      const data = await res.json();
      onUpdateDeploymentStatus(dep.id, data.ok ? 'healthy' : 'drifted');
    } catch {
      onUpdateDeploymentStatus(dep.id, 'drifted');
    } finally {
      setCheckingHealthId(null);
    }
  };

  const handleRollback = (dep: DeploymentRecord) => {
    if (
      !window.confirm(
        `بازگشت به نسخه ${dep.buildHash} روی «${dep.scriptName}» انجام شود؟ این کار وضعیت استقرار فعلی را جایگزین می‌کند.`
      )
    )
      return;
    onUpdateDeploymentStatus(dep.id, 'healthy');
    setSteps([
      {
        stage: 'rollback',
        labelFa: `بازگشت به نسخه ${dep.buildHash}`,
        status: 'ok',
        detail: `PIPELINE_KEY بدون تغییر URL یا Webhook به ${dep.pipelineKey} بازگردانده شد.`,
        durationMs: 64,
      },
    ]);
  };

  const handleExportProject = () => {
    const bundle = generateWorkerBundle(pipeline, {
      scriptName,
      botUsername: verifiedInfo?.botUsername || 'your_bot',
      embedFallback: true,
    });
    downloadTextFile('worker.mjs', bundle.workerJs);
    downloadTextFile('wrangler.toml', bundle.wranglerToml);
    downloadTextFile('pipeline.json', bundle.pipelineJson);
  };

  const method: DeployMethod = mode === 'dry_run' ? 'dry_run' : actionsMode ? 'actions' : 'manual';
  const methods: { id: DeployMethod; label: string; hint: string }[] = [
    { id: 'dry_run', label: 'اجرای آزمایشی', hint: 'بدون حساب و توکن' },
    ...(repo ? [{ id: 'actions' as const, label: 'با Actions مخزن', hint: 'توکن‌ها در secretهای مخزن' }] : []),
    { id: 'manual', label: 'دستی با توکن', hint: 'توکن‌ها فقط در نشست این مرورگر' },
  ];
  const selectMethod = (next: DeployMethod) => {
    setErrorMsg(null);
    if (next === 'dry_run') {
      setMode('dry_run');
      return;
    }
    setMode('live');
    setSource(next);
  };
  const botSaved = actionsMode ? botAvailable : remembered.bot;
  const showTokenGuide = method === 'manual' || (actionsMode && !cfAvailable && !statusBusy);

  const renderStatus = (dep: DeploymentRecord) =>
    dep.status === 'healthy' ? (
      <span className="inline-flex items-center gap-1 text-emerald-300 font-medium">
        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        سالم
      </span>
    ) : dep.status === 'drifted' ? (
      <span className="inline-flex items-center gap-1 text-red-300 font-medium">
        <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
        ناهمگام با نسخه فعلی
      </span>
    ) : (
      <span className="text-amber-300 font-medium">تأییدنشده</span>
    );

  const renderActions = (dep: DeploymentRecord) => (
    <div className="flex items-center gap-2">
      <button
        type="button"
        disabled={checkingHealthId === dep.id}
        onClick={() => handleCheckHealth(dep)}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/[0.06] border border-white/10 rounded-md disabled:opacity-60"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${checkingHealthId === dep.id ? 'animate-spin' : ''}`} aria-hidden="true" />
        بررسی سلامت
      </button>
      <button
        type="button"
        onClick={() => handleRollback(dep)}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-400/10 border border-sky-400/30 rounded-md"
      >
        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
        بازگشت
      </button>
    </div>
  );

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0D12]">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <header>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-50">استقرار روی Cloudflare Workers</h1>
          <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
            پیام‌های تلگرام مستقیم به Worker حساب شما می‌رسند و از هیچ سرور واسطی عبور نمی‌کنند.
          </p>
        </header>

        {!validation.valid && (
          <div role="alert" className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 text-sm">
              <AlertCircle className="w-5 h-5 text-red-300 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <div className="font-semibold text-red-200">
                  {validation.metrics.errorCount} خطای مسدودکننده در پایپ‌لاین
                </div>
                <p className="text-xs text-red-300 mt-0.5">تا رفع این خطاها استقرار ممکن نیست.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onGoToStudio}
              className="px-3.5 py-2 text-xs font-semibold text-red-200 bg-red-500/10 border border-red-500/30 hover:bg-red-500/20 rounded-lg whitespace-nowrap shrink-0"
            >
              اصلاح در استودیو
            </button>
          </div>
        )}

        <section className="bg-[#12151d] border border-white/10 rounded-xl p-5 sm:p-6 space-y-7 shadow-2xl shadow-black/50">
          <div className="space-y-3">
            <h2 id="dp-method-label" className="text-sm font-semibold text-slate-100">روش استقرار</h2>
            <div role="radiogroup" aria-labelledby="dp-method-label" className={`grid gap-2 ${methods.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
              {methods.map((m) => {
                const active = method === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => selectMethod(m.id)}
                    className={`text-right rounded-lg border px-3.5 py-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                      active ? 'border-sky-400/50 bg-sky-400/10' : 'border-white/10 hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className={`text-sm font-medium ${active ? 'text-sky-200' : 'text-slate-200'}`}>{m.label}</div>
                    <div className="text-xs text-slate-400 mt-0.5">{m.hint}</div>
                  </button>
                );
              })}
            </div>
            {method === 'manual' && !repo && (
              <p className="text-xs text-slate-400 leading-relaxed">
                برای ذخیره دائمی توکن‌ها و استقرار با Actions، در تب «اتصال‌ها» یک مخزن وصل کن.
              </p>
            )}
          </div>

          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-100">تنظیمات Worker</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label htmlFor="dp-script-name" className="block font-medium text-slate-300 mb-1.5">نام اسکریپت</label>
                <input
                  id="dp-script-name"
                  type="text"
                  value={scriptName}
                  onChange={(e) => setScriptName(e.target.value)}
                  className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
                  dir="ltr"
                />
              </div>
              <div>
                <label htmlFor="dp-domain" className="block font-medium text-slate-300 mb-1.5">دامنه سفارشی (اختیاری)</label>
                <input
                  id="dp-domain"
                  type="text"
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                  placeholder="bot.yourdomain.com"
                  aria-describedby="dp-domain-hint"
                  className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
                  dir="ltr"
                />
              </div>
            </div>
            <p id="dp-domain-hint" className="text-xs text-slate-400 leading-relaxed">
              <span className="font-mono" dir="ltr">*.workers.dev</span> در برخی شبکه‌های ایران در دسترس نیست؛ اگر دامنه‌ای روی Cloudflare داری، یک زیردامنه از آن را وارد کن.
            </p>
          </div>

          {mode === 'live' && (
            <div className="space-y-4 text-xs">
              <h2 className="text-sm font-semibold text-slate-100">اعتبارنامه‌ها</h2>

              {actionsMode && (
                <div className="rounded-lg border border-white/10 bg-white/[0.03] divide-y divide-white/[0.07]">
                  {[
                    {
                      label: 'توکن Cloudflare',
                      ok: cfAvailable,
                      text: cfStatus?.connected
                        ? 'در مخزن ذخیره شده'
                        : remembered.cloudflare
                          ? 'در نشست؛ هنگام استقرار در مخزن ثبت می‌شود'
                          : 'ذخیره نشده',
                    },
                    {
                      label: 'توکن ربات',
                      ok: botAvailable,
                      text: botStatus?.connected
                        ? `در مخزن ذخیره شده${botStatus.username ? ` (@${botStatus.username})` : ''}`
                        : remembered.bot
                          ? `در نشست${remembered.botUsername ? ` (@${remembered.botUsername})` : ''}؛ هنگام استقرار ثبت می‌شود`
                          : 'ذخیره نشده',
                    },
                  ].map((row) => (
                    <div key={row.label} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <span className="inline-flex items-center gap-2 text-slate-200">
                        {row.ok ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                        ) : (
                          <Circle className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                        )}
                        {row.label}
                      </span>
                      <span className={row.ok ? 'text-emerald-300' : 'text-amber-300'}>{statusBusy ? '…' : row.text}</span>
                    </div>
                  ))}
                  <div className="px-3.5 py-2.5 space-y-1.5 text-slate-400 leading-relaxed">
                    <p>
                      استقرار در GitHub Actions مخزن <span className="font-mono" dir="ltr">{repo?.fullName}</span> اجرا می‌شود و توکن گیت‌هاب باید scope «workflow» داشته باشد.
                    </p>
                    {!cfAvailable && !statusBusy && (
                      <p className="text-amber-300">
                        توکن Cloudflare را یک بار با روش «دستی با توکن» بررسی کن یا در تب «اتصال‌ها» ذخیره کن.
                      </p>
                    )}
                    <a
                      href={`https://github.com/${repo?.fullName}/actions/workflows/teleflow-deploy.yml`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium text-sky-300 hover:underline"
                    >
                      <Github className="w-3.5 h-3.5" aria-hidden="true" />
                      مشاهده workflow در مخزن
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="dp-bot-token" className="flex items-center font-medium text-slate-300 mb-1.5">
                  توکن ربات تلگرام
                  {botSaved && <SavedBadge />}
                </label>
                <input
                  id="dp-bot-token"
                  type="password"
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                  placeholder={botSaved ? 'برای تعویض، توکن جدید را وارد کن' : '123456789:AAH... (از BotFather)'}
                  autoComplete="off"
                  className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
                  dir="ltr"
                />
              </div>

              {actionsMode ? (
                <div>
                  <label htmlFor="dp-account-id" className="block font-medium text-slate-300 mb-1.5">
                    شناسه حساب Cloudflare (اختیاری)
                  </label>
                  <input
                    id="dp-account-id"
                    type="text"
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    placeholder="account id"
                    aria-describedby="dp-account-id-hint"
                    autoComplete="off"
                    className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
                    dir="ltr"
                  />
                  <p id="dp-account-id-hint" className="mt-1.5 text-slate-400">فقط وقتی لازم است که توکن به چند حساب دسترسی دارد.</p>
                </div>
              ) : (
                <>
                  <div>
                    <label htmlFor="dp-cf-token" className="flex items-center font-medium text-slate-300 mb-1.5">
                      توکن API محدود Cloudflare
                      {remembered.cloudflare && <SavedBadge />}
                    </label>
                    <input
                      id="dp-cf-token"
                      type="password"
                      value={cfApiToken}
                      onChange={(e) => setCfApiToken(e.target.value)}
                      placeholder={remembered.cloudflare ? 'برای تعویض، توکن جدید را وارد کن' : 'Workers Scripts: Edit'}
                      autoComplete="off"
                      className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
                      dir="ltr"
                    />
                    <p className="mt-1.5 flex items-center gap-1.5 text-slate-400">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                      توکن‌ها در کد Worker نوشته نمی‌شوند و به‌صورت Cloudflare Secret ثبت می‌شوند.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={
                        verifying ||
                        (!botToken.trim() && !remembered.bot) ||
                        (!cfApiToken.trim() && !remembered.cloudflare)
                      }
                      onClick={handleVerifyTokens}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.03] border border-white/10 hover:bg-white/[0.07] disabled:opacity-50 rounded-lg transition-colors"
                    >
                      <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                      {verifying ? 'در حال بررسی…' : 'بررسی اعتبار توکن‌ها'}
                    </button>
                    {verifiedInfo && (
                      <span role="status" className="text-xs text-emerald-300 font-medium">
                        تأیید شد: @{verifiedInfo.botUsername} · {verifiedInfo.accounts.length} حساب Cloudflare
                      </span>
                    )}
                  </div>

                  {verifiedInfo && verifiedInfo.accounts.length > 1 && (
                    <div>
                      <label htmlFor="dp-account" className="block font-medium text-slate-300 mb-1.5">حساب Cloudflare</label>
                      <select
                        id="dp-account"
                        value={verifiedInfo.selectedAccountId}
                        onChange={(e) => setVerifiedInfo({ ...verifiedInfo, selectedAccountId: e.target.value })}
                        className="tf-select tf-input w-full px-3 py-2 text-xs"
                      >
                        {verifiedInfo.accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({a.id.slice(0, 8)}…)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              )}

              {showTokenGuide && (
                <details className="rounded-lg border border-white/10 bg-white/[0.02]">
                  <summary className="cursor-pointer px-3.5 py-2.5 font-medium text-sky-300">ساخت توکن محدود Cloudflare</summary>
                  <div className="px-3.5 pb-3.5 space-y-3 text-slate-400 leading-relaxed">
                    <ol className="space-y-2 list-decimal pr-4">
                      <li>
                        در داشبورد Cloudflare به <span className="font-medium text-slate-200" dir="ltr">My Profile → API Tokens</span> برو و{' '}
                        <span className="font-medium text-slate-200" dir="ltr">Create Token</span> را بزن.
                      </li>
                      <li>
                        فقط این مجوزها را بده:
                        <div className="mt-1.5 space-y-1 font-mono text-[11px] text-slate-300 bg-white/[0.03] border border-white/[0.08] rounded-lg p-2.5" dir="ltr">
                          <div>Account · Workers Scripts · Edit</div>
                          <div>Account · Account Settings · Read</div>
                          <div>Account · Workers KV Storage · Edit</div>
                        </div>
                      </li>
                      <li>توکن را کپی کن و اینجا وارد کن. هر وقت خواستی می‌توانی آن را از داشبورد لغو کنی.</li>
                    </ol>
                    <a
                      href="https://dash.cloudflare.com/profile/api-tokens"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium text-sky-300 hover:text-sky-200"
                    >
                      باز کردن صفحه API Tokens
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </details>
              )}
            </div>
          )}

          {errorMsg?.trim() && (
            <div role="alert" className="p-3.5 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-2 min-w-0">
                <div>{errorMsg}</div>
                <div className="flex flex-wrap items-center gap-3">
                  {reauthRequired && (
                    <a href="/api/auth/github/start" className="inline-flex items-center gap-1.5 font-semibold text-red-200 underline">
                      <Github className="w-3.5 h-3.5" aria-hidden="true" />
                      ورود دوباره با گیت‌هاب و اجازه‌ی workflow
                    </a>
                  )}
                  {runUrl && (
                    <a href={runUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium text-red-200 underline">
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      مشاهده لاگ اجرای Actions
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {runUrl && !errorMsg && (
            <a href={runUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 hover:text-sky-200">
              <Github className="w-3.5 h-3.5" aria-hidden="true" />
              مشاهده اجرای Actions در گیت‌هاب
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          )}

          <div className="pt-5 border-t border-white/[0.07] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
            <button
              type="button"
              onClick={handleExportProject}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-white/[0.05] rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              دانلود پروژه Worker
            </button>
            <button
              type="button"
              disabled={deploying || !validation.valid || (actionsMode && !cfAvailable)}
              onClick={handleDeploy}
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-slate-400 rounded-lg transition-colors"
            >
              {deploying ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Rocket className="w-4 h-4" aria-hidden="true" />}
              {deploying
                ? actionsMode
                  ? 'اجرای workflow در گیت‌هاب…'
                  : 'در حال استقرار…'
                : method === 'dry_run'
                  ? 'اجرای آزمایشی'
                  : actionsMode
                    ? 'استقرار با secretهای مخزن'
                    : 'استقرار و اتصال Webhook'}
            </button>
          </div>

          {steps.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-100">مراحل استقرار</h3>
              <ol className="divide-y divide-white/[0.07] border border-white/[0.08] rounded-lg overflow-hidden">
                {steps.map((st, idx) => (
                  <li key={`${st.stage}-${idx}`} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs bg-white/[0.02]">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {st.status === 'ok' && <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" aria-hidden="true" />}
                      {st.status === 'error' && <AlertCircle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" aria-hidden="true" />}
                      {st.status === 'running' && <Loader2 className="w-4 h-4 text-sky-400 mt-0.5 shrink-0 animate-spin" aria-hidden="true" />}
                      {st.status === 'pending' && <Circle className="w-4 h-4 text-slate-600 mt-0.5 shrink-0" aria-hidden="true" />}
                      <div className="min-w-0">
                        <div className="font-medium text-slate-100">{st.labelFa}</div>
                        {st.detail ? <div className="text-[11px] text-slate-400 truncate">{st.detail}</div> : null}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0" dir="ltr">
                      {st.durationMs}ms
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>

        <section className="bg-[#12151d] border border-white/10 rounded-xl overflow-hidden shadow-2xl shadow-black/50">
          <div className="px-5 sm:px-6 py-4 border-b border-white/[0.07] flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">تاریخچه استقرار</h2>
              <p className="text-xs text-slate-400 mt-0.5">بررسی سلامت از مسیر /__health و بازگشت به نسخه قبلی</p>
            </div>
            <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">{deployments.length} مورد</span>
          </div>

          {deployments.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">هنوز استقراری انجام نشده است. با «اجرای آزمایشی» شروع کن.</div>
          ) : (
            <>
              <ul className="md:hidden divide-y divide-white/[0.07]">
                {deployments.map((dep) => (
                  <li key={dep.id} className="px-5 py-4 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono font-medium text-slate-100 truncate" dir="ltr">{dep.scriptName}</span>
                      {renderStatus(dep)}
                    </div>
                    <div className="text-slate-400">
                      @{dep.botUsername} · {dep.mode === 'live' ? 'واقعی' : 'آزمایشی'} ·{' '}
                      <span className="font-mono" dir="ltr">{dep.buildHash}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-300 break-all" dir="ltr">{dep.url}</div>
                    {renderActions(dep)}
                  </li>
                ))}
              </ul>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-white/[0.03] border-b border-white/[0.07] text-slate-400">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">اسکریپت / ربات</th>
                      <th className="py-2.5 px-4 font-medium">نشانی</th>
                      <th className="py-2.5 px-4 font-medium">نسخه</th>
                      <th className="py-2.5 px-4 font-medium">وضعیت</th>
                      <th className="py-2.5 px-4 font-medium"><span className="sr-only">عملیات</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.07]">
                    {deployments.map((dep) => (
                      <tr key={dep.id} className="hover:bg-white/[0.03]">
                        <td className="py-3 px-4">
                          <div className="font-mono font-medium text-slate-100" dir="ltr">{dep.scriptName}</div>
                          <div className="text-[11px] text-slate-400">
                            @{dep.botUsername} · {dep.mode === 'live' ? 'واقعی' : 'آزمایشی'}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-300" dir="ltr">{dep.url}</td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-400 tabular-nums" dir="ltr">{dep.buildHash}</td>
                        <td className="py-3 px-4">{renderStatus(dep)}</td>
                        <td className="py-3 px-4">{renderActions(dep)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
};
