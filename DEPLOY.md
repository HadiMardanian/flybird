# Deploying to Paasta (paasta.cloud)

## Why a Dockerfile is required here

This project contains both a Vite config (`vite.config.ts`) and an Express API
(`server.ts`). Paasta's auto-detection sees the Vite config first and would
serve only the static build, so every `/api/*` request returns 404.

A root-level `Dockerfile` takes priority over framework auto-detection in
Paasta (per the Paasta CLI docs: "Framework, Dockerfile, or compose.yaml is
auto-detected"). The provided `Dockerfile` builds the SPA and compiles
`server.ts` to `server.js`, then runs `npm start` (`node server.js`) on
`$PORT`, so the API and the SPA are served by the same Node process.

## Steps

1. Push this repository (including the root `Dockerfile`) to GitHub/GitLab.
2. In the Paasta dashboard, create the project from the Git repository.
   - If a project already exists and was detected as "Vite", delete it and
     recreate it, or change the runtime/framework to "Docker" in the project
     settings, so the new `Dockerfile` is used instead of the cached Vite preset.
3. Set environment variables in the Paasta dashboard (do not commit them):
   - `SESSION_SECRET` (recommended)
   - `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` (only for GitHub OAuth
     login; personal-access-token login works without them)
   - Do **not** set `PORT` manually; Paasta injects it.
4. Trigger a deploy and check the build logs for `npm run build` success.
5. Verify:
   - `GET https://<your-app>.paasta.app/` returns the SPA (HTTP 200).
   - `POST https://<your-app>.paasta.app/api/auth/token` returns JSON
     (HTTP 400 for an invalid token, not 404).

## Local reproduction

```bash
npm ci
npm run build          # builds dist/ and server.js
PORT=3000 npm start    # serves SPA + API on http://localhost:3000
```
