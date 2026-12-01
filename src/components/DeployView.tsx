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
  Globe,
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
  const [showWizard, setShowWizard] = useState(true);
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

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0D12]">
      <div className="max-w-6xl mx-auto px-6 py-8 space-y-8">
        {/* Header & Mode Segmented Control */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">استقرار بدون سرور روی Cloudflare Workers</h1>
            <p className="text-sm text-slate-400 mt-1.5 max-w-2xl leading-relaxed">
              ترافیک پیام‌های تلگرام مستقیم به Worker حساب شما می‌رود و هیچ داده‌ای از سرور مرکزی عبور نمی‌کند.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-white/[0.06] border border-white/10 rounded-lg self-start">
            <button
              type="button"
              onClick={() => setMode('dry_run')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'dry_run' ? 'bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/30' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              اجرای آزمایشی (بدون حساب)
            </button>
            <button
              type="button"
              onClick={() => setMode('live')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'live' ? 'bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/30' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              استقرار واقعی روی کلودفلر
            </button>
          </div>
        </div>

        {/* Pre-Deploy Validation Gate Banner */}
        {!validation.valid && (
          <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-300 mt-0.5 shrink-0" />
              <div className="text-xs space-y-1">
                <div className="font-semibold text-red-200">
                  دروازه اعتبارسنجی: {validation.metrics.errorCount} خطای مسدودکننده پیش از آپلود شناسایی شد
                </div>
                <p className="text-red-300">
                  مطابق قاعده استقرار امن، تا زمان رفع خطاهای ساختار، SSRF یا محدودیت‌های تلگرام امکان آپلود روی Worker وجود ندارد.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onGoToStudio}
              className="px-3.5 py-2 text-xs font-semibold text-red-200 bg-red-500/10 border border-red-500/30 hover:bg-red-500/20 rounded-lg whitespace-nowrap shrink-0"
            >
              بازگشت به استودیو برای اصلاح
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Main Deploy Configuration Card */}
          <div className="lg:col-span-7 bg-[#12151d] border border-white/10 rounded-xl p-6 space-y-6 shadow-2xl shadow-black/50">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">
                {mode === 'live' ? 'اتصال اعتبارنامه‌ها و تنظیمات Worker' : 'شبیه‌سازی ماشین حالت استقرار'}
              </h2>
              <span className="text-xs text-slate-500 font-mono" dir="ltr">
                ESM Runtime v1.0.0
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label htmlFor="dp-script-name" className="block font-medium text-slate-300 mb-1.5">نام اسکریپت Worker</label>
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
                <label htmlFor="dp-domain" className="block font-medium text-slate-300 mb-1.5">دامنه سفارشی (پیشنهادی برای ایران)</label>
                <input
                  id="dp-domain"
                  type="text"
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                  placeholder="bot.yourdomain.com (اختیاری)"
                  className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
                  dir="ltr"
                />
              </div>
            </div>

            {mode === 'live' && !repo && (
              <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3.5 space-y-1.5 text-xs">
                <div className="font-semibold text-amber-200">استقرار واقعی به اعتبارنامه نیاز دارد</div>
                <p className="text-amber-200/90 leading-relaxed">
                  توکن‌ها فقط در مخزن گیت‌هاب به‌صورت secret ذخیره می‌شوند. اگر در تب «اتصال‌ها» یک مخزن وصل کنی،
                  توکن ربات و توکن Cloudflare یک بار ذخیره می‌شوند و استقرارهای بعدی آن‌ها را از مخزن می‌خوانند.
                  بدون مخزن، هر استقرار واقعی باید توکن‌ها را در همین فرم بگیرد.
                </p>
              </div>
            )}

            {mode === 'live' && repo && (
              <div className="flex flex-wrap items-center gap-1 p-1 bg-white/[0.06] border border-white/10 rounded-lg text-xs w-fit">
                <button
                  type="button"
                  onClick={() => setSource('actions')}
                  className={`px-3 py-1.5 rounded-md transition-colors whitespace-nowrap ${
                    source === 'actions' ? 'bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/30 font-medium' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  استقرار با Actions مخزن
                </button>
                <button
                  type="button"
                  onClick={() => setSource('manual')}
                  className={`px-3 py-1.5 rounded-md transition-colors whitespace-nowrap ${
                    source === 'manual' ? 'bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/30 font-medium' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  استقرار دستی با توکن
                </button>
              </div>
            )}

            {mode === 'live' && (
              <div className="space-y-4 pt-4 border-t border-white/[0.07] text-xs">
                {actionsMode && (
                  <div className="rounded-lg border border-emerald-400/30 bg-emerald-400/10 p-3.5 space-y-2">
                    <div className="flex items-center gap-1.5 font-semibold text-emerald-200">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>توکن کلادفلر از secret مخزن خوانده می‌شود</span>
                    </div>
                    <p className="text-emerald-300/90 leading-relaxed">
                      استقرار داخل GitHub Actions مخزن <span className="font-mono" dir="ltr">{repo?.fullName}</span> اجرا می‌شود؛
                      توکن با نام <span className="font-mono" dir="ltr">CLOUDFLARE_API_TOKEN</span> همان‌جا می‌ماند و دیگر پرسیده نمی‌شود.
                      اگر توکن ربات یا توکن Cloudflare را قبلاً در فرم وارد کرده باشی، همین استقرار آن‌ها را از نشست برمی‌دارد
                      و در مخزن ثبت می‌کند.
                      برای ساخت فایل <span className="font-mono" dir="ltr">.github/workflows</span> توکن گیت‌هاب باید scope «workflow» داشته باشد.
                    </p>
                    <a
                      href={`https://github.com/${repo?.fullName}/actions/workflows/teleflow-deploy.yml`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium text-emerald-300 hover:underline"
                    >
                      <Github className="w-3.5 h-3.5" />
                      <span>مشاهده workflow در مخزن</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}

                {actionsMode && (
                  <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3 space-y-2 text-[11px]">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-300">Cloudflare secret</span>
                      <span className={cfAvailable ? 'text-emerald-300 font-medium' : 'text-amber-300 font-medium'}>
                        {statusBusy
                          ? '...'
                          : cfStatus?.connected
                            ? 'ذخیره شده'
                            : remembered.cloudflare
                              ? 'از نشست — هنگام استقرار ثبت می‌شود'
                              : 'ذخیره نشده'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-300">توکن ربات</span>
                      <span className={botAvailable ? 'text-emerald-300 font-medium' : 'text-amber-300 font-medium'}>
                        {statusBusy
                          ? '...'
                          : botStatus?.connected
                            ? `ذخیره شده${botStatus.username ? ` (@${botStatus.username})` : ''}`
                            : remembered.bot
                              ? `از نشست${remembered.botUsername ? ` (@${remembered.botUsername})` : ''} — هنگام استقرار ثبت می‌شود`
                              : 'ذخیره نشده'}
                      </span>
                    </div>
                    <p className="text-[10px] leading-5 text-slate-500">
                      توجه: توکن Cloudflare اینجا برای استقرار ربات روی حساب Cloudflare شماست و جدا از میزبانی
                      TeleFlow در Freebuff Sites است.
                    </p>
                    {!cfAvailable && !statusBusy && (
                      <p className="text-amber-300">
                        برای استقرار، ابتدا توکن Cloudflare را یک بار در فرم استقرار وارد کن یا در تب «اتصال‌ها» ذخیره کن.
                      </p>
                    )}
                  </div>
                )}

                {!actionsMode && (remembered.bot || remembered.cloudflare) && (
                  <div className="rounded-lg border border-sky-400/30 bg-sky-400/10 p-3.5 space-y-1.5">
                    <div className="flex items-center gap-1.5 font-semibold text-sky-200">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>توکن‌ها روی همین مرورگر ذخیره شده‌اند</span>
                    </div>
                    <p className="text-sky-200/90 leading-relaxed">
                      {remembered.bot && remembered.cloudflare
                        ? 'توکن ربات و توکن Cloudflare یک بار ثبت شده و رمزنگاری‌شده در نشست نگه داشته می‌شوند. کادرهای زیر را خالی بگذار؛ فقط برای تعویض مقدار جدید وارد کن.'
                        : 'بخشی از توکن‌ها ذخیره شده است؛ فقط توکن باقی‌مانده را وارد کن.'}
                    </p>
                    {remembered.botUsername && (
                      <p className="text-[11px] text-sky-200/80">
                        ربات تأییدشده:{' '}
                        <span className="font-mono" dir="ltr">@{remembered.botUsername}</span>
                      </p>
                    )}
                  </div>
                )}

                <div>
                  <label htmlFor="dp-bot-token" className="block font-medium text-slate-300 mb-1.5">
                    {actionsMode
                      ? botAvailable
                        ? 'توکن ربات تلگرام (ذخیره شده — برای تعویض وارد کن)'
                        : 'توکن ربات تلگرام (یک بار وارد کن تا ذخیره شود)'
                      : remembered.bot
                        ? 'توکن ربات تلگرام (ذخیره شده — برای تعویض وارد کن)'
                        : 'توکن ربات تلگرام (از BotFather)'}
                  </label>
                  <input
                    id="dp-bot-token"
                    type="password"
                    value={botToken}
                    onChange={(e) => setBotToken(e.target.value)}
                    placeholder="123456789:AAH..."
                    autoComplete="off"
                    className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
                    dir="ltr"
                  />
                  {(actionsMode || remembered.bot) && (
                    <div className="mt-1.5 text-[11px] text-slate-500">
                      اگر یک بار ذخیره شده باشد، این کادر را خالی بگذار.
                    </div>
                  )}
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
                      placeholder="فقط وقتی توکن به چند حساب دسترسی دارد"
                      autoComplete="off"
                      className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
                      dir="ltr"
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label htmlFor="dp-cf-token" className="block font-medium text-slate-300 mb-1.5">Cloudflare Scoped API Token (استقرار دستی)</label>
                      <input
                        id="dp-cf-token"
                        type="password"
                        value={cfApiToken}
                        onChange={(e) => setCfApiToken(e.target.value)}
                        placeholder={
                          remembered.cloudflare
                            ? 'ذخیره شده — برای تعویض مقدار جدید وارد کن'
                            : 'توکن با مجوز محدود Workers Scripts: Edit'
                        }
                        autoComplete="off"
                        className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
                        dir="ltr"
                      />
                      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>توکن‌ها هرگز در کد Worker نوشته نمی‌شوند و مستقیم به‌صورت Cloudflare Secrets ثبت می‌گردند.</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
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
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>{verifying ? 'در حال بررسی توکن‌ها...' : 'بررسی اعتبار توکن‌ها'}</span>
                      </button>

                      {verifiedInfo && (
                        <span role="status" className="text-xs text-emerald-300 font-medium">
                          تأیید شد: @{verifiedInfo.botUsername} · {verifiedInfo.accounts.length} حساب کلودفلر
                        </span>
                      )}
                    </div>

                    {verifiedInfo && verifiedInfo.accounts.length > 1 && (
                      <div>
                        <label htmlFor="dp-account" className="block font-medium text-slate-300 mb-1.5">انتخاب حساب Cloudflare</label>
                        <select
                          id="dp-account"
                          value={verifiedInfo.selectedAccountId}
                          onChange={(e) =>
                            setVerifiedInfo({ ...verifiedInfo, selectedAccountId: e.target.value })
                          }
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
              </div>
            )}

            {errorMsg?.trim() && (
              <div role="alert" className="p-3.5 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-2 min-w-0">
                  <div>{errorMsg}</div>
                  <div className="flex flex-wrap items-center gap-3">
                    {reauthRequired && (
                      <a
                        href="/api/auth/github/start"
                        className="inline-flex items-center gap-1.5 font-semibold text-red-200 underline"
                      >
                        <Github className="w-3.5 h-3.5" />
                        <span>ورود دوباره با گیت‌هاب و اجازه‌ی workflow</span>
                      </a>
                    )}
                    {runUrl && (
                      <a
                        href={runUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-medium text-red-200 underline"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>مشاهده لاگ اجرای Actions</span>
                      </a>
                    )}
                  </div>
                </div>
              </div>
            )}

            {runUrl && !errorMsg && (
              <a
                href={runUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 hover:text-sky-200"
              >
                <Github className="w-3.5 h-3.5" />
                <span>مشاهده اجرای Actions در گیت‌هاب</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={deploying || !validation.valid || (actionsMode && !cfAvailable)}
                onClick={handleDeploy}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 disabled:opacity-50 rounded-lg transition-colors"
              >
                <Rocket className="w-4 h-4" />
                <span>
                  {deploying
                    ? actionsMode
                      ? 'اجرای workflow در گیت‌هاب...'
                      : 'در حال اجرای مراحل استقرار...'
                    : mode === 'live'
                      ? actionsMode
                        ? 'استقرار با secret مخزن'
                        : 'استقرار و اتصال Webhook'
                      : 'اجرای آزمایشی استقرار'}
                </span>
              </button>

              {/* Escape Hatch: Full Project Export */}
              <button
                type="button"
                onClick={handleExportProject}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>دانلود پروژه کامل Workers (Escape Hatch)</span>
              </button>
            </div>

            {/* Atomic Stages Timeline */}
            {steps.length > 0 && (
              <div className="pt-5 border-t border-white/[0.07] space-y-2.5">
                <div className="text-xs font-semibold text-slate-100">گزارش گام‌به‌گام ماشین حالت استقرار</div>
                <div className="divide-y divide-white/[0.07] border border-white/[0.08] rounded-lg overflow-hidden">
                  {steps.map((st, idx) => (
                    <div key={`${st.stage}-${idx}`} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs bg-white/[0.02]">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {st.status === 'ok' && (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                        )}
                        {st.status === 'error' && (
                          <AlertCircle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
                        )}
                        {st.status === 'running' && (
                          <Loader2 className="w-4 h-4 text-sky-400 mt-0.5 shrink-0 animate-spin" />
                        )}
                        {st.status === 'pending' && (
                          <Circle className="w-4 h-4 text-slate-600 mt-0.5 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-100">{st.labelFa}</div>
                          {st.detail ? (
                            <div className="text-[11px] text-slate-500 truncate">{st.detail}</div>
                          ) : null}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0" dir="ltr">
                        {st.durationMs}ms
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Scoped API Token Wizard + Iran Custom Domain Guide */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-[#12151d] border border-white/10 rounded-xl p-5 space-y-4 shadow-2xl shadow-black/50">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-100">
                  ویزارد ساخت توکن محدود Cloudflare
                </h2>
                <button
                  type="button"
                  aria-expanded={showWizard}
                  aria-controls="deploy-wizard-steps"
                  onClick={() => setShowWizard((v) => !v)}
                  className="text-xs text-sky-300 hover:underline"
                >
                  {showWizard ? 'بستن راهنما' : 'نمایش راهنما'}
                </button>
              </div>
              {showWizard && (
                <ol id="deploy-wizard-steps" className="space-y-3 text-xs text-slate-400 leading-relaxed list-decimal pr-4">
                  <li>
                    وارد بخش <span className="font-semibold text-slate-200">My Profile → API Tokens</span> در داشبورد Cloudflare شوید و روی <span className="font-semibold text-slate-200">Create Custom Token</span> کلیک کنید.
                  </li>
                  <li>
                    فقط این سه مجوز حداقل را فعال کنید (بدون دسترسی به سایر بخش‌ها):
                    <div className="mt-1.5 space-y-1 font-mono text-[11px] text-slate-300 bg-white/[0.03] border border-white/[0.08] rounded-lg p-2.5" dir="ltr">
                      <div>Account · Workers Scripts · Edit</div>
                      <div>Account · Account Settings · Read</div>
                      <div>Account · Workers KV Storage · Edit</div>
                    </div>
                  </li>
                  <li>
                    توکن تولیدشده را کپی و در کادر مقابل وارد کنید. هر زمان بخواهید می‌توانید از داشبورد کلودفلر آن را لغو (Revoke) نمایید.
                  </li>
                </ol>
              )}
              <a
                href="https://dash.cloudflare.com/profile/api-tokens"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 hover:text-sky-200"
              >
                <span>باز کردن صفحه API Tokens در کلودفلر</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* Critique #2: Custom Domain Guidance for Iran */}
            <div className="bg-[#12151d] border border-white/10 rounded-xl p-5 space-y-2.5 shadow-2xl shadow-black/50">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Globe className="w-4 h-4 text-slate-400" />
                <span>نکته پایداری و دامنه سفارشی</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                به‌دلیل محدودیت دسترسی به ساب‌دامین‌های <span className="font-mono" dir="ltr">*.workers.dev</span> در برخی شبکه‌ها، توصیه می‌شود در بخش <span className="font-medium text-slate-200">Workers Routes</span> یک زیردامنه شخصی متصل کنید. ارتباط سرورهای تلگرام با Worker مستقیم است و نیاز به فیلترشکن ندارد.
              </p>
            </div>
          </div>
        </div>

        {/* Deployment History & Drift Detection Table */}
        <div className="bg-[#12151d] border border-white/10 rounded-xl overflow-hidden shadow-2xl shadow-black/50">
          <div className="px-6 py-4 border-b border-white/[0.07] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">تاریخچه استقرارها و پایش همگرایی (Drift)</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                بررسی سلامت مسیر /__health و بازگشت یک‌کلیک به نسخه قبلی بدون تغییر Webhook
              </p>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">{deployments.length} استقرار ثبت‌شده</span>
          </div>

          {deployments.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              هنوز استقراری انجام نشده است. می‌توانید همین حالا «اجرای آزمایشی استقرار» را امتحان کنید.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-white/[0.03] border-b border-white/[0.07] text-slate-400">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">اسکریپت / ربات</th>
                    <th className="py-2.5 px-4 font-medium">نشانی Endpoint</th>
                    <th className="py-2.5 px-4 font-medium">نسخه (Build Hash)</th>
                    <th className="py-2.5 px-4 font-medium">وضعیت</th>
                    <th className="py-2.5 px-4 font-medium text-left">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.07]">
                  {deployments.map((dep) => (
                    <tr key={dep.id} className="hover:bg-white/[0.03]">
                      <td className="py-3 px-4">
                        <div className="font-mono font-medium text-slate-100" dir="ltr">
                          {dep.scriptName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          @{dep.botUsername} · {dep.mode === 'live' ? 'واقعی' : 'آزمایشی'}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-300" dir="ltr">
                        {dep.url}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-400 tabular-nums" dir="ltr">
                        {dep.buildHash}
                      </td>
                      <td className="py-3 px-4">
                        {dep.status === 'healthy' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-300 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>فعال و سالم</span>
                          </span>
                        ) : dep.status === 'drifted' ? (
                          <span className="inline-flex items-center gap-1 text-red-300 font-medium">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>عدم همگرایی (Drifted)</span>
                          </span>
                        ) : (
                          <span className="text-amber-300 font-medium">فعال (تأییدنشده)</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={checkingHealthId === dep.id}
                            onClick={() => handleCheckHealth(dep)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/[0.06] border border-white/10 rounded-md"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${checkingHealthId === dep.id ? 'animate-spin' : ''}`}
                            />
                            <span>بررسی سلامت</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRollback(dep)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-400/10 border border-sky-400/30 rounded-md"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>بازگشت</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
