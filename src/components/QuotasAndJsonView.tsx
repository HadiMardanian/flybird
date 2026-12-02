import React, { useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle, AlertCircle, Copy, Download, Check, Upload } from 'lucide-react';
import { PLATFORM_LIMITS, PipelineDocument, pipelineSchema } from '../core/schema';
import { ValidationReport } from '../core/validator';
import { generateWorkerBundle } from '../core/workerGenerator';

interface QuotasViewProps {
  pipeline: PipelineDocument;
  validation: ValidationReport;
}

export const QuotasView: React.FC<QuotasViewProps> = ({ pipeline, validation }) => {
  const { metrics } = validation;

  const liveChecks = [
    {
      label: 'حجم سند پایپ‌لاین (ذخیره در KV)',
      value: `${(metrics.pipelineBytes / 1024).toFixed(2)} KB`,
      limit: 'سقف ۵ KB متغیر محیطی / ۲۵۶ KB سند',
      status: metrics.pipelineBytes > PLATFORM_LIMITS.telegram.maxPipelineBytes
        ? 'error'
        : metrics.exceedsEnvVarLimit
          ? 'warn'
          : 'ok',
      note: metrics.exceedsEnvVarLimit
        ? 'بالاتر از ۵ KB است — به‌صورت خودکار در KV با کلید PIPELINE_KEY ذخیره می‌شود.'
        : 'هم در KV و هم در کش isolate با کمترین هزینه بارگذاری می‌شود.',
    },
    {
      label: 'تخمین زمان CPU هر آپدیت',
      value: `${metrics.estimatedCpuMs} ms`,
      limit: 'سقف رایگان کلودفلر: ۱۰ ms',
      status: metrics.estimatedCpuMs > 8 ? 'warn' : 'ok',
      note: 'پایپ‌لاین پارس‌شده در scope ماژول کش می‌شود تا CPU صرف پارس تکراری نشود.',
    },
    {
      label: 'سقف زیردرخواست HTTP در یک مسیر',
      value: `${metrics.maxHttpInPath} / 5`,
      limit: 'سقف کل کلودفلر: ۵۰ زیردرخواست',
      status: metrics.maxHttpInPath > 5 ? 'warn' : 'ok',
      note: 'فراخوانی KV، D1 و Telegram Bot API نیز در بودجه ۵۰ زیردرخواست حساب می‌شوند.',
    },
    {
      label: 'بیشترین طول callback_data دکمه‌ها',
      value: `${metrics.maxCallbackBytes} / 64`,
      unit: 'بایت',
      limit: 'محدودیت رسمی تلگرام: ۶۴ بایت UTF-8',
      status: metrics.maxCallbackBytes > 64 ? 'error' : 'ok',
      note: 'استفاده از شناسه‌های کوتاه (≤ ۸ کاراکتر) این سقف را تضمین می‌کند.',
    },
    {
      label: 'بیشترین طول متن پیام ثابت',
      value: `${metrics.maxTextLength} / 4096`,
      limit: 'متن داینامیک در Runtime تقسیم می‌شود',
      status: metrics.maxTextLength > 4096 ? 'error' : 'ok',
      note: 'پیام‌های بلندتر از ۴٬۰۹۶ کاراکتر در زمان اجرا بدون شکستن کلمه تقسیم می‌شوند.',
    },
    {
      label: 'تعداد کل گره‌های جریان',
      value: `${metrics.nodeCount} / 200`,
      limit: `سقف گام در آپدیت: ${pipeline.settings.max_steps_per_update}`,
      status: metrics.nodeCount > 200 ? 'error' : 'ok',
      note: 'حفاظت در برابر رشد بیش‌ازحد گراف و مصرف حافظه ۱۲۸ MB هر isolate.',
    },
  ];

  const cloudflareRows = [
    ['درخواست‌های Worker', '۱۰۰٬۰۰۰ درخواست/روز (ریست ۰۰:۰۰ UTC)', 'پس از سقف خطای 1027 برمی‌گردد؛ پایش ۷۰٪ و ۹۰٪ ضروری است'],
    ['زمان CPU هر درخواست', '۱۰ میلی‌ثانیه (رایگان)', 'کش پایپ‌لاین در scope ماژول + سقف سخت گام‌ها'],
    ['زیردرخواست‌ها (Subrequests)', '۵۰ عدد در هر فراخوانی (۶ اتصال همزمان)', 'حداکثر ۵ فراخوانی HTTP بیرونی پیشنهادی در هر آپدیت'],
    ['متغیرهای محیطی (Env)', '۶۴ متغیر، هر کدام حداکثر ۵ KB', 'ذخیره Pipeline JSON در KV به‌جای تزریق مستقیم در Env'],
    ['Workers KV', '۱۰۰٬۰۰۰ خواندن/روز · ۱٬۰۰۰ نوشتن/روز', 'فقط برای خواندن پیکربندی جریان؛ نه وضعیت مکالمه'],
    ['Cloudflare D1', '۵ میلیون خواندن/روز · ۱۰۰٬۰۰۰ نوشتن/روز', 'مخزن استاندارد وضعیت مکالمه (ask.input و state.set)'],
    ['تعداد Worker و Cron', '۱۰۰ Worker · ۵ Cron Trigger در هر حساب', 'هم‌تراز با سهمیه پروژه؛ استفاده از یک Cron مشترک در فاز ۲'],
  ];

  const telegramRows = [
    ['ارسال به یک چت', '~۱ پیام در ثانیه (خطای 429 با retry_after)', 'توکن‌باکت بر اساس chat_id با صبر دقیق به اندازه retry_after'],
    ['ارسال به یک گروه', 'حداکثر ۲۰ پیام در دقیقه', 'کلید محدودیت جداگانه (per_group_per_minute: 20)'],
    ['ارسال کلی (همه چت‌ها)', '~۳۰ پیام در ثانیه (حاشیه امن: ۲۵/ثانیه)', 'ارسال انبوه نیازمند صف و Cron است و خارج از یک Request'],
    ['طول متن و کپشن', 'متن ۴٬۰۹۶ کاراکتر · کپشن ۱٬۰۲۴ کاراکتر', 'خطای اعتبارسنجی برای متن ثابت + تقسیم خودکار متن داینامیک'],
    ['داده دکمه شیشه‌ای', 'حداکثر ۶۴ بایت UTF-8 در callback_data', 'الزام شناسه کوتاه گره و بررسی بایتی پیش از استقرار'],
    ['آپلود و دریافت فایل', 'ارسال ۵۰ MB · دانلود getFile ۲۰ MB', 'استفاده از file_id برای بازارسال فایل‌های حجیم بدون محدودیت'],
    ['نگهداری آپدیت واکشی‌نشده', 'حداکثر ۲۴ ساعت روی سرور تلگرام', 'هشدار در صورت خطای 1027 یا قطعی طولانی دامنه'],
  ];

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0D12]">
      <div className="max-w-6xl mx-auto px-6 py-8 space-y-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">سهمیه‌های پلن رایگان و محافظ‌های فنی</h1>
          <p className="text-sm text-slate-400 mt-1.5">
            تطابق زنده پایپ‌لاین «{pipeline.meta.name}» با محدودیت‌های رسمی Cloudflare و Telegram Bot API (بررسی‌شده در{' '}
            {PLATFORM_LIMITS.auditedDateFa})
          </p>
        </div>

        {/* Current Pipeline Live Compliance Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {liveChecks.map((item) => (
            <div key={item.label} className="bg-[#12151d] border border-white/[0.07] rounded-xl p-5 space-y-2 shadow-lg shadow-black/30">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">{item.label}</span>
                {item.status === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                ) : item.status === 'warn' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                )}
              </div>
              <div className="flex items-baseline gap-1.5 text-xl font-semibold text-slate-50">
                <span className="font-mono tabular-nums" dir="ltr">
                  {item.value}
                </span>
                {item.unit && <span className="text-sm font-medium text-slate-400">{item.unit}</span>}
              </div>
              <div className="text-[11px] font-medium text-slate-300">{item.limit}</div>
              <p className="text-[11px] text-slate-500 leading-relaxed pt-1 border-t border-white/[0.07]">
                {item.note}
              </p>
            </div>
          ))}
        </div>

        {/* Cloudflare Limits Table */}
        <div className="bg-[#0f1219] border border-white/[0.07] rounded-xl overflow-hidden shadow-lg shadow-black/30">
          <div className="px-6 py-4 border-b border-white/[0.07]">
            <h2 className="text-sm font-semibold text-slate-100">محدودیت‌های رسمی Cloudflare Workers (پلن رایگان)</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-white/[0.04] border-b border-white/[0.07] text-slate-400">
                <tr>
                  <th className="py-2.5 px-5 font-medium w-48">منبع</th>
                  <th className="py-2.5 px-5 font-medium w-64">سقف رسمی پلن رایگان</th>
                  <th className="py-2.5 px-5 font-medium">اثر بر معماری تلگرافلو</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.07]">
                {cloudflareRows.map(([res, limit, impact]) => (
                  <tr key={res} className="hover:bg-white/[0.03] transition-colors">
                    <td className="py-3 px-5 font-semibold text-slate-100">{res}</td>
                    <td className="py-3 px-5 text-slate-300 tabular-nums">{limit}</td>
                    <td className="py-3 px-5 text-slate-400 leading-relaxed">{impact}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Telegram Limits Table */}
        <div className="bg-[#0f1219] border border-white/[0.07] rounded-xl overflow-hidden shadow-lg shadow-black/30">
          <div className="px-6 py-4 border-b border-white/[0.07]">
            <h2 className="text-sm font-semibold text-slate-100">محدودیت‌های رسمی Telegram Bot API</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-white/[0.04] border-b border-white/[0.07] text-slate-400">
                <tr>
                  <th className="py-2.5 px-5 font-medium w-48">محدودیت</th>
                  <th className="py-2.5 px-5 font-medium w-64">مقدار رسمی</th>
                  <th className="py-2.5 px-5 font-medium">پیاده‌سازی در موتور مفسر</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.07]">
                {telegramRows.map(([res, limit, impact]) => (
                  <tr key={res} className="hover:bg-white/[0.03] transition-colors">
                    <td className="py-3 px-5 font-semibold text-slate-100">{res}</td>
                    <td className="py-3 px-5 text-slate-300 tabular-nums">{limit}</td>
                    <td className="py-3 px-5 text-slate-400 leading-relaxed">{impact}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};

interface JsonExportViewProps {
  pipeline: PipelineDocument;
  onApplyJson: (next: PipelineDocument) => void;
}

export const JsonExportView: React.FC<JsonExportViewProps> = ({ pipeline, onApplyJson }) => {
  const [subTab, setSubTab] = useState<'pipeline' | 'worker' | 'wrangler'>('pipeline');
  const [draftJson, setDraftJson] = useState(() => JSON.stringify(pipeline, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const bundle = useMemo(
    () => generateWorkerBundle(pipeline, { embedFallback: true }),
    [pipeline]
  );

  // Sync draft when pipeline updates externally
  React.useEffect(() => {
    setDraftJson(JSON.stringify(pipeline, null, 2));
  }, [pipeline]);

  const activeCode =
    subTab === 'pipeline'
      ? draftJson
      : subTab === 'worker'
        ? bundle.workerJs
        : bundle.wranglerToml;

  const activeFilename =
    subTab === 'pipeline' ? 'pipeline.json' : subTab === 'worker' ? 'worker.mjs' : 'wrangler.toml';

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const blob = new Blob([activeCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyPipelineJson = () => {
    setJsonError(null);
    setAppliedMsg(null);
    try {
      const parsedRaw = JSON.parse(draftJson);
      const checked = pipelineSchema.safeParse(parsedRaw);
      if (!checked.success) {
        setJsonError(checked.error.issues[0]?.message || 'ساختار JSON با اسکیمای 1.0 همخوانی ندارد.');
        return;
      }
      onApplyJson(checked.data);
      setAppliedMsg('تغییرات JSON با موفقیت روی بوم استودیو اعمال شد (Round-Trip کامل).');
      window.setTimeout(() => setAppliedMsg(null), 2600);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'خطای نحوی در JSON');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0D12]">
      <div className="max-w-6xl mx-auto px-6 py-8 space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">سند استاندارد Pipeline JSON و خروجی Worker</h1>
            <p className="text-sm text-slate-400 mt-1">
              منطق ربات به صورت داده خالص (JSON نسخه‌دار) است و توسط یک مفسر ثابت روی Cloudflare Workers اجرا می‌شود.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-white/[0.06] border border-white/[0.07] rounded-lg self-start max-w-full overflow-x-auto scrollbar-none">
            <button
              type="button"
              onClick={() => setSubTab('pipeline')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'pipeline' ? 'bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/30' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              pipeline.json (قابل ویرایش)
            </button>
            <button
              type="button"
              onClick={() => setSubTab('worker')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'worker' ? 'bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/30' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              worker.mjs (مفسر ESM)
            </button>
            <button
              type="button"
              onClick={() => setSubTab('wrangler')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'wrangler' ? 'bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/30' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              wrangler.toml
            </button>
          </div>
        </div>

        <div className="bg-[#0f1219] border border-white/[0.07] rounded-xl overflow-hidden shadow-lg shadow-black/30">
          <div className="px-5 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3 bg-white/[0.03]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 font-mono whitespace-nowrap" dir="ltr">
              <span className="font-semibold text-sky-300">{activeFilename}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">build #{bundle.buildHash}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{(new TextEncoder().encode(activeCode).length / 1024).toFixed(1)} KB</span>
            </div>
            <div className="flex items-center gap-2">
              {subTab === 'pipeline' && (
                <button
                  type="button"
                  onClick={handleApplyPipelineJson}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-md transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>اعمال روی بوم</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 bg-white/[0.06] border border-white/10 hover:bg-white/[0.1] hover:text-slate-100 rounded-md transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'کپی شد' : 'کپی'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 bg-white/[0.06] border border-white/10 hover:bg-white/[0.1] hover:text-slate-100 rounded-md transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>دانلود فایل</span>
              </button>
            </div>
          </div>

          {jsonError && (
            <div role="alert" className="px-5 py-2.5 bg-red-500/10 border-b border-red-500/30 text-xs text-red-300">
              {jsonError}
            </div>
          )}
          {appliedMsg && (
            <div role="status" className="px-5 py-2.5 bg-emerald-400/10 border-b border-emerald-400/30 text-xs text-emerald-300">
              {appliedMsg}
            </div>
          )}

          {subTab === 'pipeline' ? (
            <textarea
              aria-label="محتوای pipeline.json"
              value={draftJson}
              onChange={(e) => setDraftJson(e.target.value)}
              spellCheck={false}
              className="w-full h-[540px] p-5 font-mono text-xs leading-relaxed text-slate-300 bg-[#12151d] focus:outline-none resize-none"
              dir="ltr"
            />
          ) : (
            <pre
              className="w-full h-[540px] p-5 font-mono text-xs leading-relaxed text-slate-300 bg-[#12151d] overflow-auto"
              dir="ltr"
            >
              {activeCode}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};
