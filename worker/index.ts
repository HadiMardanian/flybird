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
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (isApiPath(new URL(request.url).pathname)) {
      return handleApiRequest(request);
    }
    return env.ASSETS.fetch(request);
  },
};
