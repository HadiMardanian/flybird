import {
  ApiEnv,
  base64UrlToBytes,
  bytesToBase64Url,
  clearCookie,
  envString,
  getCookie,
  serializeCookie,
} from './http.ts';

/**
 * Stateless GitHub session stored in an AES-GCM encrypted HttpOnly cookie.
 *
 * There is no database in this deployment, so the access token travels in the
 * cookie and never in localStorage. The key comes from SESSION_SECRET; without
 * it a per-process random key is used, which keeps sessions working locally but
 * invalidates them on restart (and across Worker isolates in production).
 */

export const SESSION_COOKIE = 'tf_session';

/**
 * Deploy credentials the user entered once. They live in the same sealed session
 * cookie as the GitHub token, so the server can reuse them on later deploys
 * without a database and without ever exposing them to page scripts.
 * Repository secrets stay write-only, so this is the only way to stop asking.
 */
export interface DeployCredentials {
  cfApiToken?: string;
  botToken?: string;
  botUsername?: string;
  accountId?: string;
}

export interface GithubSession {
  token: string;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  via: 'oauth' | 'pat';
  iat: number;
  deploy?: DeployCredentials;
}

const encoder = new TextEncoder();

/**
 * Generated on first use: a Worker may not draw random values at module scope,
 * so this has to stay lazy or the whole worker fails to start.
 */
let fallbackSecret: string | null = null;
const ephemeralSecret = (): string =>
  (fallbackSecret ??= bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32))));

export const sessionSecretConfigured = (env: ApiEnv): boolean =>
  Boolean(envString(env, 'SESSION_SECRET') || envString(env, 'GITHUB_CLIENT_SECRET'));

async function encryptionKey(env: ApiEnv): Promise<CryptoKey> {
  const secret =
    envString(env, 'SESSION_SECRET') ?? envString(env, 'GITHUB_CLIENT_SECRET') ?? ephemeralSecret();
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(secret));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function sealSession(session: GithubSession, env: ApiEnv): Promise<string> {
  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(JSON.stringify(session))
  );
  return `${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

export async function openSession(value: string, env: ApiEnv): Promise<GithubSession | null> {
  try {
    const [ivPart, dataPart] = value.split('.');
    if (!ivPart || !dataPart) return null;
    const key = await encryptionKey(env);
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64UrlToBytes(ivPart) },
      key,
      base64UrlToBytes(dataPart)
    );
    const session = JSON.parse(new TextDecoder().decode(plaintext)) as GithubSession;
    return session?.token ? session : null;
  } catch {
    // Tampered, expired or encrypted with a different key.
    return null;
  }
}

/** Returns a copy of the session with the given deploy credentials merged in. */
export const withDeployCredentials = (
  session: GithubSession,
  patch: Partial<DeployCredentials>
): GithubSession => ({ ...session, deploy: { ...session.deploy, ...patch } });

export async function readSession(request: Request, env: ApiEnv): Promise<GithubSession | null> {
  const raw = getCookie(request, SESSION_COOKIE);
  return raw ? openSession(raw, env) : null;
}

export async function sessionCookie(
  request: Request,
  session: GithubSession,
  env: ApiEnv
): Promise<string> {
  return serializeCookie(request, SESSION_COOKIE, await sealSession(session, env));
}

export const sessionClearCookie = (request: Request): string => clearCookie(request, SESSION_COOKIE);
