import React, { useState } from 'react';
import { ArrowUpRight, Github, GitBranch, KeyRound, Loader2, Rocket, ShieldCheck } from 'lucide-react';
import { ApiError, SessionInfo, apiPost } from '../lib/api';

interface LoginViewProps {
  info: SessionInfo;
  onSignedIn: () => void;
  notice?: string | null;
}

const HIGHLIGHTS = [
  {
    icon: GitBranch,
    title: 'ورک‌فلو داخل مخزن خودت',
    body: 'هر بار ذخیره، فایل teleflow/pipeline.json در گیت‌هاب تو کامیت می‌شود.',
  },
  {
    icon: KeyRound,
    title: 'توکن کلودفلر به‌عنوان Secret',
    body: 'توکن رمزنگاری‌شده در Actions secret همان مخزن می‌نشیند، نه در مرورگر.',
  },
  {
    icon: Rocket,
    title: 'استقرار بدون سرور',
    body: 'ربات روی Cloudflare Workers دیپلوی می‌شود و Webhook تلگرام خودکار وصل می‌گردد.',
  },
];

export const LoginView: React.FC<LoginViewProps> = ({ info, onSignedIn, notice }) => {
  const [showToken, setShowToken] = useState(!info.oauthConfigured);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitToken = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiPost('/api/auth/token', { token: token.trim() });
      onSignedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ورود ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-[100dvh] w-full overflow-hidden bg-[#05060A] text-slate-100">
      {/* Ambient mesh — fixed and pointer-free so it never repaints on scroll */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0">
        <div className="absolute -top-40 right-[-10%] h-[38rem] w-[38rem] rounded-full bg-sky-500/20 blur-[140px]" />
        <div className="absolute bottom-[-18rem] left-[-6%] h-[34rem] w-[34rem] rounded-full bg-emerald-400/10 blur-[150px]" />
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-l from-transparent via-white/25 to-transparent" />
      </div>

      <div className="relative mx-auto flex min-h-[100dvh] w-full max-w-6xl flex-col justify-center px-5 py-14 sm:px-8">
        <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
          {/* Editorial column */}
          <div>
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.06] ring-1 ring-white/15">
                <span className="block h-2 w-2 rounded-full bg-sky-400" />
              </span>
              <span className="text-xs font-medium text-slate-400">استودیوی تلگرافلو</span>
            </div>

            <h1 className="mt-8 text-[2.35rem] font-bold leading-[1.15] tracking-tight text-white sm:text-5xl">
              ورک‌فلوی رباتت را
              <br />
              <span className="text-slate-400">در گیت‌هاب خودت</span> نگه دار.
            </h1>

            <p className="mt-6 hidden max-w-lg text-sm leading-7 text-slate-400 sm:block">
              بدون سرور و بدون پایگاه‌داده. برای شروع با گیت‌هاب وارد شو، یک مخزن تازه برای
              ورک‌فلو بساز و توکن کلودفلر را همان‌جا به‌عنوان Secret ثبت کن.
            </p>

            <ul className="mt-10 hidden space-y-4 sm:block">
              {HIGHLIGHTS.map((item, index) => (
                <li
                  key={item.title}
                  className="flex items-start gap-4"
                  style={{ animation: `tf-rise 700ms cubic-bezier(0.32,0.72,0,1) ${120 + index * 90}ms both` }}
                >
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.06] ring-1 ring-white/10">
                    <item.icon className="h-4 w-4 text-sky-300" strokeWidth={1.5} aria-hidden="true" />
                  </span>
                  <span>
                    <span className="block text-xs font-semibold text-slate-100">{item.title}</span>
                    <span className="mt-0.5 block text-[11px] leading-5 text-slate-400">{item.body}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Auth card — double bezel */}
          <div
            className="rounded-[2rem] bg-white/[0.05] p-1.5 ring-1 ring-white/10"
            style={{ animation: 'tf-rise 800ms cubic-bezier(0.32,0.72,0,1) both' }}
          >
            <div className="rounded-[calc(2rem-0.375rem)] bg-[#0A0C12]/90 p-7 shadow-[inset_0_1px_1px_rgba(255,255,255,0.06)] sm:p-8">
              <h2 className="text-lg font-semibold text-white">ورود به تلگرافلو</h2>
              <p className="mt-1.5 text-[11px] leading-5 text-slate-400">
                دسترسی‌های <span className="font-mono text-slate-300">repo</span> و{" "}
                <span className="font-mono text-slate-300">workflow</span> فقط برای ساخت مخزن، ثبت ورک‌فلو،
                ذخیره Secret و اجرای استقرار در Actions استفاده می‌شود.
              </p>

              {notice && (
                <div role="alert" className="mt-5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-[11px] leading-5 text-rose-200">
                  {notice}
                </div>
              )}

              {info.oauthConfigured ? (
                <a
                  href="/api/auth/github/start"
                  className="group mt-6 flex w-full items-center justify-between gap-3 rounded-full bg-white px-5 py-3.5 text-sm font-semibold text-slate-950 transition-all duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0C12] active:scale-[0.99]"
                >
                  <span className="flex items-center gap-2.5">
                    <Github className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    ورود با گیت‌هاب
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-950/[0.06] transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:-translate-y-px group-hover:translate-x-1">
                    <ArrowUpRight className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                  </span>
                </a>
              ) : (
                <div className="mt-6 rounded-xl border border-amber-300/25 bg-amber-400/[0.07] px-4 py-3 text-[11px] leading-5 text-amber-200">
                  ورود با گیت‌هاب هنوز پیکربندی نشده است. مقدارهای{' '}
                  <span className="font-mono text-amber-100">GITHUB_CLIENT_ID</span> و{' '}
                  <span className="font-mono text-amber-100">GITHUB_CLIENT_SECRET</span> را تنظیم کنید،
                  یا فعلاً با توکن دسترسی شخصی وارد شوید.
                </div>
              )}

              {!info.oauthConfigured || showToken ? (
                <form onSubmit={submitToken} className="mt-5 space-y-3">
                  <div>
                    <label htmlFor="login-token" className="mb-1.5 block text-[11px] font-medium text-slate-300">
                      توکن دسترسی شخصی گیت‌هاب
                    </label>
                    <input
                      id="login-token"
                      type="password"
                      value={token}
                      onChange={(event) => setToken(event.target.value)}
                      placeholder="ghp_..."
                      autoComplete="off"
                      dir="ltr"
                      className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy || token.trim().length < 20}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500/90 px-4 py-2.5 text-xs font-semibold text-slate-950 transition-colors duration-300 hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-slate-400"
                  >
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} aria-hidden="true" />}
                    {busy ? 'در حال بررسی توکن...' : 'ورود با توکن'}
                  </button>
                  <a
                    href="https://github.com/settings/tokens/new?scopes=repo,workflow&description=TeleFlow%20Studio"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-sky-300"
                  >
                    ساخت توکن با مجوز repo و workflow
                    <ArrowUpRight className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                  </a>
                  {info.oauthConfigured && (
                    <button
                      type="button"
                      onClick={() => setShowToken(false)}
                      className="block text-[11px] text-slate-500 hover:text-slate-300"
                    >
                      بازگشت به ورود با گیت‌هاب
                    </button>
                  )}
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowToken(true)}
                  className="mt-5 text-[11px] text-slate-500 transition-colors hover:text-slate-300"
                >
                  ورود با توکن دسترسی شخصی
                </button>
              )}

              {error && (
                <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-[11px] leading-5 text-rose-200">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <p className="mt-7 border-t border-white/[0.07] pt-4 text-[10px] leading-5 text-slate-500">
                نشست در یک کوکی رمزنگاری‌شده و HttpOnly نگه‌داری می‌شود؛ توکن گیت‌هاب در
                localStorage ذخیره نمی‌شود.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
