import { pipelineSchema } from '../src/core/schema.ts';
import { DEPLOY_REPORT_PATH } from './deployWorkflow.ts';
import { sealToPublicKey } from './sealedbox.ts';
import {
  ApiEnv,
  clearCookie,
  envString,
  getCookie,
  json,
  randomId,
  redirect,
  serializeCookie,
} from './http.ts';
import {
  GithubSession,
  readSession,
  sessionClearCookie,
  sessionCookie,
  sessionSecretConfigured,
} from './session.ts';

/**
 * GitHub integration:
 *   - OAuth login (falls back to a personal access token when no OAuth app is
 *     configured), stored as an encrypted HttpOnly cookie
 *   - listing and creating the repository that holds the workflow
 *   - committing the workflow JSON into that repository
 *   - storing the Cloudflare token as an encrypted Actions secret in that repo
 */

const GITHUB_API = 'https://api.github.com';
const OAUTH_STATE_COOKIE = 'tf_oauth_state';
const FLOW_PATH = 'teleflow/pipeline.json';
/** Must stay identical to the callback URL registered on the GitHub OAuth app. */
export const OAUTH_CALLBACK_PATH = '/github_callback';
export const REPO_PATH = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export class GithubError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface GithubUser {
  login: string;
  name: string | null;
  avatar_url: string | null;
}

interface GithubRepo {
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  html_url: string;
  owner?: { login: string };
  permissions?: { push?: boolean; admin?: boolean };
}

export interface GithubContent {
  content?: string;
  encoding?: string;
  sha?: string;
  html_url?: string;
}

export async function github<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${GITHUB_API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'TeleFlow-Studio',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });

  const data = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const message =
      (data as { message?: string; errors?: { message?: string }[] } | null)?.message ??
      (data as { errors?: { message?: string }[] } | null)?.errors?.[0]?.message ??
      `GitHub API ${response.status}`;
    throw new GithubError(response.status, message);
  }
  return data as T;
}

/** Maps GitHub failures, and turns a revoked/expired token into a fresh login. */
export const githubFailure = (error: unknown, message: string) =>
  error instanceof GithubError && error.status === 401
    ? json(
        {
          ok: false,
          code: 'unauthenticated',
          error: 'نشست گیت‌هاب منقضی یا باطل شده است. دوباره وارد شو.',
        },
        401
      )
    : json({ ok: false, error: message }, 502);

export const unauthorized = () =>
  json(
    { ok: false, code: 'unauthenticated', error: 'برای ادامه باید با گیت‌هاب وارد شوید.' },
    401
  );

export async function requireSession(request: Request, env: ApiEnv): Promise<GithubSession | null> {
  return readSession(request, env);
}

/** Reads a text file; returns null when the path does not exist. */
export async function readRepoFile(
  token: string,
  repo: string,
  path: string
): Promise<{ sha: string; text: string; htmlUrl?: string } | null> {
  try {
    const file = await github<GithubContent>(token, `/repos/${repo}/contents/${path}`);
    return { sha: file.sha ?? '', text: decodeContent(file), htmlUrl: file.html_url };
  } catch (error) {
    if (error instanceof GithubError && error.status === 404) return null;
    throw error;
  }
}

/** Commits a text file, skipping the commit when the content is unchanged. */
export async function writeRepoFile(
  token: string,
  repo: string,
  path: string,
  text: string,
  message: string
): Promise<{ sha: string; changed: boolean; htmlUrl: string }> {
  const existing = await readRepoFile(token, repo, path);
  if (existing && existing.text === text) {
    return { sha: existing.sha, changed: false, htmlUrl: existing.htmlUrl ?? '' };
  }

  const commit = await github<{ content?: { sha?: string; html_url?: string }; commit?: { sha?: string } }>(
    token,
    `/repos/${repo}/contents/${path}`,
    {
      method: 'PUT',
      body: JSON.stringify({
        message,
        content: encodeContent(text),
        ...(existing?.sha ? { sha: existing.sha } : {}),
      }),
    }
  );

  return {
    sha: commit.commit?.sha ?? commit.content?.sha ?? '',
    changed: true,
    htmlUrl: commit.content?.html_url ?? '',
  };
}

/** Encrypts a value with the repository public key and stores it as an Actions secret. */
export async function storeRepoSecret(
  token: string,
  repo: string,
  name: string,
  value: string
): Promise<void> {
  const publicKey = await github<{ key_id: string; key: string }>(
    token,
    `/repos/${repo}/actions/secrets/public-key`
  );
  const sealed = sealToPublicKey(new TextEncoder().encode(value), base64ToBytes(publicKey.key));
  await github(token, `/repos/${repo}/actions/secrets/${name}`, {
    method: 'PUT',
    body: JSON.stringify({ encrypted_value: bytesToBase64(sealed), key_id: publicKey.key_id }),
  });
}

/** True when the repository already has that Actions secret (values stay unreadable). */
export async function hasRepoSecret(token: string, repo: string, name: string): Promise<boolean> {
  try {
    await github(token, `/repos/${repo}/actions/secrets/${name}`);
    return true;
  } catch (error) {
    if (error instanceof GithubError && error.status === 404) return false;
    throw error;
  }
}

/** Creates or updates an Actions variable (variables, unlike secrets, are readable). */
export async function setRepoVariable(
  token: string,
  repo: string,
  name: string,
  value: string
): Promise<void> {
  try {
    await github(token, `/repos/${repo}/actions/variables/${name}`, {
      method: 'PATCH',
      body: JSON.stringify({ name, value }),
    });
  } catch (error) {
    if (!(error instanceof GithubError && error.status === 404)) throw error;
    await github(token, `/repos/${repo}/actions/variables`, {
      method: 'POST',
      body: JSON.stringify({ name, value }),
    });
  }
}

export async function getRepoVariable(
  token: string,
  repo: string,
  name: string
): Promise<string | null> {
  try {
    const data = await github<{ value?: string }>(
      token,
      `/repos/${repo}/actions/variables/${name}`
    );
    return data.value ?? null;
  } catch (error) {
    if (error instanceof GithubError && error.status === 404) return null;
    throw error;
  }
}

const toRepoSummary = (repo: GithubRepo) => ({
  fullName: repo.full_name,
  name: repo.name,
  private: repo.private,
  defaultBranch: repo.default_branch,
  htmlUrl: repo.html_url,
  owner: repo.owner?.login ?? repo.full_name.split('/')[0],
});

const callbacksBase = (request: Request, env: ApiEnv): string =>
  envString(env, 'APP_ORIGIN') ?? new URL(request.url).origin;

/** GET /api/session */
export async function handleSession(request: Request, env: ApiEnv) {
  const session = await requireSession(request, env);
  return json({
    ok: true,
    signedIn: Boolean(session),
    user: session
      ? { login: session.login, name: session.name, avatarUrl: session.avatarUrl, via: session.via }
      : null,
    oauthConfigured: Boolean(envString(env, 'GITHUB_CLIENT_ID') && envString(env, 'GITHUB_CLIENT_SECRET')),
    sessionSecretConfigured: sessionSecretConfigured(env),
    flowPath: FLOW_PATH,
    // Presence only — the sealed values never leave the server.
    deployCredentials: session
      ? {
          cloudflare: Boolean(session.deploy?.cfApiToken),
          bot: Boolean(session.deploy?.botToken),
          botUsername: session.deploy?.botUsername ?? null,
          // The account the user last deployed to, so a multi-account token keeps
          // preselecting the same account instead of falling back to the first.
          accountId: session.deploy?.accountId ?? null,
        }
      : null,
  });
}

/** GET /api/auth/github/start */
export async function handleOAuthStart(request: Request, env: ApiEnv) {
  const clientId = envString(env, 'GITHUB_CLIENT_ID');
  const clientSecret = envString(env, 'GITHUB_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    return json(
      {
        ok: false,
        code: 'oauth_not_configured',
        error:
          'ورود با گیت‌هاب هنوز پیکربندی نشده است. GITHUB_CLIENT_ID و GITHUB_CLIENT_SECRET را تنظیم کنید یا با توکن دسترسی شخصی وارد شوید.',
      },
      503
    );
  }

  const state = randomId(16);
  const authorizeUrl = new URL('https://github.com/login/oauth/authorize');
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set(
    'redirect_uri',
    `${callbacksBase(request, env)}${OAUTH_CALLBACK_PATH}`
  );
  // `workflow` is required to commit .github/workflows/teleflow-deploy.yml.
  authorizeUrl.searchParams.set('scope', 'repo workflow');
  authorizeUrl.searchParams.set('state', state);

  return redirect(authorizeUrl.toString(), {
    'set-cookie': serializeCookie(request, OAUTH_STATE_COOKIE, state, { maxAge: 600 }),
  });
}

/** GET /github_callback — the URL registered on the GitHub OAuth app */
export async function handleOAuthCallback(request: Request, env: ApiEnv) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const expectedState = getCookie(request, OAUTH_STATE_COOKIE);
  const clientId = envString(env, 'GITHUB_CLIENT_ID');
  const clientSecret = envString(env, 'GITHUB_CLIENT_SECRET');
  const appUrl = callbacksBase(request, env);

  const fail = (reason: string) =>
    redirect(`${appUrl}/?github=error&reason=${encodeURIComponent(reason)}`, {
      'set-cookie': clearCookie(request, OAUTH_STATE_COOKIE),
    });

  if (!clientId || !clientSecret) return fail('oauth_not_configured');
  if (!code || !state || !expectedState || state !== expectedState) return fail('state_mismatch');

  try {
    const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: `${appUrl}${OAUTH_CALLBACK_PATH}`,
      }),
    });
    const tokenData = (await tokenResponse.json().catch(() => ({}))) as {
      access_token?: string;
      error_description?: string;
    };
    if (!tokenData.access_token) return fail(tokenData.error_description || 'exchange_failed');

    const user = await github<GithubUser>(tokenData.access_token, '/user');
    // Keep the deploy credentials across a re-login instead of asking for them again.
    const previous = await readSession(request, env);
    const session: GithubSession = {
      token: tokenData.access_token,
      login: user.login,
      name: user.name,
      avatarUrl: user.avatar_url,
      via: 'oauth',
      iat: Date.now(),
      deploy: previous?.deploy,
    };

    const headers = new Headers({ location: `${appUrl}/?github=connected` });
    headers.append('set-cookie', await sessionCookie(request, session, env));
    headers.append('set-cookie', clearCookie(request, OAUTH_STATE_COOKIE));
    return new Response(null, { status: 302, headers });
  } catch {
    return fail('network_error');
  }
}

/** POST /api/auth/token — personal access token login */
export async function handleTokenLogin(request: Request, env: ApiEnv) {
  const body = (await request.json().catch(() => ({}))) as { token?: string };
  const token = body.token?.trim();
  if (!token || token.length < 20) {
    return json({ ok: false, error: 'توکن دسترسی گیت‌هاب معتبر نیست.' }, 400);
  }

  try {
    const user = await github<GithubUser>(token, '/user');
    const previous = await readSession(request, env);
    const session: GithubSession = {
      token,
      login: user.login,
      name: user.name,
      avatarUrl: user.avatar_url,
      via: 'pat',
      iat: Date.now(),
      deploy: previous?.deploy,
    };
    return json(
      { ok: true, user: { login: user.login, name: user.name, avatarUrl: user.avatar_url } },
      200,
      { 'set-cookie': await sessionCookie(request, session, env) }
    );
  } catch (error) {
    const status = error instanceof GithubError ? error.status : 502;
    return json(
      {
        ok: false,
        code: status === 401 ? 'token_invalid' : 'github_error',
        error:
          status === 401
            ? 'گیت‌هاب این توکن را نپذیرفت. توکن را بررسی کنید یا توکن تازه بسازید.'
            : 'ارتباط با گیت‌هاب برقرار نشد. دوباره تلاش کنید.',
      },
      status === 401 ? 401 : 502
    );
  }
}

/** POST /api/auth/logout */
export async function handleLogout(request: Request) {
  return json({ ok: true }, 200, { 'set-cookie': sessionClearCookie(request) });
}

/** GET /api/github/repos */
export async function handleListRepos(request: Request, env: ApiEnv) {
  const session = await requireSession(request, env);
  if (!session) return unauthorized();

  try {
    const repos = await github<GithubRepo[]>(
      session.token,
      '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member'
    );
    return json({
      ok: true,
      repos: repos
        .filter((repo) => repo.permissions?.push !== false)
        .map(toRepoSummary),
    });
  } catch (error) {
    return githubFailure(error, 'دریافت فهرست مخزن‌ها از گیت‌هاب ناموفق بود.');
  }
}

/** POST /api/github/repos — create a repository that does not exist yet */
export async function handleCreateRepo(request: Request, env: ApiEnv) {
  const session = await requireSession(request, env);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => ({}))) as {
    name?: string;
    private?: boolean;
    description?: string;
  };
  const name = body.name?.trim();

  if (!name || !/^[A-Za-z0-9._-]{1,100}$/.test(name)) {
    return json(
      { ok: false, error: 'نام مخزن فقط می‌تواند شامل حروف، عدد، خط تیره، نقطه و آندرلاین باشد.' },
      400
    );
  }

  try {
    const repo = await github<GithubRepo>(session.token, '/user/repos', {
      method: 'POST',
      body: JSON.stringify({
        name,
        private: body.private !== false,
        description: body.description?.trim() || 'TeleFlow Studio workflow and deployment secrets',
        auto_init: true,
      }),
    });
    return json({ ok: true, repo: toRepoSummary(repo) });
  } catch (error) {
    if (error instanceof GithubError && error.status === 422) {
      return json(
        {
          ok: false,
          code: 'repo_exists',
          error: 'مخزنی با این نام از قبل وجود دارد. نام دیگری انتخاب کنید یا همان مخزن را از فهرست برگزینید.',
        },
        409
      );
    }
    const message =
      error instanceof GithubError ? error.message : 'ساخت مخزن در گیت‌هاب ناموفق بود.';
    return json({ ok: false, code: 'github_error', error: message }, 502);
  }
}

/** GET /api/github/flow?repo=owner/name */
export async function handleReadFlow(request: Request, env: ApiEnv) {
  const session = await requireSession(request, env);
  if (!session) return unauthorized();

  const repo = new URL(request.url).searchParams.get('repo') ?? '';
  if (!REPO_PATH.test(repo)) {
    return json({ ok: false, error: 'مخزن انتخاب‌شده معتبر نیست.' }, 400);
  }

  try {
    const file = await github<GithubContent>(session.token, `/repos/${repo}/contents/${FLOW_PATH}`);
    const parsed = pipelineSchema.safeParse(JSON.parse(decodeContent(file)));
    if (!parsed.success) {
      return json({ ok: false, found: true, error: 'فایل ورک‌فلو در مخزن ساختار معتبری ندارد.' }, 422);
    }
    return json({ ok: true, found: true, pipeline: parsed.data, path: FLOW_PATH });
  } catch (error) {
    if (error instanceof GithubError && error.status === 404) {
      return json({ ok: true, found: false, path: FLOW_PATH });
    }
    return githubFailure(error, 'خواندن ورک‌فلو از گیت‌هاب ناموفق بود.');
  }
}

/** POST /api/github/flow — commit the current workflow into the repository */
export async function handleSaveFlow(request: Request, env: ApiEnv) {
  const session = await requireSession(request, env);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => ({}))) as {
    repo?: string;
    note?: string;
    pipeline?: unknown;
  };
  const repo = body.repo ?? '';
  const parsed = pipelineSchema.safeParse(body.pipeline);
  if (!REPO_PATH.test(repo)) return json({ ok: false, error: 'مخزن انتخاب‌شده معتبر نیست.' }, 400);
  if (!parsed.success) return json({ ok: false, error: 'ورک‌فلو معتبر نیست.' }, 422);

  const document = {
    version: 1,
    savedAt: new Date().toISOString(),
    note: body.note?.trim() || null,
    pipeline: parsed.data,
  };

  try {
    let sha: string | undefined;
    try {
      const existing = await github<GithubContent>(session.token, `/repos/${repo}/contents/${FLOW_PATH}`);
      sha = existing.sha;
    } catch (error) {
      if (!(error instanceof GithubError && error.status === 404)) throw error;
    }

    const commit = await github<{ content?: { sha?: string; html_url?: string }; commit?: { sha?: string } }>(
      session.token,
      `/repos/${repo}/contents/${FLOW_PATH}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message: `chore(teleflow): save workflow ${parsed.data.meta.name}`,
          content: encodeContent(JSON.stringify(document, null, 2)),
          ...(sha ? { sha } : {}),
        }),
      }
    );

    return json({
      ok: true,
      savedAt: document.savedAt,
      path: FLOW_PATH,
      repo,
      commitSha: commit.commit?.sha ?? commit.content?.sha ?? null,
      fileUrl: commit.content?.html_url ?? `https://github.com/${repo}/blob/HEAD/${FLOW_PATH}`,
    });
  } catch (error) {
    if (error instanceof GithubError && error.status === 401) {
      return githubFailure(error, 'ذخیره ورک‌فلو در گیت‌هاب ناموفق بود.');
    }
    const message =
      error instanceof GithubError ? error.message : 'ذخیره ورک‌فلو در گیت‌هاب ناموفق بود.';
    return json({ ok: false, code: 'github_error', error: message }, 502);
  }
}

/** POST /api/cloudflare/token — verify the Cloudflare token and store it as an Actions secret */
export async function handleCloudflareToken(request: Request, env: ApiEnv) {
  const session = await requireSession(request, env);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => ({}))) as { repo?: string; token?: string };
  const cfToken = body.token?.trim();
  const repo = body.repo ?? '';
  if (!cfToken || cfToken.length < 20) {
    return json({ ok: false, error: 'توکن Cloudflare معتبر نیست.' }, 400);
  }
  if (!REPO_PATH.test(repo)) return json({ ok: false, error: 'مخزن انتخاب‌شده معتبر نیست.' }, 400);

  let accounts: { id: string; name: string }[];
  try {
    const response = await fetch('https://api.cloudflare.com/client/v4/accounts?per_page=10', {
      headers: { authorization: `Bearer ${cfToken}` },
    });
    const data = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      result?: { id: string; name: string }[];
    };
    if (!response.ok || !data.success || !Array.isArray(data.result) || data.result.length === 0) {
      return json(
        {
          ok: false,
          code: 'account_inaccessible',
          error:
            'کلودفلر این توکن را نپذیرفت. مطمئن شوید مجوزهای Workers Scripts: Edit و Account Settings: Read روی توکن فعال است.',
        },
        400
      );
    }
    accounts = data.result.map((a) => ({ id: a.id, name: a.name }));
  } catch {
    return json({ ok: false, code: 'network_error', error: 'ارتباط با کلودفلر برقرار نشد.' }, 502);
  }

  try {
    await storeRepoSecret(session.token, repo, 'CLOUDFLARE_API_TOKEN', cfToken);
    // Remember the account id so the Actions deployment does not have to ask.
    const accountId = accounts.length === 1 ? accounts[0].id : null;
    if (accountId) {
      await setRepoVariable(session.token, repo, 'CLOUDFLARE_ACCOUNT_ID', accountId);
    }

    return json({
      ok: true,
      accounts,
      accountId,
      secret: { name: 'CLOUDFLARE_API_TOKEN', repo },
    });
  } catch (error) {
    const message =
      error instanceof GithubError
        ? error.status === 403
          ? 'گیت‌هاب اجازه ثبت secret را نداد. توکن دسترسی شما باید مجوز Actions secrets داشته باشد.'
          : error.message
        : 'ثبت secret در گیت‌هاب ناموفق بود.';
    return json({ ok: false, code: 'secret_error', error: message }, 502);
  }
}

interface LastDeployReport {
  ok?: boolean;
  reason?: string;
  checkedAt?: string;
  deployedAt?: string;
  runId?: string;
}

/**
 * Reads the report the deploy workflow commits. When the token check fails the
 * workflow writes `ok: false` with a reason; that is the only durable evidence
 * that a stored token stopped working, because Actions secrets are write-only.
 */
async function readDeployReport(token: string, repo: string): Promise<LastDeployReport | null> {
  const file = await readRepoFile(token, repo, DEPLOY_REPORT_PATH).catch(() => null);
  if (!file) return null;
  try {
    const parsed = JSON.parse(file.text) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as LastDeployReport) : null;
  } catch {
    return null;
  }
}

/**
 * GET /api/cloudflare/status — whether the repository already holds the token.
 * Secret values can never be read back, but their presence can, which is what lets the
 * studio show a connected state instead of asking for a fresh token on every visit.
 */
export async function handleCloudflareStatus(request: Request, env: ApiEnv) {
  const session = await requireSession(request, env);
  if (!session) return unauthorized();

  const repo = new URL(request.url).searchParams.get('repo') ?? '';
  if (!REPO_PATH.test(repo)) return json({ ok: false, error: 'مخزن انتخاب‌شده معتبر نیست.' }, 400);

  try {
    const connected = await hasRepoSecret(session.token, repo, 'CLOUDFLARE_API_TOKEN');
    const accountId = connected
      ? await getRepoVariable(session.token, repo, 'CLOUDFLARE_ACCOUNT_ID')
      : null;
    // The last deploy run is the only word on whether the stored token still works:
    // it asks Cloudflare directly and records a rejection in last-deploy.json.
    const report = connected ? await readDeployReport(session.token, repo) : null;
    const rejected = report?.ok === false;
    const lastDeploy = report
      ? {
          ok: !rejected,
          reason: rejected ? (report.reason ?? 'cloudflare_token_invalid') : null,
          checkedAt: (rejected ? report.checkedAt : report.deployedAt) ?? null,
          runId: report.runId ?? null,
        }
      : null;

    return json({
      ok: true,
      connected,
      accountId,
      secret: { name: 'CLOUDFLARE_API_TOKEN', repo },
      lastDeploy,
    });
  } catch (error) {
    const message =
      error instanceof GithubError
        ? error.message
        : 'بررسی وضعیت secret در گیت‌هاب ناموفق بود.';
    return json({ ok: false, code: 'github_error', error: message }, 502);
  }
}

/**
 * GET /api/bot/status — whether the repository already stores the Telegram bot token.
 * The token value is never returned; only its presence and the stored username.
 */
export async function handleBotTokenStatus(request: Request, env: ApiEnv) {
  const session = await requireSession(request, env);
  if (!session) return unauthorized();

  const repo = new URL(request.url).searchParams.get('repo') ?? '';
  if (!REPO_PATH.test(repo)) return json({ ok: false, error: 'مخزن انتخاب‌شده معتبر نیست.' }, 400);

  try {
    const connected = await hasRepoSecret(session.token, repo, 'TELEGRAM_BOT_TOKEN');
    const username = connected
      ? await getRepoVariable(session.token, repo, 'TELEGRAM_BOT_USERNAME')
      : null;
    return json({ ok: true, connected, username });
  } catch (error) {
    const message =
      error instanceof GithubError
        ? error.message
        : 'بررسی وضعیت توکن ربات ناموفق بود.';
    return json({ ok: false, code: 'github_error', error: message }, 502);
  }
}

export const encodeContent = (value: string): string =>
  bytesToBase64(new TextEncoder().encode(value));

export const decodeContent = (file: GithubContent): string => {
  const binary = atob((file.content ?? '').replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
