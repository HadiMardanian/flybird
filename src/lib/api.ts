export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface SessionUser {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  via: 'oauth' | 'pat';
}

export interface SessionInfo {
  signedIn: boolean;
  user: SessionUser | null;
  oauthConfigured: boolean;
  sessionSecretConfigured: boolean;
  flowPath: string;
  /** Presence of deploy credentials sealed in the session; values never reach the client. */
  deployCredentials?: {
    cloudflare: boolean;
    bot: boolean;
    botUsername: string | null;
    accountId: string | null;
  } | null;
}

export interface RepoSummary {
  fullName: string;
  name: string;
  private: boolean;
  defaultBranch: string;
  htmlUrl: string;
  owner: string;
}

export interface FlowSaveResult {
  savedAt: string;
  path: string;
  repo: string;
  commitSha: string | null;
  fileUrl: string;
}

export type FlowSyncState =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'saved'; result: FlowSaveResult }
  | { state: 'error'; message: string };

export interface ActionsDeployStep {
  name: string;
  status: string;
  durationMs: number;
}

export interface ActionsDeployReport {
  scriptName: string;
  workerUrl: string;
  buildHash: string;
  pipelineKey: string;
  botUsername: string;
  deployedAt: string;
  runId?: string;
}

/** Response of the Actions deployment and of its status polling endpoint. */
export interface ActionsDeployState {
  ok: boolean;
  status: string;
  conclusion: string | null;
  runId?: number;
  runUrl?: string;
  runNumber?: number;
  steps: ActionsDeployStep[];
  report?: ActionsDeployReport | null;
  pending: boolean;
  buildHash?: string;
  pipelineKey?: string;
  botUsername?: string;
  runtimeVersion?: string;
  error?: string;
}

export interface BotTokenStatus {
  connected: boolean;
  username: string | null;
}

export interface CloudflareConnectResult {
  accounts: { id: string; name: string }[];
  accountId?: string | null;
  secret: { name: string; repo: string };
}

/**
 * Presence check for the repository secret; the token value itself is never returned.
 * `lastDeploy` is the verdict of the newest deploy run, which is the only thing that
 * can tell a working token from one that was revoked in Cloudflare.
 */
export interface CloudflareStatus {
  connected: boolean;
  accountId: string | null;
  secret: { name: string; repo: string };
  lastDeploy: {
    ok: boolean;
    reason: string | null;
    checkedAt: string | null;
    runId: string | null;
  } | null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers: init?.body ? { 'content-type': 'application/json', ...init.headers } : init?.headers,
    });
  } catch {
    throw new ApiError('ارتباط با سرور برقرار نشد.', 0, 'network_error');
  }

  const data = (await response.json().catch(() => null)) as
    | (T & { ok?: boolean; error?: string; code?: string })
    | null;

  if (response.status === 401 && !path.startsWith('/api/auth/token')) {
    // The session cookie is gone or the GitHub token was revoked.
    window.dispatchEvent(new Event('teleflow:session-lost'));
  }

  if (!response.ok || !data) {
    throw new ApiError(
      data?.error || 'درخواست با خطا مواجه شد.',
      response.status,
      data?.code
    );
  }
  return data;
}

export const apiGet = <T>(path: string): Promise<T> => request<T>(path);

export const apiPost = <T>(path: string, body?: unknown): Promise<T> =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export const fetchSession = (): Promise<SessionInfo> => apiGet<SessionInfo>('/api/session');
