import React, { useEffect, useState } from 'react';
import { ChevronDown, ExternalLink, Globe } from 'lucide-react';

interface DeployHelpersProps {
  autoOpen: boolean;
  repoFullName: string | null;
}

/**
 * Contextual help only: collapsed by default, auto-opened while the Cloudflare
 * token is missing, and never rendered for a dry run.
 */
export const DeployHelpers: React.FC<DeployHelpersProps> = ({ autoOpen, repoFullName }) => {
  const [open, setOpen] = useState(autoOpen);

  useEffect(() => {
    if (autoOpen) setOpen(true);
  }, [autoOpen]);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-white/[0.08] bg-[#12151D] p-5 shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="deploy-token-wizard"
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-center justify-between gap-3 text-right"
        >
          <span className="text-sm font-semibold text-slate-100">ساخت توکن محدود Cloudflare</span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>

        {open ? (
          <div id="deploy-token-wizard" className="space-y-3 pt-3 text-xs leading-relaxed text-slate-400">
            <ol className="list-decimal space-y-2.5 pr-4">
              <li>
                در داشبورد Cloudflare به{' '}
                <span className="font-semibold text-slate-200">My Profile → API Tokens</span> برو و{' '}
                <span className="font-semibold text-slate-200">Create Custom Token</span> را بزن.
              </li>
              <li>
                فقط این سه مجوز را فعال کن:
                <span
                  className="mt-1.5 block space-y-1 rounded-lg border border-white/[0.08] bg-white/[0.03] p-2.5 font-mono text-[11px] text-slate-300"
                  dir="ltr"
                >
                  <span className="block">Account · Workers Scripts · Edit</span>
                  <span className="block">Account · Account Settings · Read</span>
                  <span className="block">Account · Workers KV Storage · Edit</span>
                </span>
              </li>
              <li>توکن را کپی کن و در ردیف «Cloudflare API» وارد کن؛ هر وقت خواستی از داشبورد لغوش کن.</li>
            </ol>
            {repoFullName ? (
              <p className="text-[11px] text-slate-500">
                توکن در مخزن{' '}
                <span className="font-mono text-slate-400" dir="ltr">{repoFullName}</span> به‌صورت secret ذخیره
                می‌شود.
              </p>
            ) : null}
            <a
              href="https://dash.cloudflare.com/profile/api-tokens"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 font-medium text-sky-300 hover:text-sky-200"
            >
              <span>باز کردن API Tokens</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        ) : null}
      </section>

      <section className="rounded-2xl border border-white/[0.08] bg-[#12151D] p-5 shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
        <div className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-slate-400" />
          <h2 className="text-sm font-semibold text-slate-100">نکته‌ی دامنه برای ایران</h2>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          دسترسی به <span className="font-mono" dir="ltr">*.workers.dev</span> در برخی شبکه‌ها محدود است؛ یک
          زیردامنه‌ی شخصی در Workers Routes پایدارتر است. تلگرام مستقیم با Worker حرف می‌زند و فیلترشکن لازم
          نیست.
        </p>
      </section>
    </div>
  );
};
