import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { API_PATHS, handleApiRequest } from './api/handlers.ts';

const PORT = Number(process.env.PORT) || 3000;

/**
 * Express entrypoint for local development and Node hosting.
 *
 * The API itself lives in api/handlers.ts and is shared with the Cloudflare
 * Worker (worker/index.ts); this file only adapts Express to Fetch requests and
 * mounts Vite in development or the built SPA in production.
 */
async function startServer() {
  const app = express();

  app.all(API_PATHS, express.text({ type: '*/*', limit: '512kb' }), async (req, res) => {
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && typeof req.body === 'string';
    const response = await handleApiRequest(
      new Request(new URL(req.originalUrl, `http://${req.get('host') || 'localhost'}`), {
        method: req.method,
        headers: {
          'content-type': req.get('content-type') || 'application/json',
          ...(req.get('cookie') ? { cookie: req.get('cookie') as string } : {}),
        },
        body: hasBody ? (req.body as string) : undefined,
      }),
      process.env
    );

    res.status(response.status);
    const cookies =
      typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const cookie of cookies) res.append('set-cookie', cookie);
    for (const header of ['content-type', 'location', 'allow']) {
      const value = response.headers.get(header);
      if (value) res.setHeader(header, value);
    }
    res.send(await response.text());
  });

  // Mount Vite middleware in development or static dist in production
  // Serve the built SPA whenever dist exists, regardless of NODE_ENV, so a Node
  // host (e.g. Paasta) that does not set NODE_ENV=production still works.
  const isProd = fs.existsSync(path.resolve('dist'));
  if (isProd) {
    app.use(express.static(path.resolve('dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist', 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TeleFlow Control Plane listening on http://localhost:${PORT}`);
  });
}

startServer();
