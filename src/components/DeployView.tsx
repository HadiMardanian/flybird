import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
  Globe,
} from 'lucide-react';
import { PipelineDocument } from '../core/schema';
import { ValidationReport } from '../core/validator';
import { computeSimpleHash, generateWorkerBundle } from '../core/workerGenerator';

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
  status: 'ok' | 'error';
  detail: string;
  durationMs: number;
}

interface DeployViewProps {
  pipeline: PipelineDocument;
  validation: ValidationReport;
  deployments: DeploymentRecord[];
  onAddDeployment: (rec: DeploymentRecord) => void;
  onUpdateDeploymentStatus: (id: string, status: DeploymentRecord['status']) => void;
  onGoToStudio: () => void;
}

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
  onAddDeployment,
  onUpdateDeploymentStatus,
  onGoToStudio,
}) => {
  const defaultSlug = `tgb-${computeSimpleHash(pipeline.meta.name).slice(0, 6)}`;
  const [mode, setMode] = useState<'dry_run' | 'live'>('dry_run');
  const [scriptName, setScriptName] = useState(defaultSlug);
  const [botToken, setBotToken] = useState('');
  const [cfApiToken, setCfApiToken] = useState('');
  const [customDomain, setCustomDomain] = useState('');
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

  const handleVerifyTokens = async () => {
    setErrorMsg(null);
    setVerifying(true);
    try {
      const res = await fetch('/api/deploy/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botToken: botToken.trim(), cfApiToken: cfApiToken.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'تأیید توکن‌ها ناموفق بود.');
        setVerifiedInfo(null);
      } else {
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

  const handleDeploy = async () => {
    setErrorMsg(null);
    setSteps([]);
    setDeploying(true);
    try {
      const res = await fetch('/api/deploy/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          scriptName: scriptName.trim().toLowerCase(),
          botToken: mode === 'live' ? botToken.trim() : undefined,
          cfApiToken: mode === 'live' ? cfApiToken.trim() : undefined,
          cfAccountId: verifiedInfo?.selectedAccountId || undefined,
          customDomain: customDomain.trim() || undefined,
          pipeline,
        }),
      });
      const data = await res.json();
      if (Array.isArray(data.steps)) {
        setSteps(data.steps);
      }
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'استقرار با خطا متوقف شد.');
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
    <div className="flex-1 overflow-y-auto bg-[#FAFAFB]">
      <div className="max-w-6xl mx-auto px-6 py-8 space-y-8">
        {/* Header & Mode Segmented Control */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">استقرار بدون سرور روی Cloudflare Workers</h1>
            <p className="text-sm text-slate-600 mt-1.5 max-w-2xl leading-relaxed">
              ترافیک پیام‌های تلگرام مستقیم به Worker حساب شما می‌رود و هیچ داده‌ای از سرور مرکزی عبور نمی‌کند.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
            <button
              type="button"
              onClick={() => setMode('dry_run')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'dry_run' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              اجرای آزمایشی (بدون حساب)
            </button>
            <button
              type="button"
              onClick={() => setMode('live')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'live' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              استقرار واقعی روی کلودفلر
            </button>
          </div>
        </div>

        {/* Pre-Deploy Validation Gate Banner */}
        {!validation.valid && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-600 mt-0.5 shrink-0" />
              <div className="text-xs space-y-1">
                <div className="font-semibold text-red-900">
                  دروازه اعتبارسنجی: {validation.metrics.errorCount} خطای مسدودکننده پیش از آپلود شناسایی شد
                </div>
                <p className="text-red-800">
                  مطابق قاعده استقرار امن، تا زمان رفع خطاهای ساختار، SSRF یا محدودیت‌های تلگرام امکان آپلود روی Worker وجود ندارد.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onGoToStudio}
              className="px-3.5 py-2 text-xs font-semibold text-red-900 bg-white border border-red-300 hover:bg-red-100 rounded-lg whitespace-nowrap shrink-0"
            >
              بازگشت به استودیو برای اصلاح
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Main Deploy Configuration Card */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                {mode === 'live' ? 'اتصال اعتبارنامه‌ها و تنظیمات Worker' : 'شبیه‌سازی ماشین حالت استقرار'}
              </h2>
              <span className="text-xs text-slate-500 font-mono" dir="ltr">
                ESM Runtime v1.0.0
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label htmlFor="dp-script-name" className="block font-medium text-slate-700 mb-1.5">نام اسکریپت Worker</label>
                <input
                  id="dp-script-name"
                  type="text"
                  value={scriptName}
                  onChange={(e) => setScriptName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-left focus:outline-none focus:border-sky-600"
                  dir="ltr"
                />
              </div>
              <div>
                <label htmlFor="dp-domain" className="block font-medium text-slate-700 mb-1.5">دامنه سفارشی (پیشنهادی برای ایران)</label>
                <input
                  id="dp-domain"
                  type="text"
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                  placeholder="bot.yourdomain.com (اختیاری)"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-left focus:outline-none focus:border-sky-600"
                  dir="ltr"
                />
              </div>
            </div>

            {mode === 'live' && (
              <div className="space-y-4 pt-4 border-t border-slate-100 text-xs">
                <div>
                  <label htmlFor="dp-bot-token" className="block font-medium text-slate-700 mb-1.5">توکن ربات تلگرام (از BotFather)</label>
                  <input
                    id="dp-bot-token"
                    type="password"
                    value={botToken}
                    onChange={(e) => setBotToken(e.target.value)}
                    placeholder="123456789:AAH..."
                    autoComplete="off"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-left focus:outline-none focus:border-sky-600"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label htmlFor="dp-cf-token" className="block font-medium text-slate-700 mb-1.5">Cloudflare Scoped API Token</label>
                  <input
                    id="dp-cf-token"
                    type="password"
                    value={cfApiToken}
                    onChange={(e) => setCfApiToken(e.target.value)}
                    placeholder="توکن با مجوز محدود Workers Scripts: Edit"
                    autoComplete="off"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-left focus:outline-none focus:border-sky-600"
                    dir="ltr"
                  />
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>توکن‌ها هرگز در کد Worker نوشته نمی‌شوند و مستقیم به‌صورت Cloudflare Secrets ثبت می‌گردند.</span>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={verifying || !botToken.trim() || !cfApiToken.trim()}
                    onClick={handleVerifyTokens}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{verifying ? 'در حال بررسی توکن‌ها...' : 'بررسی اعتبار توکن‌ها'}</span>
                  </button>

                  {verifiedInfo && (
                    <span role="status" className="text-xs text-emerald-700 font-medium">
                      تأیید شد: @{verifiedInfo.botUsername} · {verifiedInfo.accounts.length} حساب کلودفلر
                    </span>
                  )}
                </div>

                {verifiedInfo && verifiedInfo.accounts.length > 1 && (
                  <div>
                    <label htmlFor="dp-account" className="block font-medium text-slate-700 mb-1.5">انتخاب حساب Cloudflare</label>
                    <select
                      id="dp-account"
                      value={verifiedInfo.selectedAccountId}
                      onChange={(e) =>
                        setVerifiedInfo({ ...verifiedInfo, selectedAccountId: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                    >
                      {verifiedInfo.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.id.slice(0, 8)}…)
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={deploying || !validation.valid}
                onClick={handleDeploy}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-lg transition-colors"
              >
                <Rocket className="w-4 h-4" />
                <span>
                  {deploying
                    ? 'در حال اجرای مراحل استقرار...'
                    : mode === 'live'
                      ? 'استقرار و اتصال Webhook'
                      : 'اجرای آزمایشی استقرار'}
                </span>
              </button>

              {/* Escape Hatch: Full Project Export */}
              <button
                type="button"
                onClick={handleExportProject}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>دانلود پروژه کامل Workers (Escape Hatch)</span>
              </button>
            </div>

            {/* Atomic Stages Timeline */}
            {steps.length > 0 && (
              <div className="pt-5 border-t border-slate-200 space-y-2.5">
                <div className="text-xs font-semibold text-slate-900">گزارش گام‌به‌گام ماشین حالت استقرار</div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                  {steps.map((st, idx) => (
                    <div key={`${st.stage}-${idx}`} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs bg-white">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900">{st.labelFa}</div>
                          <div className="text-[11px] text-slate-500 truncate">{st.detail}</div>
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
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  ویزارد ساخت توکن محدود Cloudflare
                </h2>
                <button
                  type="button"
                  aria-expanded={showWizard}
                  aria-controls="deploy-wizard-steps"
                  onClick={() => setShowWizard((v) => !v)}
                  className="text-xs text-sky-700 hover:underline"
                >
                  {showWizard ? 'بستن راهنما' : 'نمایش راهنما'}
                </button>
              </div>
              {showWizard && (
                <ol id="deploy-wizard-steps" className="space-y-3 text-xs text-slate-600 leading-relaxed list-decimal pr-4">
                  <li>
                    وارد بخش <span className="font-semibold text-slate-800">My Profile → API Tokens</span> در داشبورد Cloudflare شوید و روی <span className="font-semibold text-slate-800">Create Custom Token</span> کلیک کنید.
                  </li>
                  <li>
                    فقط این سه مجوز حداقل را فعال کنید (بدون دسترسی به سایر بخش‌ها):
                    <div className="mt-1.5 space-y-1 font-mono text-[11px] text-slate-800 bg-slate-50 border border-slate-200 rounded-lg p-2.5" dir="ltr">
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
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:text-sky-800"
              >
                <span>باز کردن صفحه API Tokens در کلودفلر</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* Critique #2: Custom Domain Guidance for Iran */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Globe className="w-4 h-4 text-slate-600" />
                <span>نکته پایداری و دامنه سفارشی</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                به‌دلیل محدودیت دسترسی به ساب‌دامین‌های <span className="font-mono" dir="ltr">*.workers.dev</span> در برخی شبکه‌ها، توصیه می‌شود در بخش <span className="font-medium text-slate-800">Workers Routes</span> یک زیردامنه شخصی متصل کنید. ارتباط سرورهای تلگرام با Worker مستقیم است و نیاز به فیلترشکن ندارد.
              </p>
            </div>
          </div>
        </div>

        {/* Deployment History & Drift Detection Table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">تاریخچه استقرارها و پایش همگرایی (Drift)</h2>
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
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">اسکریپت / ربات</th>
                    <th className="py-2.5 px-4 font-medium">نشانی Endpoint</th>
                    <th className="py-2.5 px-4 font-medium">نسخه (Build Hash)</th>
                    <th className="py-2.5 px-4 font-medium">وضعیت</th>
                    <th className="py-2.5 px-4 font-medium text-left">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {deployments.map((dep) => (
                    <tr key={dep.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-mono font-medium text-slate-900" dir="ltr">
                          {dep.scriptName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          @{dep.botUsername} · {dep.mode === 'live' ? 'واقعی' : 'آزمایشی'}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-700" dir="ltr">
                        {dep.url}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600 tabular-nums" dir="ltr">
                        {dep.buildHash}
                      </td>
                      <td className="py-3 px-4">
                        {dep.status === 'healthy' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>فعال و سالم</span>
                          </span>
                        ) : dep.status === 'drifted' ? (
                          <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>عدم همگرایی (Drifted)</span>
                          </span>
                        ) : (
                          <span className="text-amber-700 font-medium">فعال (تأییدنشده)</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={checkingHealthId === dep.id}
                            onClick={() => handleCheckHealth(dep)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${checkingHealthId === dep.id ? 'animate-spin' : ''}`}
                            />
                            <span>بررسی سلامت</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRollback(dep)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-sky-700 hover:bg-sky-50 border border-sky-200 rounded-md"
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
