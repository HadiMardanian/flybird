import { handleApiRequest, isApiPath } from '../api/handlers.ts';

/**
 * Cloudflare Worker entrypoint.
 *
 * All API logic lives in api/handlers.ts, shared with server.ts, so the two
 * entrypoints cannot drift. Anything that is not an API path is served from the
 * built SPA in dist via the ASSETS binding.
 */

interface Env {
  ASSETS: { fetch: (request: Request) => Promise<Response> };
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  APP_ORIGIN?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (isApiPath(new URL(request.url).pathname)) {
      return handleApiRequest(request, env as unknown as Record<string, unknown>);
    }
    return env.ASSETS.fetch(request);
  },
};
