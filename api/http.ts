/** Small HTTP helpers shared by every API route (Workers and Express). */

export type ApiEnv = Record<string, unknown>;

export const envString = (env: ApiEnv, key: string): string | undefined => {
  const value = env[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });

export const redirect = (location: string, headers: Record<string, string> = {}) =>
  new Response(null, { status: 302, headers: { location, ...headers } });

export const getCookie = (request: Request, name: string): string | null => {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
};

interface CookieOptions {
  maxAge?: number;
  httpOnly?: boolean;
  sameSite?: 'Lax' | 'Strict' | 'None';
}

/** Builds a Set-Cookie value; Secure is added whenever the request is https. */
export const serializeCookie = (
  request: Request,
  name: string,
  value: string,
  options: CookieOptions = {}
): string => {
  const secure = new URL(request.url).protocol === 'https:';
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${options.maxAge ?? 60 * 60 * 24 * 30}`,
    `SameSite=${options.sameSite ?? 'Lax'}`,
  ];
  if (options.httpOnly !== false) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  return parts.join('; ');
};

export const clearCookie = (request: Request, name: string): string =>
  serializeCookie(request, name, '', { maxAge: 0 });

export const bytesToBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

export const base64UrlToBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

export const randomId = (bytes: number): string =>
  bytesToBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
