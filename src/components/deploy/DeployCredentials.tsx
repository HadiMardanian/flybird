import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import type { CredentialState, DeployTarget, VerifiedTokens } from './shared';

const CHIP_CLASS: Record<CredentialState, string> = {
  stored: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
  session: 'border-sky-400/25 bg-sky-400/10 text-sky-300',
  missing: 'border-amber-400/25 bg-amber-400/10 text-amber-300',
};

const CHIP_LABEL: Record<CredentialState, string> = {
  stored: 'ذخیره شده',
  session: 'از نشست این مرورگر',
  missing: 'ثبت نشده',
};

const chip = (state: CredentialState, extra?: string) => (
  <span
    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${CHIP_CLASS[state]}`}
  >
    {CHIP_LABEL[state]}
    {extra ? <span className="font-mono" dir="ltr">{extra}</span> : null}
  </span>
);

interface RowProps {
  id: string;
  label: string;
  state: CredentialState;
  meta?: string | null;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

const CredentialRow: React.FC<RowProps> = ({
  id,
  label,
  state,
  meta,
  expanded,
  onToggle,
  children,
}) => (
  <div className="border-b border-white/[0.07] px-4 py-3 last:border-b-0">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-xs font-medium text-slate-200">{label}</span>
        {chip(state, meta ?? undefined)}
      </div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={onToggle}
        className="min-h-[32px] rounded-md px-2 text-[11px] font-medium text-sky-300 transition-colors hover:bg-sky-400/10"
      >
        {expanded ? 'بستن' : state === 'missing' ? 'افزودن' : 'تعویض'}
      </button>
    </div>
    {expanded ? (
      <div id={id} className="mt-3 space-y-2.5">
        {children}
      </div>
    ) : null}
  </div>
);

interface DeployCredentialsProps {
  target: Exclude<DeployTarget, 'dry_run'>;
  repoFullName: string | null;
  botState: CredentialState;
  botUsername: string | null;
  cfState: CredentialState;
  statusBusy: boolean;
  botToken: string;
  onBotToken: (value: string) => void;
  cfApiToken: string;
  onCfApiToken: (value: string) => void;
  accountId: string;
  onAccountId: (value: string) => void;
  verified: VerifiedTokens | null;
  verifying: boolean;
  onVerify: () => void;
  onSelectAccount: (id: string) => void;
  cfSaving: boolean;
  cfSaveError: string | null;
  onSaveCf: () => void;
}

/**
 * A single credentials strip. Saved values stay collapsed and show where they live;
 * only the row that has no value opens its form.
 */
export const DeployCredentials: React.FC<DeployCredentialsProps> = ({
  target,
  repoFullName,
  botState,
  botUsername,
  cfState,
  statusBusy,
  botToken,
  onBotToken,
  cfApiToken,
  onCfApiToken,
  accountId,
  onAccountId,
  verified,
  verifying,
  onVerify,
  onSelectAccount,
  cfSaving,
  cfSaveError,
  onSaveCf,
}) => {
  const [botOpen, setBotOpen] = useState<boolean | null>(null);
  const [cfOpen, setCfOpen] = useState<boolean | null>(null);
  const botExpanded = botOpen ?? botState === 'missing';
  const cfExpanded = cfOpen ?? cfState === 'missing';

  const needsVerify =
    target === 'manual' &&
    (Boolean(botToken.trim()) || Boolean(cfApiToken.trim()) || Boolean(verified && verified.accounts.length > 1));

  return (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02]">
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-2.5">
        <span className="text-xs font-medium text-slate-200">اعتبارنامه‌ها</span>
        <span className="hidden text-[11px] text-slate-500 sm:inline">
          {statusBusy ? 'در حال خواندن وضعیت…' : 'توکن‌ها هرگز داخل کد Worker نوشته نمی‌شوند.'}
        </span>
      </div>

      <CredentialRow
        id="dp-bot-credentials"
        label="ربات تلگرام"
        state={botState}
        meta={botUsername ? `@${botUsername}` : null}
        expanded={botExpanded}
        onToggle={() => setBotOpen(!botExpanded)}
      >
        <label htmlFor="dp-bot-token" className="block text-[11px] font-medium text-slate-300">
          توکن ربات
        </label>
        <input
          id="dp-bot-token"
          type="password"
          value={botToken}
          onChange={(e) => onBotToken(e.target.value)}
          placeholder="123456789:AAH..."
          autoComplete="off"
          dir="ltr"
          className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
        />
        <p className="text-[11px] leading-5 text-slate-500">
          {target === 'manual'
            ? 'کادر را خالی بگذار تا مقدار ذخیره‌شده استفاده شود.'
            : 'مقدار جدید در مخزن جایگزین توکن قبلی می‌شود.'}
        </p>
      </CredentialRow>

      <CredentialRow
        id="dp-cf-credentials"
        label="Cloudflare API"
        state={cfState}
        expanded={cfExpanded}
        onToggle={() => setCfOpen(!cfExpanded)}
      >
        <label htmlFor="dp-cf-token" className="block text-[11px] font-medium text-slate-300">
          توکن محدود Cloudflare
        </label>
        <input
          id="dp-cf-token"
          type="password"
          value={cfApiToken}
          onChange={(e) => onCfApiToken(e.target.value)}
          placeholder="Workers Scripts: Edit"
          autoComplete="off"
          dir="ltr"
          className="tf-input w-full px-3 py-2 font-mono text-left text-xs"
        />

        {target === 'actions' ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={cfSaving || (cfState === 'missing' && !cfApiToken.trim())}
                onClick={onSaveCf}
                className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.07] disabled:opacity-50"
              >
                {cfSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                <span>{cfSaving ? 'در حال ذخیره…' : 'ذخیره در مخزن'}</span>
              </button>
              {repoFullName ? (
                <span className="text-[11px] text-slate-500">
                  به‌صورت secret با نام <span className="font-mono" dir="ltr">CLOUDFLARE_API_TOKEN</span>
                </span>
              ) : null}
            </div>
            {cfSaveError ? (
              <p role="alert" className="flex items-start gap-1.5 text-[11px] text-red-300">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{cfSaveError}</span>
              </p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-2.5">
            {needsVerify ? (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={onVerify}
                  className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.07] disabled:opacity-50"
                >
                  {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                  <span>{verifying ? 'در حال بررسی…' : 'بررسی اعتبار'}</span>
                </button>
              </div>
            ) : null}
          </div>
        )}
      </CredentialRow>

      {target === 'manual' && verified ? (
        <div className="space-y-2 border-b border-white/[0.07] px-4 py-3">
          <p role="status" className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>
              تأیید شد: <span className="font-mono" dir="ltr">@{verified.botUsername}</span>
            </span>
          </p>
          {verified.accounts.length > 1 ? (
            <div>
              <label htmlFor="dp-account" className="block text-[11px] font-medium text-slate-300">
                حساب Cloudflare مقصد
              </label>
              <select
                id="dp-account"
                value={verified.selectedAccountId}
                onChange={(e) => onSelectAccount(e.target.value)}
                className="tf-select tf-input mt-1.5 w-full px-3 py-2 text-xs"
              >
                {verified.accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} ({account.id.slice(0, 8)}…)
                  </option>
                ))}
              </select>
            </div>
          ) : verified.accounts.length === 1 ? (
            <p className="text-[11px] text-slate-500">
              حساب مقصد: <span className="text-slate-300">{verified.accounts[0].name}</span>
            </p>
          ) : null}
        </div>
      ) : target === 'manual' && verifying && !needsVerify ? (
        <div className="flex items-center gap-2 border-b border-white/[0.07] px-4 py-3 text-[11px] text-slate-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>در حال خواندن حساب‌های Cloudflare…</span>
        </div>
      ) : target === 'actions' ? (
        <div className="border-b border-white/[0.07] px-4 py-3">
          <label htmlFor="dp-account-id" className="block text-[11px] font-medium text-slate-300">
            شناسه حساب Cloudflare (اختیاری)
          </label>
          <input
            id="dp-account-id"
            type="text"
            value={accountId}
            onChange={(e) => onAccountId(e.target.value)}
            placeholder="فقط وقتی توکن به چند حساب دسترسی دارد"
            autoComplete="off"
            dir="ltr"
            className="tf-input mt-1.5 w-full px-3 py-2 font-mono text-left text-xs"
          />
        </div>
      ) : null}

      <details className="px-4 py-2.5 text-[11px] text-slate-500">
        <summary className="cursor-pointer list-none font-medium text-slate-400 transition-colors hover:text-slate-200">
          چطور کار می‌کند؟
        </summary>
        <div className="space-y-1.5 pt-2 leading-relaxed">
          {target === 'actions' ? (
            <>
              <p>
                استقرار داخل GitHub Actions مخزن{' '}
                <span className="font-mono text-slate-300" dir="ltr">{repoFullName}</span> اجرا می‌شود و توکن
                Cloudflare با نام <span className="font-mono text-slate-300" dir="ltr">CLOUDFLARE_API_TOKEN</span>{' '}
                همان‌جا می‌ماند.
              </p>
              <p>
                ساخت فایل <span className="font-mono text-slate-300" dir="ltr">.github/workflows</span> به توکن
                گیت‌هاب با scope «workflow» نیاز دارد.
              </p>
              {repoFullName ? (
                <a
                  href={`https://github.com/${repoFullName}/actions/workflows/teleflow-deploy.yml`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-sky-300 hover:underline"
                >
                  <span>مشاهده workflow در مخزن</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : null}
            </>
          ) : (
            <>
              <p className="flex items-start gap-1.5">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>
                  توکن‌ها مستقیم به‌صورت Cloudflare Secrets روی Worker ثبت می‌شوند و رمزنگاری‌شده در نشست همین
                  مرورگر می‌مانند؛ استقرار بعدی دوباره نمی‌پرسد.
                </span>
              </p>
              <p>برای تعویض، مقدار جدید را در همان ردیف وارد کن.</p>
            </>
          )}
        </div>
      </details>
    </div>
  );
};
