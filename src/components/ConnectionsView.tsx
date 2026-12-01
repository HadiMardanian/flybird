import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Download,
  ExternalLink,
  Github,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { PipelineDocument, pipelineSchema } from '../core/schema';
import {
  ApiError,
  CloudflareConnectResult,
  CloudflareStatus,
  FlowSyncState,
  RepoSummary,
  SessionInfo,
  apiGet,
  apiPost,
} from '../lib/api';

interface ConnectionsViewProps {
  session: SessionInfo;
  repo: RepoSummary | null;
  onSelectRepo: (repo: RepoSummary | null) => void;
  onSignedOut: () => void;
  pipeline: PipelineDocument;
  onLoadPipeline: (pipeline: PipelineDocument) => void;
  sync: FlowSyncState;
  onSaveFlow: (note?: string) => Promise<void>;
  cloudflareTokenUrl: string;
}

const Card: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <div className={`rounded-[1.6rem] bg-white/[0.04] p-1.5 ring-1 ring-white/10 ${className ?? ''}`}>
    <div className="rounded-[calc(1.6rem-0.375rem)] bg-[#12151d] p-6 shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
      {children}
    </div>
  </div>
);

const Pill: React.FC<{
  children: React.ReactNode;
  tone?: 'sky' | 'emerald' | 'rose' | 'slate';
}> = ({ children, tone = 'slate' }) => {
  const tones = {
    sky: 'bg-sky-400/10 text-sky-300 ring-sky-400/30',
    emerald: 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30',
    rose: 'bg-rose-500/10 text-rose-300 ring-rose-500/30',
    slate: 'bg-white/[0.05] text-slate-300 ring-white/10',
  } as const;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ${tones[tone]}`}>
      {children}
    </span>
  );
};

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({
  session,
  repo,
  onSelectRepo,
  onSignedOut,
  pipeline,
  onLoadPipeline,
  sync,
  onSaveFlow,
  cloudflareTokenUrl,
}) => {
  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const [newName, setNewName] = useState('teleflow-flows');
  const [isPrivate, setIsPrivate] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [cfToken, setCfToken] = useState('');
  const [cfBusy, setCfBusy] = useState(false);
  const [cfError, setCfError] = useState<string | null>(null);
  const [cfResult, setCfResult] = useState<CloudflareConnectResult | null>(null);
  const [cfStatus, setCfStatus] = useState<CloudflareStatus | null>(null);
  const [cfStatusBusy, setCfStatusBusy] = useState(false);
  const [cfStatusError, setCfStatusError] = useState<string | null>(null);
  const [cfStatusNonce, setCfStatusNonce] = useState(0);
  const [cfEditing, setCfEditing] = useState(false);

  const [loadBusy, setLoadBusy] = useState(false);
  const [loadMessage, setLoadMessage] = useState<string | null>(null);

  const loadRepos = async () => {
    setLoadingRepos(true);
    setRepoError(null);
    try {
      const data = await apiGet<{ repos: RepoSummary[] }>('/api/github/repos');
      setRepos(data.repos);
    } catch (error) {
      setRepoError(error instanceof ApiError ? error.message : 'دریافت مخزن‌ها ناموفق بود.');
    } finally {
      setLoadingRepos(false);
    }
  };

  useEffect(() => {
    void loadRepos();
  }, [session.user?.login]);

  // The Cloudflare token lives as a repository secret, so ask GitHub whether it is already
  // stored instead of asking for a fresh token on every visit to this page.
  useEffect(() => {
    setCfResult(null);
    setCfEditing(false);
    setCfStatus(null);
    setCfStatusError(null);
    if (!repo) return;

    let alive = true;
    setCfStatusBusy(true);
    apiGet<CloudflareStatus>(`/api/cloudflare/status?repo=${encodeURIComponent(repo.fullName)}`)
      .then((data) => {
        if (alive) setCfStatus(data);
      })
      .catch((error) => {
        if (!alive) return;
        setCfStatus(null);
        setCfStatusError(
          error instanceof ApiError ? error.message : 'خواندن وضعیت اتصال ناموفق بود.'
        );
      })
      .finally(() => {
        if (alive) setCfStatusBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [repo?.fullName, cfStatusNonce]);

  // The deploy workflow asks Cloudflare whether the stored token still works; a
  // rejection means the secret is there but dead, so the card must not stay green.
  const cfRejected = cfStatus?.lastDeploy?.ok === false;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = needle
      ? repos.filter((item) => item.fullName.toLowerCase().includes(needle))
      : repos;
    return list.slice(0, 60);
  }, [repos, query]);

  const createRepo = async (event: React.FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const data = await apiPost<{ repo: RepoSummary }>('/api/github/repos', {
        name: newName.trim(),
        private: isPrivate,
      });
      onSelectRepo(data.repo);
      setRepos((prev) => [data.repo, ...prev]);
      setCfResult(null);
    } catch (error) {
      setCreateError(error instanceof ApiError ? error.message : 'ساخت مخزن ناموفق بود.');
    } finally {
      setCreating(false);
    }
  };

  const connectCloudflare = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!repo) return;
    setCfError(null);
    setCfBusy(true);
    try {
      const data = await apiPost<CloudflareConnectResult>('/api/cloudflare/token', {
        repo: repo.fullName,
        token: cfToken.trim(),
      });
      setCfResult(data);
      setCfStatus({
        connected: true,
        accountId: data.accountId ?? data.accounts[0]?.id ?? null,
        secret: data.secret,
        lastDeploy: null,
      });
      setCfEditing(false);
      setCfToken('');
    } catch (error) {
      setCfResult(null);
      setCfError(error instanceof ApiError ? error.message : 'اتصال کلودفلر ناموفق بود.');
    } finally {
      setCfBusy(false);
    }
  };

  const loadFlow = async () => {
    if (!repo) return;
    if (
      !window.confirm(
        `ورک‌فلو ذخیره‌شده در «${repo.fullName}» جایگزین ورک‌فلوی فعلی استودیو شود؟`
      )
    )
      return;

    setLoadMessage(null);
    setLoadBusy(true);
    try {
      const data = await apiGet<{ found: boolean; pipeline?: unknown }>(
        `/api/github/flow?repo=${encodeURIComponent(repo.fullName)}`
      );
      const parsed = pipelineSchema.safeParse(data.pipeline);
      if (!data.found || !parsed.success) {
        setLoadMessage('در این مخزن ورک‌فلوی ذخیره‌شده‌ای پیدا نشد.');
        return;
      }
      onLoadPipeline(parsed.data);
      setLoadMessage('ورک‌فلو از گیت‌هاب بارگذاری شد.');
    } catch (error) {
      setLoadMessage(error instanceof ApiError ? error.message : 'بارگذاری ورک‌فلو ناموفق بود.');
    } finally {
      setLoadBusy(false);
    }
  };

  const synced = sync.state === 'saved' && Boolean(sync.result);

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0D12]">
      <div className="mx-auto w-full max-w-6xl px-5 py-9 sm:px-6">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <span className="text-[10px] font-medium uppercase tracking-[0.22em] text-slate-500">
              Workspace connections
            </span>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-white">اتصال‌ها</h1>
            <p className="mt-1.5 max-w-xl text-sm leading-6 text-slate-400">
              حساب گیت‌هاب، مخزن نگه‌داری ورک‌فلو و توکن کلودفلر — همه از همین صفحه.
            </p>
          </div>

          {session.user && (
            <div className="flex items-center gap-3 rounded-full bg-white/[0.04] px-3 py-2 ring-1 ring-white/10">
              {session.user.avatarUrl ? (
                <img
                  src={session.user.avatarUrl}
                  alt=""
                  className="h-7 w-7 rounded-full ring-1 ring-white/10"
                />
              ) : (
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-400/15 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-400/30">
                  {session.user.login.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="text-xs font-medium text-slate-200" dir="ltr">
                @{session.user.login}
              </span>
              <button
                type="button"
                onClick={onSignedOut}
                className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-200"
              >
                <LogOut className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                خروج
              </button>
            </div>
          )}
        </header>

        <div className="mt-8 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* GitHub repository */}
          <Card className="lg:col-span-7">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.06] text-slate-200 ring-1 ring-white/10">
                  <Github className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-white">مخزن ورک‌فلو</h2>
                  <p className="mt-1 text-[11px] leading-5 text-slate-400">
                    ورک‌فلو در مسیر <span className="font-mono text-slate-300" dir="ltr">{session.flowPath}</span> کامیت
                    می‌شود و هر تغییر یک کامیت تازه در تاریخچه‌ات می‌سازد.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadRepos()}
                disabled={loadingRepos}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition-colors hover:bg-white/[0.06] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${loadingRepos ? 'animate-spin' : ''}`} strokeWidth={1.5} aria-hidden="true" />
                به‌روزرسانی
              </button>
            </div>

            {repo ? (
              <div className="mt-5 rounded-xl border border-emerald-400/30 bg-emerald-400/[0.07] px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300" dir="ltr">
                      {repo.private ? (
                        <Lock className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      ) : (
                        <Github className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      )}
                      {repo.fullName}
                    </div>
                    <div className="mt-1 text-[11px] text-emerald-300/80">
                      مخزن فعال · شاخه {repo.defaultBranch}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={repo.htmlUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-400/20"
                    >
                      باز کردن
                      <ExternalLink className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      onClick={() => onSelectRepo(null)}
                      className="rounded-lg px-2.5 py-1 text-[11px] text-emerald-300 hover:bg-emerald-400/10"
                    >
                      تغییر
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-5 rounded-xl border border-dashed border-white/15 px-4 py-3 text-[11px] text-slate-400">
                هنوز مخزنی انتخاب نشده است. یک مخزن تازه بساز یا از فهرست پایین یکی را برگزین.
              </p>
            )}

            <form onSubmit={createRepo} className="mt-6 rounded-xl bg-white/[0.03] p-4 ring-1 ring-white/[0.08]">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <Plus className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                ساخت مخزن تازه
              </div>
              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label htmlFor="repo-name" className="mb-1.5 block text-[11px] font-medium text-slate-400">
                    نام مخزن
                  </label>
                  <input
                    id="repo-name"
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                    dir="ltr"
                    className="tf-input rounded-lg px-3 py-2 font-mono text-xs"
                  />
                </div>
                <label className="flex items-center gap-2 pb-2 text-[11px] text-slate-400">
                  <input
                    type="checkbox"
                    checked={isPrivate}
                    onChange={(event) => setIsPrivate(event.target.checked)}
                    className="h-3.5 w-3.5 rounded border-white/20 bg-white/[0.05] text-sky-400 focus:ring-sky-400/50"
                  />
                  خصوصی
                </label>
                <button
                  type="submit"
                  disabled={creating || !newName.trim()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-400 px-4 py-2 text-[11px] font-semibold text-slate-950 transition-colors hover:bg-sky-300 disabled:opacity-40"
                >
                  {creating && <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} aria-hidden="true" />}
                  ساخت و انتخاب
                </button>
              </div>
              <p className="mt-2.5 text-[10px] leading-5 text-slate-500">
                نام باید یکتا باشد؛ اگر مخزنی با این نام وجود داشته باشد گیت‌هاب خطا برمی‌گرداند و
                می‌توانی همان را از فهرست انتخاب کنی.
              </p>
              {createError && (
                <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  <span>{createError}</span>
                </div>
              )}
            </form>

            <div className="mt-6">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] font-medium text-slate-400">
                  مخزن‌های تو ({repos.length})
                </span>
                <div className="relative">
                  <Search className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" strokeWidth={1.5} aria-hidden="true" />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="جستجو…"
                    aria-label="جستجوی مخزن"
                    className="tf-input w-40 rounded-lg py-1.5 pr-8 pl-2.5 text-[11px]"
                  />
                </div>
              </div>

              {repoError && (
                <div role="alert" className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                  {repoError}
                </div>
              )}

              <div className="mt-3 max-h-72 overflow-y-auto rounded-xl border border-white/10 divide-y divide-white/[0.06]">
                {loadingRepos && repos.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 px-3 py-6 text-[11px] text-slate-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} aria-hidden="true" />
                    در حال خواندن مخزن‌ها…
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="px-3 py-6 text-center text-[11px] text-slate-500">
                    مخزنی پیدا نشد.
                  </div>
                ) : (
                  filtered.map((item) => {
                    const active = repo?.fullName === item.fullName;
                    return (
                      <button
                        key={item.fullName}
                        type="button"
                        onClick={() => {
                          onSelectRepo(item);
                          setCfResult(null);
                        }}
                        className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-right transition-colors ${
                          active ? 'bg-sky-400/[0.08]' : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {item.private ? (
                            <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={1.5} aria-hidden="true" />
                          ) : (
                            <Github className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={1.5} aria-hidden="true" />
                          )}
                          <span className="truncate font-mono text-[11px] text-slate-200" dir="ltr">
                            {item.fullName}
                          </span>
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-500">
                          {active ? 'انتخاب‌شده' : 'انتخاب'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </Card>

          <div className="space-y-6 lg:col-span-5">
            {/* Cloudflare */}
            <Card>
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-400/10 text-amber-300 ring-1 ring-amber-400/30">
                  <Cloud className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-white">کلودفلر</h2>
                    <Pill tone={cfRejected ? 'rose' : cfStatus?.connected ? 'emerald' : 'slate'}>
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          cfRejected
                            ? 'bg-rose-500'
                            : cfStatus?.connected
                              ? 'bg-emerald-400'
                              : 'bg-slate-600'
                        }`}
                        aria-hidden="true"
                      />
                      {cfRejected ? 'توکن رد شد' : cfStatus?.connected ? 'متصل' : 'متصل نیست'}
                    </Pill>
                  </div>
                  <p className="mt-1 text-[11px] leading-5 text-slate-400">
                    توکن در Secret همین مخزن نگه‌داری می‌شود؛ فقط یک بار لازم است.
                  </p>
                  <p
                    className="mt-1 truncate font-mono text-[10px] text-slate-400"
                    dir="ltr"
                    title={repo?.fullName}
                  >
                    {repo?.fullName ?? 'بدون مخزن'}
                  </p>
                </div>
              </div>

              {cfStatusBusy && !cfStatus && (
                <p className="mt-5 flex items-center gap-2 text-[11px] text-slate-400" role="status">
                  <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} aria-hidden="true" />
                  بررسی اینکه توکن قبلاً ذخیره شده یا نه…
                </p>
              )}

              {!repo && !cfStatusBusy && (
                <p className="mt-5 rounded-xl border border-dashed border-white/15 px-4 py-3 text-[11px] leading-5 text-slate-400">
                  اول مخزن را از ستون کنار انتخاب کن؛ Secret داخل همان مخزن ثبت می‌شود.
                </p>
              )}

              {cfStatus?.connected && !cfEditing ? (
                <div
                  className={`mt-5 rounded-2xl p-4 ring-1 ${
                    cfRejected
                      ? 'bg-rose-500/[0.06] ring-rose-500/25'
                      : 'bg-white/[0.03] ring-white/[0.08]'
                  }`}
                >
                  {cfRejected && (
                    <div
                      role="alert"
                      className="mb-3 rounded-xl border border-rose-500/30 bg-white/[0.03] px-3 py-2 text-[11px] leading-5 text-rose-200"
                    >
                      <div className="flex items-start gap-2">
                        <AlertCircle
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <span>
                          <span className="font-semibold">کلودفلر این توکن را رد کرد.</span>{' '}}
                          {cfStatus.lastDeploy?.reason === 'cloudflare_token_expired'
                            ? 'توکن منقضی شده است.'
                            : cfStatus.lastDeploy?.reason === 'cloudflare_token_disabled'
                              ? 'توکن غیرفعال شده است.'
                              : 'توکن باطل یا حذف شده است.'}{' '}
                          آخرین استقرار این را گزارش کرد، پس Secret هست ولی کار نمی‌کند. یک توکن
                          تازه بساز و همین‌جا ذخیره کن.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCfEditing(true);
                          setCfError(null);
                        }}
                        className="mt-2 rounded-lg bg-rose-500/90 px-3 py-1.5 text-[11px] font-medium text-white transition-colors hover:bg-rose-500"
                      >
                        توکن تازه بده
                      </button>
                    </div>
                  )}
                  <div className="flex items-start gap-2 text-[11px] font-semibold text-slate-100">
                    {cfRejected ? (
                      <AlertCircle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      توکن برای مخزن{' '}
                      <span className="font-mono text-[10px]" dir="ltr">
                        {repo?.fullName}
                      </span>{' '}
                      ذخیره شده است
                    </span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <Pill tone="slate">
                      <span className="font-mono" dir="ltr">
                        {cfStatus.secret.name}
                      </span>
                    </Pill>
                    {(cfResult?.accounts[0]?.name || cfStatus.accountId) && (
                      <Pill tone="slate">
                        <span className="font-mono" dir="ltr">
                          {cfResult?.accounts[0]?.name ?? `${cfStatus.accountId?.slice(0, 10)}…`}
                        </span>
                      </Pill>
                    )}
                  </div>
                  <p className="mt-3 text-[10px] leading-5 text-slate-500">
                    گیت‌هاب مقدار Secret را به هیچ برنامه‌ای برنمی‌گرداند؛ استودیو فقط وجود آن را
                    می‌بیند. تا وقتی خودت لغوش نکنی، دوباره خواسته نمی‌شود.
                  </p>
                  <div className="mt-3.5 flex flex-wrap items-center gap-3 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setCfEditing(true);
                        setCfError(null);
                      }}
                      className="rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 font-medium text-slate-200 transition-colors hover:bg-white/[0.08]"
                    >
                      تعویض توکن
                    </button>
                    <button
                      type="button"
                      onClick={() => setCfStatusNonce((value) => value + 1)}
                      className="inline-flex items-center gap-1 font-medium text-slate-400 transition-colors hover:text-slate-200"
                    >
                      <RefreshCw className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                      بررسی دوباره
                    </button>
                    <a
                      href="https://dash.cloudflare.com/profile/api-tokens"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-slate-400 transition-colors hover:text-slate-200"
                    >
                      مدیریت توکن‌ها در کلودفلر
                      <ArrowUpRight className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                    </a>
                  </div>
                </div>
              ) : (
                <div className="mt-5">
                  {cfStatusError && (
                    <div
                      role="alert"
                      className="mb-3 flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-300"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                      <span>
                        وضعیت اتصال خوانده نشد: {cfStatusError}
                        <button
                          type="button"
                          onClick={() => setCfStatusNonce((value) => value + 1)}
                          className="ms-1 font-semibold underline underline-offset-2"
                        >
                          دوباره تلاش کن
                        </button>
                      </span>
                    </div>
                  )}

                  {cfStatus && !cfStatus.connected && (
                    <p className="mb-3 text-[11px] leading-5 text-slate-400">
                      برای مخزن{' '}
                      <span className="font-mono text-[10px] text-slate-300" dir="ltr">
                        {repo?.fullName}
                      </span>{' '}
                      هنوز توکنی ذخیره نشده است. اگر قبلاً جای دیگری ذخیره کرده‌ای، همان توکن را یک
                      بار اینجا وارد کن.
                    </p>
                  )}

                  <form onSubmit={connectCloudflare}>
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-slate-400">
                      <label htmlFor="cf-token">توکن API کلودفلر</label>
                      {cfEditing && (
                        <button
                          type="button"
                          onClick={() => {
                            setCfEditing(false);
                            setCfToken('');
                            setCfError(null);
                          }}
                          className="text-[10px] font-normal text-slate-500 transition-colors hover:text-slate-300"
                        >
                          انصراف
                        </button>
                      )}
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        id="cf-token"
                        type="password"
                        value={cfToken}
                        onChange={(event) => setCfToken(event.target.value)}
                        placeholder="یک بار paste کن؛ بعد از آن ذخیره می‌شود"
                        autoComplete="new-password"
                        spellCheck={false}
                        dir="ltr"
                        className="tf-input w-full flex-1 rounded-xl px-3 py-2 font-mono text-xs placeholder:font-sans"
                      />
                      <button
                        type="submit"
                        disabled={!repo || cfBusy || cfToken.trim().length < 20}
                        className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-sky-400 px-4 py-2 text-[11px] font-semibold text-slate-950 transition-colors hover:bg-sky-300 disabled:opacity-40"
                      >
                        {cfBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} aria-hidden="true" />
                        ) : (
                          <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                        )}
                        {cfBusy ? 'در حال بررسی…' : 'ذخیره و اتصال'}
                      </button>
                    </div>
                  </form>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                    <a
                      href={cloudflareTokenUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-sky-300 transition-colors hover:text-sky-200"
                    >
                      <ArrowUpRight className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                      ساخت توکن با مجوزهای آماده
                    </a>
                    <span className="leading-5 text-slate-500">
                      Workers Scripts · Account Settings · Workers KV
                    </span>
                  </div>
                </div>
              )}

              {cfError && (
                <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  <span>{cfError}</span>
                </div>
              )}

            </Card>

            {/* Sync */}
            <Card>
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.06] text-slate-200 ring-1 ring-white/10">
                  <CloudUpload className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-white">هم‌گام‌سازی ورک‌فلو</h2>
                  <p className="mt-1 text-[11px] leading-5 text-slate-400">
                    با هر «ذخیره نسخه» در استودیو، فایل ورک‌فلو در مخزن هم کامیت می‌شود.
                  </p>
                </div>
              </div>

              {sync.state === 'error' && (
                <div role="alert" className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                  {sync.message}
                </div>
              )}

              {synced && (
                <div role="status" className="mt-4 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2.5 text-[11px] text-slate-300">
                  <div className="flex items-center gap-1.5 font-medium text-slate-100">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" strokeWidth={1.5} aria-hidden="true" />
                    آخرین ذخیره: {new Date(sync.result!.savedAt).toLocaleString('fa-IR')}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] text-slate-500" dir="ltr">
                      {sync.result!.path}
                    </span>
                    <a
                      href={sync.result!.fileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-sky-300 hover:underline"
                    >
                      مشاهده در گیت‌هاب
                      <ExternalLink className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                    </a>
                  </div>
                </div>
              )}

              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => void onSaveFlow()}
                  disabled={!repo || sync.state === 'saving'}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-[11px] font-semibold text-slate-950 transition-colors hover:bg-sky-300 disabled:opacity-40"
                >
                  {sync.state === 'saving' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <CloudUpload className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  )}
                  ذخیره ورک‌فلو در گیت‌هاب
                </button>
                <button
                  type="button"
                  onClick={() => void loadFlow()}
                  disabled={!repo || loadBusy}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-2 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.07] disabled:opacity-40"
                >
                  {loadBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <Download className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  )}
                  بارگذاری از گیت‌هاب
                </button>
              </div>

              {loadMessage && (
                <p className="mt-2 text-[10px] leading-5 text-slate-400" role="status">
                  {loadMessage}
                </p>
              )}

              {!session.sessionSecretConfigured && (
                <p className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[10px] leading-5 text-amber-300">
                  برای پایدار ماندن نشست بین ری‌استارت‌ها، متغیر{' '}
                  <span className="font-mono">SESSION_SECRET</span> را تنظیم کن.
                </p>
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
};
