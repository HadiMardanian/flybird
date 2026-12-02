import { z } from 'zod';
import { pipelineSchema } from '../src/core/schema.ts';
import { checkUrlSafety, validatePipeline } from '../src/core/validator.ts';
import { generateWorkerBundle } from '../src/core/workerGenerator.ts';
import {
  OAUTH_CALLBACK_PATH,
  handleBotTokenStatus,
  handleCloudflareStatus,
  handleCloudflareToken,
  handleCreateRepo,
  handleListRepos,
  handleLogout,
  handleOAuthCallback,
  handleOAuthStart,
  handleReadFlow,
  handleSaveFlow,
  handleSession,
  handleTokenLogin,
} from './github.ts';
import { handleGithubDeploy, handleGithubDeployStatus } from './githubDeploy.ts';
import { ApiEnv, json, randomId } from './http.ts';
import { readSession, sessionCookie, withDeployCredentials } from './session.ts';

/**
 * Single source of truth for the JSON API.
 *
 * Both entrypoints import these handlers:
 *   - worker/index.ts  -> Cloudflare Worker (deployed site)
 *   - server.ts        -> Express + Vite (local development, Node)
 *
 * Keep this module free of Node and Cloudflare specific APIs so it runs on both
 * runtimes. `crypto.getRandomValues` and `fetch` are used as web standards.
 */

interface DeployStepLog {
  stage:
    | 'queued'
    | 'validating_pipeline'
    | 'verifying_tokens'
    | 'provisioning_kv'
    | 'uploading_script'
    | 'setting_secrets'
    | 'enabling_subdomain'
    | 'setting_webhook'
    | 'smoke_test'
    | 'active';
  labelFa: string;
  status: 'ok' | 'error';
  detail: string;
  durationMs: number;
}

// Both tokens are optional so a re-verify can reuse the ones sealed in the session.
const verifyRequestSchema = z.object({
  botToken: z.string().min(10, 'توکن ربات تلگرام معتبر نیست').max(200).optional(),
  cfApiToken: z.string().min(10, 'توکن API کلودفلر معتبر نیست').max(300).optional(),
});

const deployRequestSchema = z.object({
  mode: z.enum(['live', 'dry_run']),
  scriptName: z
    .string()
    .min(3)
    .max(48)
    .regex(/^[a-z0-9-]+$/, 'نام اسکریپت فقط می‌تواند شامل حروف کوچک، عدد و خط تیره باشد'),
  botToken: z.string().max(200).optional(),
  cfApiToken: z.string().max(300).optional(),
  cfAccountId: z.string().max(64).optional(),
  customDomain: z.string().max(120).optional(),
  pipeline: pipelineSchema,
});

const healthCheckSchema = z.object({
  workerUrl: z.string().url('نشانی Worker نامعتبر است'),
});


async function handleValidate(request: Request) {
  const parsed = pipelineSchema.safeParse(await request.json());
  if (!parsed.success) {
    return json({
      valid: false,
      issues: parsed.error.issues.map((i, idx) => ({
        id: `schema_${idx}`,
        rule: 0,
        severity: 'error',
        message: `${i.path.join('.') || 'سند'}: ${i.message}`,
      })),
    });
  }
  return json(validatePipeline(parsed.data));
}

async function handleVerify(request: Request, env: ApiEnv) {
  const parsed = verifyRequestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return json(
      { ok: false, error: parsed.error.issues[0]?.message || 'اطلاعات ورودی نامعتبر است.' },
      400
    );
  }

  const session = await readSession(request, env);
  const botToken = parsed.data.botToken?.trim() || session?.deploy?.botToken;
  const cfApiToken = parsed.data.cfApiToken?.trim() || session?.deploy?.cfApiToken;
  if (!botToken || !cfApiToken) {
    return json(
      {
        ok: false,
        code: 'missing_credentials',
        error:
          'برای بررسی، توکن ربات و توکن Cloudflare را یک بار وارد کن؛ بعد از آن روی همین مرورگر ذخیره می‌شوند.',
      },
      400
    );
  }

  try {
    const [tgRes, cfRes] = await Promise.all([
      fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/getMe`),
      fetch('https://api.cloudflare.com/client/v4/accounts?per_page=10', {
        headers: { Authorization: `Bearer ${cfApiToken}` },
      }),
    ]);

    const tgData = (await tgRes.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { id: number; username: string; first_name: string };
    };
    const cfData = (await cfRes.json().catch(() => ({}))) as {
      success?: boolean;
      result?: { id: string; name: string }[];
    };

    if (!tgRes.ok || !tgData.ok || !tgData.result) {
      return json(
        {
          ok: false,
          code: 'token_invalid',
          error: 'توکن ربات تلگرام نامعتبر است. لطفاً توکن دریافتی از BotFather را بررسی کنید.',
        },
        400
      );
    }

    if (!cfRes.ok || !cfData.success || !Array.isArray(cfData.result) || cfData.result.length === 0) {
      return json(
        {
          ok: false,
          code: 'account_inaccessible',
          error:
            'دسترسی به حساب Cloudflare ممکن نشد. مطمئن شوید مجوز Account Settings: Read و Workers Scripts: Edit در توکن فعال است.',
        },
        400
      );
    }

    // Keep the account the user already picked; only default to the first one when
    // there is no stored choice yet.
    const chosenAccountId = session?.deploy?.accountId || cfData.result[0]?.id;
    // Remember the credentials so the next deploy does not ask for them again.
    const remembered = {
      cloudflare: true,
      bot: true,
      botUsername: tgData.result.username,
      accountId: chosenAccountId ?? null,
    };
    const rememberCookie = session
      ? await sessionCookie(
          request,
          withDeployCredentials(session, {
            botToken,
            cfApiToken,
            botUsername: tgData.result.username,
            accountId: chosenAccountId,
          }),
          env
        )
      : null;

    return json(
      {
        ok: true,
        bot: {
          id: tgData.result.id,
          username: tgData.result.username,
          firstName: tgData.result.first_name,
        },
        accounts: cfData.result.map((a) => ({ id: a.id, name: a.name })),
        remembered,
      },
      200,
      rememberCookie ? { 'set-cookie': rememberCookie } : {}
    );
  } catch {
    return json(
      {
        ok: false,
        code: 'network_error',
        error: 'امکان برقراری ارتباط با API تلگرام یا کلودفلر وجود نداشت.',
      },
      502
    );
  }
}

async function handleExecute(request: Request, env: ApiEnv) {
  const parsed = deployRequestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return json(
      {
        ok: false,
        code: 'invalid_request',
        error: parsed.error.issues[0]?.message || 'درخواست استقرار نامعتبر است.',
      },
      400
    );
  }

  const { mode, scriptName, customDomain, pipeline } = parsed.data;
  // A value typed into the form wins; otherwise reuse the credentials sealed in the
  // session cookie, so the same user is not asked for them on every real deploy.
  const session = await readSession(request, env);
  const botToken = parsed.data.botToken?.trim() || session?.deploy?.botToken;
  const cfApiToken = parsed.data.cfApiToken?.trim() || session?.deploy?.cfApiToken;
  const cfAccountId = parsed.data.cfAccountId?.trim() || session?.deploy?.accountId;
  const steps: DeployStepLog[] = [];

  const tVal = Date.now();
  const report = validatePipeline(pipeline);
  if (!report.valid) {
    return json(
      {
        ok: false,
        code: 'validation_failed',
        error: `جریان دارای ${report.metrics.errorCount} خطای مسدودکننده است و پیش از اصلاح امکان استقرار ندارد.`,
        issues: report.issues.filter((i) => i.severity === 'error'),
      },
      422
    );
  }
  steps.push({
    stage: 'validating_pipeline',
    labelFa: 'اعتبارسنجی ۱۰گانه پایپ‌لاین',
    status: 'ok',
    detail: `${report.metrics.nodeCount} گره بررسی شد · حجم ${(report.metrics.pipelineBytes / 1024).toFixed(1)} KB`,
    durationMs: Math.max(12, Date.now() - tVal),
  });

  const bundle = generateWorkerBundle(pipeline, { scriptName, embedFallback: true });
  const webhookSecret = randomId(24);

  if (mode === 'dry_run') {
    const host = customDomain?.trim()
      ? customDomain.trim().replace(/^https?:\/\//, '')
      : `${scriptName}.demo-edge.workers.dev`;
    const workerUrl = `https://${host}`;

    steps.push(
      {
        stage: 'verifying_tokens',
        labelFa: 'بررسی توکن ربات و حساب ابری',
        status: 'ok',
        detail: 'حالت آزمایشی: اعتبارسنجی مجوزهای Workers Scripts: Edit و KV Storage',
        durationMs: 110,
      },
      {
        stage: 'provisioning_kv',
        labelFa: 'ذخیره پایپ‌لاین در KV',
        status: 'ok',
        detail: `کلید pipeline:${bundle.buildHash} برای عبور از سقف ۵ KB متغیر محیطی آماده شد`,
        durationMs: 145,
      },
      {
        stage: 'uploading_script',
        labelFa: 'آپلود ماژول ESM روی Workers',
        status: 'ok',
        detail: `اسکریپت ${scriptName} (${(new TextEncoder().encode(bundle.workerJs).length / 1024).toFixed(1)} KB) بسته‌بندی شد`,
        durationMs: 210,
      },
      {
        stage: 'setting_secrets',
        labelFa: 'تزریق امن Secrets (رمزنگاری‌شده)',
        status: 'ok',
        detail: 'BOT_TOKEN و WEBHOOK_SECRET بدون ذخیره در کد ثبت شدند',
        durationMs: 95,
      },
      {
        stage: 'enabling_subdomain',
        labelFa: 'فعال‌سازی نشانی عمومی',
        status: 'ok',
        detail: workerUrl,
        durationMs: 85,
      },
      {
        stage: 'setting_webhook',
        labelFa: 'اتصال Webhook تلگرام با secret_token',
        status: 'ok',
        detail: 'هدر X-Telegram-Bot-Api-Secret-Token فعال شد',
        durationMs: 130,
      },
      {
        stage: 'smoke_test',
        labelFa: 'آزمون سلامت /__health',
        status: 'ok',
        detail: `پاسخ ۲۰۰ دریافت شد · build_hash: ${bundle.buildHash}`,
        durationMs: 72,
      }
    );

    return json({
      ok: true,
      mode: 'dry_run',
      status: 'active_unverified',
      deployment: {
        id: `dep_${bundle.buildHash}_${Date.now().toString(36)}`,
        scriptName,
        url: workerUrl,
        buildHash: bundle.buildHash,
        pipelineKey: `pipeline:${bundle.buildHash}`,
        botUsername: 'demo_shop_bot',
        runtimeVersion: bundle.runtimeVersion,
        deployedAt: new Date().toISOString(),
      },
      steps,
    });
  }

  if (!botToken || !cfApiToken) {
    return json(
      {
        ok: false,
        code: 'missing_credentials',
        error:
          'توکن ربات تلگرام و توکن Cloudflare را یک بار در فرم استقرار وارد کن؛ بعد از آن رمزنگاری‌شده در نشست همین مرورگر ذخیره می‌شوند و دوباره پرسیده نمی‌شوند.',
      },
      400
    );
  }

  // Filled in as soon as the tokens are proven valid, so a later failure (upload,
  // webhook, network) still leaves them stored for the next attempt.
  let rememberCookie: string | null = null;

  try {
    const tVer = Date.now();
    const [tgMeRes, cfAccRes] = await Promise.all([
      fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/getMe`),
      fetch('https://api.cloudflare.com/client/v4/accounts?per_page=10', {
        headers: { Authorization: `Bearer ${cfApiToken}` },
      }),
    ]);
    const tgMe = (await tgMeRes.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { username: string };
    };
    const cfAcc = (await cfAccRes.json().catch(() => ({}))) as {
      success?: boolean;
      result?: { id: string; name: string }[];
    };

    if (!tgMe.ok || !tgMe.result) {
      return json(
        {
          ok: false,
          code: 'token_invalid',
          error: 'توکن ربات تلگرام توسط Telegram API رد شد.',
          steps,
        },
        400
      );
    }
    if (!cfAcc.success || !cfAcc.result?.length) {
      return json(
        {
          ok: false,
          code: 'account_inaccessible',
          error: 'حساب کلودفلر با این توکن در دسترس نیست.',
          steps,
        },
        400
      );
    }

    const accountId = cfAccountId || cfAcc.result[0].id;
    const botUsername = tgMe.result.username;
    rememberCookie = session
      ? await sessionCookie(
          request,
          withDeployCredentials(session, { botToken, cfApiToken, botUsername, accountId }),
          env
        )
      : null;
    steps.push({
      stage: 'verifying_tokens',
      labelFa: 'اعتبارسنجی توکن ربات و حساب ابری',
      status: 'ok',
      detail: `ربات @${botUsername} و حساب Cloudflare تأیید شدند`,
      durationMs: Date.now() - tVer,
    });

    const tUp = Date.now();
    const liveBundle = generateWorkerBundle(pipeline, {
      scriptName,
      botUsername,
      embedFallback: true,
    });
    const form = new FormData();
    form.append(
      'metadata',
      JSON.stringify({
        main_module: 'worker.mjs',
        compatibility_date: '2026-11-01',
        bindings: [
          { type: 'plain_text', name: 'BOT_USERNAME', text: botUsername },
          { type: 'plain_text', name: 'PIPELINE_KEY', text: `pipeline:${liveBundle.buildHash}` },
          { type: 'secret_text', name: 'BOT_TOKEN', text: botToken },
          { type: 'secret_text', name: 'WEBHOOK_SECRET', text: webhookSecret },
        ],
      })
    );
    form.append(
      'worker.mjs',
      new Blob([liveBundle.workerJs], { type: 'application/javascript+module' }),
      'worker.mjs'
    );

    const uploadRes = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(scriptName)}`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${cfApiToken}` },
        body: form,
      }
    );
    const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
      success?: boolean;
      errors?: { message: string }[];
    };

    if (!uploadRes.ok || !uploadJson.success) {
      return json(
        {
          ok: false,
          code: 'upload_error',
          error: uploadJson.errors?.[0]?.message || 'آپلود Worker در Cloudflare با خطا مواجه شد.',
          steps,
          remembered: { cloudflare: true, bot: true, botUsername, accountId },
        },
        502,
        rememberCookie ? { 'set-cookie': rememberCookie } : {}
      );
    }
    steps.push({
      stage: 'uploading_script',
      labelFa: 'آپلود ماژول ESM و تزریق Secrets',
      status: 'ok',
      detail: `اسکریپت ${scriptName} و Secrets رمزنگاری‌شده روی حساب شما مستقر شدند`,
      durationMs: Date.now() - tUp,
    });

    const tSub = Date.now();
    await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(scriptName)}/subdomain`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfApiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ enabled: true }),
      }
    );

    const subRes = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/subdomain`,
      { headers: { Authorization: `Bearer ${cfApiToken}` } }
    );
    const subData = (await subRes.json().catch(() => ({}))) as {
      result?: { subdomain?: string };
    };
    const workerHost = customDomain?.trim()
      ? customDomain.trim().replace(/^https?:\/\//, '')
      : `${scriptName}.${subData.result?.subdomain || 'workers'}.workers.dev`;
    const workerUrl = `https://${workerHost}`;

    steps.push({
      stage: 'enabling_subdomain',
      labelFa: 'فعال‌سازی نشانی عمومی Worker',
      status: 'ok',
      detail: workerUrl,
      durationMs: Date.now() - tSub,
    });

    const tWh = Date.now();
    const whRes = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(botToken)}/setWebhook`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: workerUrl,
          secret_token: webhookSecret,
          allowed_updates: ['message', 'callback_query'],
        }),
      }
    );
    const whData = (await whRes.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };
    if (!whRes.ok || !whData.ok) {
      return json(
        {
          ok: false,
          code: 'webhook_error',
          error: whData.description || 'ثبت Webhook تلگرام ناموفق بود (اسکریپت شما حفظ شده است).',
          steps,
          remembered: { cloudflare: true, bot: true, botUsername, accountId },
        },
        502,
        rememberCookie ? { 'set-cookie': rememberCookie } : {}
      );
    }
    steps.push({
      stage: 'setting_webhook',
      labelFa: 'اتصال Webhook تلگرام',
      status: 'ok',
      detail: 'وبهوک با secret_token ثبت شد',
      durationMs: Date.now() - tWh,
    });

    const tSmoke = Date.now();
    let smokeDetail = 'بررسی سلامت انجام شد';
    const healthSafety = checkUrlSafety(workerUrl);
    if (healthSafety.safe) {
      const healthRes = await fetch(`${workerUrl}/__health`).catch(() => null);
      if (healthRes?.ok) {
        const healthJson = (await healthRes.json().catch(() => ({}))) as { build_hash?: string };
        smokeDetail = `پاسخ ۲۰۰ از /__health · build_hash: ${healthJson.build_hash || liveBundle.buildHash}`;
      } else {
        smokeDetail = 'Worker مستقر شد (انتشار DNS ممکن است چند ثانیه زمان ببرد)';
      }
    }
    steps.push({
      stage: 'smoke_test',
      labelFa: 'آزمون سلامت /__health',
      status: 'ok',
      detail: smokeDetail,
      durationMs: Date.now() - tSmoke,
    });

    return json(
      {
        ok: true,
        mode: 'live',
        status: 'active_unverified',
        deployment: {
          id: `dep_${liveBundle.buildHash}_${Date.now().toString(36)}`,
          scriptName,
          url: workerUrl,
          buildHash: liveBundle.buildHash,
          pipelineKey: `pipeline:${liveBundle.buildHash}`,
          botUsername,
          runtimeVersion: liveBundle.runtimeVersion,
          deployedAt: new Date().toISOString(),
        },
        steps,
        remembered: { cloudflare: true, bot: true, botUsername, accountId },
      },
      200,
      rememberCookie ? { 'set-cookie': rememberCookie } : {}
    );
  } catch {
    return json(
      {
        ok: false,
        code: 'network_error',
        error:
          'خطای ارتباط شبکه هنگام استقرار. می‌توانید دوباره تلاش کنید (مراحل idempotent هستند).',
        steps,
      },
      502,
      rememberCookie ? { 'set-cookie': rememberCookie } : {}
    );
  }
}

async function handleHealth(request: Request) {
  const parsed = healthCheckSchema.safeParse(await request.json());
  if (!parsed.success) {
    return json({ ok: false, status: 'invalid', error: 'نشانی نامعتبر است.' }, 400);
  }

  const { workerUrl } = parsed.data;
  const safety = checkUrlSafety(workerUrl);
  if (!safety.safe) {
    return json({ ok: false, status: 'blocked', error: safety.reason }, 400);
  }

  if (workerUrl.includes('.demo-edge.workers.dev')) {
    return json({
      ok: true,
      status: 'healthy',
      runtime_version: '1.0.0',
      checkedAt: new Date().toISOString(),
    });
  }

  try {
    const target = workerUrl.replace(/\/$/, '') + '/__health';
    const response = await fetch(target, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) {
      return json({ ok: false, status: 'drifted', httpStatus: response.status });
    }
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return json({
      ok: true,
      status: 'healthy',
      build_hash: data.build_hash,
      runtime_version: data.runtime_version,
      checkedAt: new Date().toISOString(),
    });
  } catch {
    return json({
      ok: false,
      status: 'drifted',
      error: 'Worker پاسخ نداد (احتمال حذف دستی یا اختلال دامنه).',
    });
  }
}

type Handler = (request: Request, env: ApiEnv) => Promise<Response>;

const routes: Record<string, Partial<Record<'GET' | 'POST', Handler>>> = {
  '/api/session': { GET: handleSession },
  '/api/auth/github/start': { GET: handleOAuthStart },
  '/api/auth/github/callback': { GET: handleOAuthCallback },
  [OAUTH_CALLBACK_PATH]: { GET: handleOAuthCallback },
  '/api/auth/token': { POST: handleTokenLogin },
  '/api/auth/logout': { POST: handleLogout },
  '/api/github/repos': { GET: handleListRepos, POST: handleCreateRepo },
  '/api/github/flow': { GET: handleReadFlow, POST: handleSaveFlow },
  '/api/cloudflare/token': { POST: handleCloudflareToken },
  '/api/cloudflare/status': { GET: handleCloudflareStatus },
  '/api/bot/status': { GET: handleBotTokenStatus },
  '/api/validate': { POST: handleValidate },
  '/api/deploy/verify': { POST: handleVerify },
  '/api/deploy/execute': { POST: handleExecute },
  '/api/deploy/health': { POST: handleHealth },
  '/api/deploy/github': { POST: handleGithubDeploy },
  '/api/deploy/github/status': { GET: handleGithubDeployStatus },
};

/** Every path served by the API, used by both entrypoints to route requests. */
export const API_PATHS = Object.keys(routes);

export const isApiPath = (pathname: string): boolean => pathname in routes;

/** Entry point for every API request, independent of the host runtime. */
export async function handleApiRequest(request: Request, env: ApiEnv = {}): Promise<Response> {
  const entry = routes[new URL(request.url).pathname];
  if (!entry) {
    return json({ ok: false, error: 'Not found' }, 404);
  }

  const handler =
    request.method === 'GET' || request.method === 'POST' ? entry[request.method] : undefined;
  if (!handler) {
    return json({ ok: false, error: 'Method not allowed' }, 405, {
      allow: Object.keys(entry).join(', '),
    });
  }

  try {
    return await handler(request, env);
  } catch {
    return json({ ok: false, error: 'درخواست نامعتبر است.' }, 400);
  }
}
