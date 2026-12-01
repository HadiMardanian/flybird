import { pipelineSchema } from '../src/core/schema.ts';
import { validatePipeline } from '../src/core/validator.ts';
import { generateWorkerBundle } from '../src/core/workerGenerator.ts';
import {
  DEPLOY_CONFIG_PATH,
  DEPLOY_REPORT_PATH,
  DEPLOY_WORKER_PATH,
  DEPLOY_WORKFLOW_FILE,
  DEPLOY_WORKFLOW_PATH,
  buildDeployWorkflowYaml,
  buildDeployWranglerToml,
} from './deployWorkflow.ts';
import {
  GithubError,
  REPO_PATH,
  getRepoVariable,
  github,
  githubFailure,
  hasRepoSecret,
  readRepoFile,
  requireSession,
  setRepoVariable,
  storeRepoSecret,
  unauthorized,
  writeRepoFile,
} from './github.ts';
import { ApiEnv, json } from './http.ts';

/**
 * Deployment through the repository's own GitHub Actions.
 *
 * Actions secrets are write-only: GitHub never hands CLOUDFLARE_API_TOKEN back,
 * so the studio cannot proxy the upload itself. Instead it commits the bundle
 * and a workflow into the repository and triggers it, and the workflow deploys
 * with the secret that is already there. The user therefore pastes neither the
 * Cloudflare token nor (after the first run) the bot token again.
 */

const SCRIPT_NAME = /^[a-z0-9-]{3,48}$/;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface GithubRun {
  id: number;
  status: string;
  conclusion: string | null;
  html_url: string;
  run_number: number;
  created_at: string;
}

interface GithubRunStep {
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
}

interface GithubJob {
  name: string;
  status: string;
  conclusion: string | null;
  steps?: GithubRunStep[];
}

interface DeployReport {
  scriptName: string;
  workerUrl: string;
  buildHash: string;
  pipelineKey: string;
  botUsername: string;
  deployedAt: string;
  runId?: string;
}

const workflowScopeError = () =>
  json(
    {
      ok: false,
      code: 'workflow_scope_required',
      error:
        'گیت‌هاب اجازه نوشتن فایل workflow را نداد. برای ساخت .github/workflows، توکن باید scope اضافی «workflow» داشته باشد (توکن کلاسیک: repo + workflow؛ توکن fine-grained: Contents و Workflows با دسترسی write). یک بار دوباره با گیت‌هاب وارد شو یا توکن تازه با این scopeها بده.',
      reauthUrl: '/api/auth/github/start',
    },
    403
  );

const actionsScopeError = () =>
  json(
    {
      ok: false,
      code: 'actions_scope_required',
      error:
        'اجرای workflow در گیت‌هاب مجاز نشد. توکن باید به Actions دسترسی write داشته باشد (کلاسیک: scope «repo»؛ fine-grained: Actions → Read and write).',
      reauthUrl: '/api/auth/github/start',
    },
    403
  );

async function resolveBotUsername(
  token: string,
  repo: string,
  botToken: string | undefined
): Promise<{ username: string } | { error: Response }> {
  if (botToken) {
    const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/getMe`);
    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { username?: string };
    };
    if (!response.ok || !data.ok || !data.result?.username) {
      return {
        error: json(
          {
            ok: false,
            code: 'token_invalid',
            error: 'توکن ربات تلگرام معتبر نیست. توکن BotFather را بررسی کن.',
          },
          400
        ),
      };
    }
    await storeRepoSecret(token, repo, 'TELEGRAM_BOT_TOKEN', botToken);
    await setRepoVariable(token, repo, 'TELEGRAM_BOT_USERNAME', data.result.username);
    return { username: data.result.username };
  }

  const stored = await getRepoVariable(token, repo, 'TELEGRAM_BOT_USERNAME');
  const hasBotSecret = await hasRepoSecret(token, repo, 'TELEGRAM_BOT_TOKEN');
  if (!stored || !hasBotSecret) {
    return {
      error: json(
        {
          ok: false,
          code: 'bot_token_required',
          error:
            'توکن ربات تلگرام در این مخزن ذخیره نشده است. یک بار آن را در همین فرم وارد کن تا به‌صورت secret در مخزن ذخیره شود و استقرارهای بعدی آن را از مخزن بخوانند.',
        },
        400
      ),
    };
  }
  return { username: stored };
}

async function dispatchWorkflow(
  token: string,
  repo: string,
  branch: string,
  inputs: Record<string, string>
): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await github(token, `/repos/${repo}/actions/workflows/${DEPLOY_WORKFLOW_FILE}/dispatches`, {
        method: 'POST',
        body: JSON.stringify({ ref: branch, inputs }),
      });
      return;
    } catch (error) {
      lastError = error;
      // A workflow committed a moment ago may not be registered yet.
      if (error instanceof GithubError && (error.status === 404 || error.status === 422)) {
        await sleep(1500);
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

async function findRun(token: string, repo: string, dispatchedAt: number): Promise<GithubRun | null> {
  const data = await github<{ workflow_runs?: GithubRun[] }>(
    token,
    `/repos/${repo}/actions/workflows/${DEPLOY_WORKFLOW_FILE}/runs?event=workflow_dispatch&per_page=10`
  );
  return (
    data.workflow_runs?.find(
      (run) => new Date(run.created_at).getTime() >= dispatchedAt - 10_000
    ) ?? null
  );
}

const stepDuration = (step: GithubRunStep): number => {
  if (!step.started_at || !step.completed_at) return 0;
  return Math.max(0, new Date(step.completed_at).getTime() - new Date(step.started_at).getTime());
};

const toStep = (step: GithubRunStep) => ({
  name: step.name,
  status: step.conclusion ?? (step.status === 'in_progress' ? 'running' : 'pending'),
  durationMs: stepDuration(step),
});

async function runJobs(token: string, repo: string, runId: number): Promise<GithubRunStep[]> {
  const data = await github<{ jobs?: GithubJob[] }>(
    token,
    `/repos/${repo}/actions/runs/${runId}/jobs`
  );
  return (data.jobs ?? []).flatMap((job) => job.steps ?? []);
}

const reportForRun = (report: DeployReport | null, runId: number): DeployReport | null =>
  // The report is committed by the run itself; a mismatch means it is stale.
  report && (!report.runId || report.runId === String(runId)) ? report : null;

async function readReport(token: string, repo: string): Promise<DeployReport | null> {
  const file = await readRepoFile(token, repo, DEPLOY_REPORT_PATH);
  if (!file) return null;
  try {
    return JSON.parse(file.text) as DeployReport;
  } catch {
    return null;
  }
}

/** POST /api/deploy/github — deploy through the repository's Actions workflow. */
export async function handleGithubDeploy(request: Request, env: ApiEnv) {
  const session = await requireSession(request, env);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => ({}))) as {
    repo?: string;
    branch?: string;
    scriptName?: string;
    botToken?: string;
    accountId?: string;
    pipeline?: unknown;
  };

  const repo = body.repo ?? '';
  if (!REPO_PATH.test(repo)) return json({ ok: false, error: 'مخزن انتخاب‌شده معتبر نیست.' }, 400);

  const scriptName = (body.scriptName ?? '').trim().toLowerCase();
  if (!SCRIPT_NAME.test(scriptName)) {
    return json(
      {
        ok: false,
        error: 'نام اسکریپت باید ۳ تا ۴۸ کاراکتر و فقط شامل حروف کوچک، عدد و خط تیره باشد.',
      },
      400
    );
  }

  const parsed = pipelineSchema.safeParse(body.pipeline);
  if (!parsed.success) return json({ ok: false, error: 'ورک‌فلو معتبر نیست.' }, 422);
  const report = validatePipeline(parsed.data);
  if (!report.valid) {
    return json(
      { ok: false, code: 'pipeline_invalid', error: 'ورک‌فلو خطای مسدودکننده دارد.' },
      422
    );
  }

  try {
    // A token typed in the form wins; otherwise reuse the one sealed in this user's
    // session, so the Actions path does not ask again either.
    const bot = await resolveBotUsername(
      session.token,
      repo,
      body.botToken?.trim() || session.deploy?.botToken
    );
    if ('error' in bot) return bot.error;

    let accountId =
      (body.accountId ?? '').trim() ||
      (await getRepoVariable(session.token, repo, 'CLOUDFLARE_ACCOUNT_ID'));

    try {
      await writeRepoFile(
        session.token,
        repo,
        DEPLOY_WORKFLOW_PATH,
        buildDeployWorkflowYaml(),
        'chore(teleflow): add deployment workflow'
      );
    } catch (error) {
      if (error instanceof GithubError && (error.status === 403 || error.status === 404)) {
        return workflowScopeError();
      }
      throw error;
    }

    const hasCfSecret = await hasRepoSecret(session.token, repo, 'CLOUDFLARE_API_TOKEN');
    if (!hasCfSecret) {
      // The workflow can only read the token from a repository secret, so seed that
      // secret from the session instead of sending the user back to the form.
      const storedCfToken = session.deploy?.cfApiToken;
      if (!storedCfToken) {
        return json(
          {
            ok: false,
            code: 'cloudflare_token_missing',
            error:
              'توکن Cloudflare در این مخزن و در نشست فعلی پیدا نشد. یک بار آن را در فرم استقرار وارد کن تا ذخیره شود و استقرارهای بعدی آن را خودکار بردارند.',
          },
          400
        );
      }
      await storeRepoSecret(session.token, repo, 'CLOUDFLARE_API_TOKEN', storedCfToken);
      if (!accountId && session.deploy?.accountId) {
        accountId = session.deploy.accountId;
        await setRepoVariable(session.token, repo, 'CLOUDFLARE_ACCOUNT_ID', accountId);
      }
    }

    const bundle = generateWorkerBundle(parsed.data, {
      scriptName,
      botUsername: bot.username,
      embedFallback: true,
    });
    const pipelineKey = `pipeline:${bundle.buildHash}`;

    await writeRepoFile(
      session.token,
      repo,
      DEPLOY_WORKER_PATH,
      bundle.workerJs,
      `chore(teleflow): build worker ${bundle.buildHash}`
    );
    await writeRepoFile(
      session.token,
      repo,
      DEPLOY_CONFIG_PATH,
      buildDeployWranglerToml({
        scriptName,
        botUsername: bot.username,
        pipelineKey,
        accountId: accountId || undefined,
      }),
      `chore(teleflow): configure worker ${scriptName}`
    );

    const branch =
      body.branch?.trim() ||
      (await github<{ default_branch?: string }>(session.token, `/repos/${repo}`)).default_branch ||
      'main';

    const dispatchedAt = Date.now();
    try {
      await dispatchWorkflow(session.token, repo, branch, {
        script_name: scriptName,
        bot_username: bot.username,
        build_hash: bundle.buildHash,
        pipeline_key: pipelineKey,
      });
    } catch (error) {
      if (error instanceof GithubError && error.status === 403) return actionsScopeError();
      throw error;
    }

    // Give Actions a short head start so the panel usually shows a live run.
    const deadline = Date.now() + 20_000;
    let run: GithubRun | null = null;
    while (Date.now() < deadline && !run) {
      run = await findRun(session.token, repo, dispatchedAt);
      if (!run) await sleep(2000);
    }

    if (!run) {
      return json({
        ok: true,
        status: 'queued',
        conclusion: null,
        runUrl: `https://github.com/${repo}/actions/workflows/${DEPLOY_WORKFLOW_FILE}`,
        steps: [],
        buildHash: bundle.buildHash,
        pipelineKey,
        botUsername: bot.username,
        runtimeVersion: bundle.runtimeVersion,
        pending: true,
      });
    }

    const steps = await runJobs(session.token, repo, run.id);
    const deployReport =
      run.conclusion === 'success'
        ? reportForRun(await readReport(session.token, repo), run.id)
        : null;

    return json({
      ok: true,
      status: run.status,
      conclusion: run.conclusion,
      runId: run.id,
      runUrl: run.html_url,
      runNumber: run.run_number,
      steps: steps.map(toStep),
      report: deployReport,
      buildHash: bundle.buildHash,
      pipelineKey,
      botUsername: bot.username,
      runtimeVersion: bundle.runtimeVersion,
      pending: run.status !== 'completed',
    });
  } catch (error) {
    if (error instanceof GithubError && error.status === 401) {
      return githubFailure(error, 'استقرار از طریق گیت‌هاب ناموفق بود.');
    }
    const message =
      error instanceof GithubError ? error.message : 'استقرار از طریق گیت‌هاب ناموفق بود.';
    return json({ ok: false, code: 'github_error', error: message }, 502);
  }
}

/** GET /api/deploy/github/status?repo=owner/name&runId=123 */
export async function handleGithubDeployStatus(request: Request, env: ApiEnv) {
  const session = await requireSession(request, env);
  if (!session) return unauthorized();

  const params = new URL(request.url).searchParams;
  const repo = params.get('repo') ?? '';
  const runIdRaw = params.get('runId');
  const runId = runIdRaw ? Number(runIdRaw) : Number.NaN;

  if (!REPO_PATH.test(repo)) return json({ ok: false, error: 'مخزن انتخاب‌شده معتبر نیست.' }, 400);

  try {
    let run: GithubRun;
    if (Number.isFinite(runId) && runId > 0) {
      run = await github<GithubRun>(session.token, `/repos/${repo}/actions/runs/${runId}`);
    } else {
      const found = await findRun(session.token, repo, Date.now() - 10 * 60_000);
      if (!found) {
        return json({ ok: true, status: 'queued', conclusion: null, steps: [], pending: true });
      }
      run = found;
    }

    const steps = await runJobs(session.token, repo, run.id);
    const deployReport =
      run.conclusion === 'success'
        ? reportForRun(await readReport(session.token, repo), run.id)
        : null;

    return json({
      ok: true,
      status: run.status,
      conclusion: run.conclusion,
      runId: run.id,
      runUrl: run.html_url,
      runNumber: run.run_number,
      steps: steps.map(toStep),
      report: deployReport,
      pending: run.status !== 'completed',
    });
  } catch (error) {
    return githubFailure(error, 'خواندن وضعیت استقرار از گیت‌هاب ناموفق بود.');
  }
}
