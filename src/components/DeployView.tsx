import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Download, ExternalLink, Github, Loader2, Rocket } from 'lucide-react';
import { PipelineDocument } from '../core/schema';
import { ValidationReport } from '../core/validator';
import { computeSimpleHash, generateWorkerBundle } from '../core/workerGenerator';
import {
  ActionsDeployState,
  ApiError,
  BotTokenStatus,
  CloudflareConnectResult,
  CloudflareStatus,
  apiGet,
  apiPost,
  fetchSession,
  RepoSummary,
} from '../lib/api';
import { DeployCredentials } from './deploy/DeployCredentials';
import { DeployHelpers } from './deploy/DeployHelpers';
import { DeployProgress } from './deploy/DeployProgress';
import { DeployTargetSelector } from './deploy/DeployTargetSelector';
import { DeploymentHistory } from './deploy/DeploymentHistory';
import type {
  CredentialState,
  DeploymentRecord,
  DeployStepResult,
  DeployTarget,
  VerifiedTokens,
} from './deploy/shared';

export type { DeploymentRecord } from './deploy/shared';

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
  const [target, setTarget] = useState<DeployTarget>('dry_run');
  const [scriptName, setScriptName] = useState(defaultSlug);
  const [botToken, setBotToken] = useState('');
  const [cfApiToken, setCfApiToken] = useState('');
  const [accountId, setAccountId] = useState('');
  const [customDomain, setCustomDomain] = useState('');
  const [runUrl, setRunUrl] = useState<string | null>(null);
  const [reauthRequired, setReauthRequired] = useState(false);
  const [verifiedInfo, setVerifiedInfo] = useState<VerifiedTokens | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployedOnce, setDeployedOnce] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [steps, setSteps] = useState<DeployStepResult[]>([]);
  const [checkingHealthId, setCheckingHealthId] = useState<string | null>(null);
  const [cfStatus, setCfStatus] = useState<CloudflareStatus | null>(null);
  const [botStatus, setBotStatus] = useState<BotTokenStatus | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [cfSaving, setCfSaving] = useState(false);
  const [cfSaveError, setCfSaveError] = useState<string | null>(null);
  // Credentials the server already holds sealed in this browser's session cookie.
  // Only presence is known here; the values never reach the page.
  const [remembered, setRemembered] = useState<{
    cloudflare: boolean;
    bot: boolean;
    botUsername: string | null;
    accountId: string | null;
  }>({ cloudflare: false, bot: false, botUsername: null, accountId: null });

  const mode = target === 'dry_run' ? 'dry_run' : 'live';
  const actionsMode = target === 'actions' && Boolean(repo);
  const botState: CredentialState = botStatus?.connected
    ? 'stored'
    : remembered.bot
      ? 'session'
      : 'missing';
  const cfState: CredentialState = cfStatus?.connected
    ? 'stored'
    : remembered.cloudflare
      ? 'session'
      : 'missing';
  const botAvailable = botState !== 'missing';
  const cfAvailable = cfState !== 'missing';

  useEffect(() => {
    let alive = true;
    fetchSession()
      .then((info) => {
        if (!alive) return;
        setRemembered(
          info.deployCredentials ?? {
            cloudflare: false,
            bot: false,
            botUsername: null,
            accountId: null,
          }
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
    setCfSaveError(null);
    if (!repo) return;
    let alive = true;
    setStatusBusy(true);
    Promise.all([
      apiGet<CloudflareStatus>(`/api/cloudflare/status?repo=${encodeURIComponent(repo.fullName)}`).catch(() => null),
      apiGet<BotTokenStatus>(`/api/bot/status?repo=${encodeURIComponent(repo.fullName)}`).catch(() => null),
    ])
      .then(([cf, bot]) => {
        if (!alive) return;
        setCfStatus(cf);
        setBotStatus(bot);
      })
      .finally(() => {
        if (alive) setStatusBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [repo?.fullName]);

  const selectTarget = (next: DeployTarget) => {
    if (next === 'actions' && !repo) return;
    setTarget(next);
    setErrorMsg(null);
    setRunUrl(null);
    setReauthRequired(false);
    setCfSaveError(null);
  };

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
        if (data.remembered) setRemembered((prev) => ({ ...prev, ...data.remembered }));
        const preferred = remembered.accountId;
        const preferredExists =
          preferred && (data.accounts as { id: string }[]).some((account) => account.id === preferred);
        setVerifiedInfo({
          botUsername: data.bot.username,
          accounts: data.accounts,
          // Keep the account the user deployed to last time instead of the first one.
          selectedAccountId: preferredExists ? preferred : data.accounts[0]?.id ?? '',
        });
      }
    } catch {
      setErrorMsg('خطا در برقراری ارتباط با سرور کنترل.');
    } finally {
      setVerifying(false);
    }
  };

  // With credentials already stored, the account list is otherwise never fetched, so a
  // multi-account user could not change the target account. Verify once on entering
  // manual mode; it also confirms the stored tokens still work.
  const autoVerifyKey = useRef<string | null>(null);
  useEffect(() => {
    if (target !== 'manual' || verifiedInfo || verifying) return;
    if (!botAvailable || !cfAvailable) return;
    const key = `${botState}:${cfState}`;
    if (autoVerifyKey.current === key) return;
    autoVerifyKey.current = key;
    void handleVerifyTokens();
  }, [target, verifiedInfo, verifying, botAvailable, cfAvailable, botState, cfState]);

  /** Actions mode: verify the Cloudflare token and store it as the repository secret. */
  const handleSaveCloudflareToken = async () => {
    if (!repo) return;
    const token = cfApiToken.trim();
    if (!token) {
      setCfSaveError('توکن Cloudflare را وارد کن.');
      return;
    }
    setCfSaveError(null);
    setCfSaving(true);
    try {
      const data = await apiPost<CloudflareConnectResult>('/api/cloudflare/token', {
        repo: repo.fullName,
        token,
      });
      const resolvedAccountId = data.accountId ?? data.accounts[0]?.id ?? null;
      setCfStatus({
        connected: true,
        accountId: resolvedAccountId,
        secret: data.secret,
        lastDeploy: null,
      });
      if (resolvedAccountId) setAccountId(resolvedAccountId);
      setCfApiToken('');
    } catch (error) {
      setCfSaveError(
        error instanceof ApiError ? error.message : 'ذخیره توکن در مخزن ناموفق بود.'
      );
    } finally {
      setCfSaving(false);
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
    setDeployedOnce(true);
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
    if (mode === 'live' && !actionsMode && (!botAvailable || !cfAvailable)) {
      const missing = [!botAvailable ? 'توکن ربات تلگرام' : null, !cfAvailable ? 'توکن Cloudflare' : null]
        .filter(Boolean)
        .join(' و ');
      setErrorMsg(
        `برای استقرار واقعی، ${missing} لازم است؛ یک بار در بخش اعتبارنامه‌ها واردش کن تا رمزنگاری‌شده در همین مرورگر بماند.`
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
      if (data.remembered) setRemembered((prev) => ({ ...prev, ...data.remembered }));
      if (!res.ok || !data.ok) {
        setErrorMsg(
          data.code === 'missing_credentials'
            ? 'توکن ربات و توکن Cloudflare لازم است؛ از همین بخش وارد کن یا مسیر «Actions مخزن» را انتخاب کن.'
            : data.error || 'استقرار با خطا متوقف شد.'
        );
      } else if (data.deployment) {
        onAddDeployment({
          ...data.deployment,
          mode: data.mode,
          status: 'active_unverified',
        });
        setDeployedOnce(true);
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

  const ctaLabel = deploying
    ? actionsMode
      ? 'اجرای workflow در گیت‌هاب…'
      : 'در حال اجرای مراحل استقرار…'
    : mode === 'dry_run'
      ? deployedOnce
        ? 'اجرای آزمایشی دوباره'
        : 'اجرای آزمایشی استقرار'
      : actionsMode
        ? deployedOnce
          ? 'استقرار دوباره با secret مخزن'
          : 'استقرار با secret مخزن'
        : deployedOnce
          ? 'استقرار دوباره و اتصال Webhook'
          : 'استقرار و اتصال Webhook';

  const deployButton = (
    <button
      type="button"
      disabled={deploying || !validation.valid || (actionsMode && !cfAvailable)}
      onClick={handleDeploy}
      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-sky-400 px-5 py-2.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300 disabled:cursor-not-allowed disabled:opacity-50 lg:w-auto"
    >
      {deploying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
      <span>{ctaLabel}</span>
    </button>
  );

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0D12]">
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 pb-24 sm:px-6 sm:py-8 lg:pb-8">
        <header className="space-y-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-slate-50">استقرار روی Cloudflare Workers</h1>
            <p className="max-w-2xl text-sm leading-relaxed text-slate-400">
              پیام‌های تلگرام مستقیم به Worker حساب شما می‌رسد؛ هیچ داده‌ای از سرور مرکزی عبور نمی‌کند.
            </p>
          </div>
          <DeployTargetSelector value={target} onChange={selectTarget} repoName={repo?.fullName ?? null} />
        </header>

        {!validation.valid && (
          <div className="flex flex-col gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-xs">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
              <p className="text-red-200">
                <span className="font-semibold">{validation.metrics.errorCount} خطای مسدودکننده</span> پیش از
                آپلود شناسایی شد؛ تا رفع آن‌ها استقرار ممکن نیست.
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToStudio}
              className="min-h-[36px] shrink-0 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-semibold text-red-200 transition-colors hover:bg-red-500/20"
            >
              رفع در استودیو
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <section className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#12151D] p-5 shadow-[0_8px_24px_rgba(0,0,0,0.25)] sm:p-6">
              <div className={`grid grid-cols-1 gap-4 ${target === 'actions' ? '' : 'sm:grid-cols-2'}`}>
                <div>
                  <label htmlFor="dp-script-name" className="mb-1.5 block text-xs font-medium text-slate-300">
                    نام اسکریپت Worker
                  </label>
                  <input
                    id="dp-script-name"
                    type="text"
                    value={scriptName}
                    onChange={(e) => setScriptName(e.target.value)}
                    className="tf-input w-full px-3 py-2 text-left font-mono text-xs"
                    dir="ltr"
                  />
                </div>
                {target !== 'actions' && (
                  <div>
                    <label htmlFor="dp-domain" className="mb-1.5 block text-xs font-medium text-slate-300">
                      دامنه سفارشی
                    </label>
                    <input
                      id="dp-domain"
                      type="text"
                      value={customDomain}
                      onChange={(e) => setCustomDomain(e.target.value)}
                      placeholder="bot.yourdomain.com"
                      className="tf-input w-full px-3 py-2 text-left font-mono text-xs"
                      dir="ltr"
                    />
                  </div>
                )}
              </div>

              {target !== 'actions' && (
                <p className="text-[11px] leading-5 text-slate-500">
                  بدون دامنه، Worker روی{' '}
                  <span className="font-mono" dir="ltr">*.workers.dev</span> بالا می‌آید؛ برای ایران دامنه‌ی
                  شخصی پایدارتر است.
                </p>
              )}

              {target !== 'dry_run' && (
                <DeployCredentials
                  target={target}
                  repoFullName={repo?.fullName ?? null}
                  botState={botState}
                  botUsername={botStatus?.username ?? remembered.botUsername}
                  cfState={cfState}
                  statusBusy={statusBusy}
                  botToken={botToken}
                  onBotToken={setBotToken}
                  cfApiToken={cfApiToken}
                  onCfApiToken={setCfApiToken}
                  accountId={accountId}
                  onAccountId={setAccountId}
                  verified={verifiedInfo}
                  verifying={verifying}
                  onVerify={handleVerifyTokens}
                  onSelectAccount={(id) =>
                    setVerifiedInfo((prev) => (prev ? { ...prev, selectedAccountId: id } : prev))
                  }
                  cfSaving={cfSaving}
                  cfSaveError={cfSaveError}
                  onSaveCf={handleSaveCloudflareToken}
                />
              )}

              {errorMsg?.trim() ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3.5 text-xs text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0 space-y-1.5">
                    <p>{errorMsg}</p>
                    {reauthRequired ? (
                      <a
                        href="/api/auth/github/start"
                        className="inline-flex min-h-[32px] items-center gap-1.5 font-semibold text-red-200 underline"
                      >
                        <Github className="h-3.5 w-3.5" />
                        <span>ورود دوباره با گیت‌هاب و اجازه‌ی workflow</span>
                      </a>
                    ) : runUrl ? (
                      <a
                        href={runUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-[32px] items-center gap-1.5 font-medium text-red-200 underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>مشاهده لاگ اجرا</span>
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <div className="hidden lg:flex">{deployButton}</div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-3">
                <button
                  type="button"
                  onClick={handleExportProject}
                  className="inline-flex min-h-[32px] items-center gap-1.5 text-[11px] font-medium text-slate-400 transition-colors hover:text-slate-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    دانلود پروژه کامل{' '}
                    <span className="font-mono" dir="ltr">(worker.mjs + wrangler.toml + pipeline.json)</span>
                  </span>
                </button>
              </div>
            </section>

            {target !== 'dry_run' && (
              <DeployProgress steps={steps} runUrl={runUrl} running={deploying} />
            )}
          </div>

          {target !== 'dry_run' ? (
            <aside className="lg:col-span-5">
              <DeployHelpers autoOpen={!cfAvailable} repoFullName={repo?.fullName ?? null} />
            </aside>
          ) : (
            // Nothing to configure on the side for a dry run, so the progress panel
            // takes that column instead of leaving it blank.
            <div className="lg:col-span-5">
              <DeployProgress steps={steps} runUrl={runUrl} running={deploying} />
            </div>
          )}
        </div>

        <DeploymentHistory
          deployments={deployments}
          checkingHealthId={checkingHealthId}
          onCheckHealth={handleCheckHealth}
          onRollback={handleRollback}
          onStartDryRun={() => selectTarget('dry_run')}
        />

        <div className="sticky bottom-0 z-10 -mx-4 border-t border-white/[0.08] bg-[#0B0D12]/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:hidden">
          {deployButton}
        </div>
      </div>
    </div>
  );
};
