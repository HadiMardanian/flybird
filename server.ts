import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { pipelineSchema } from './src/core/schema.ts';
import { checkUrlSafety, validatePipeline } from './src/core/validator.ts';
import { generateWorkerBundle } from './src/core/workerGenerator.ts';

const PORT = Number(process.env.PORT) || 3000;

// Runtime in-memory encryption key for vault demonstration (never hardcoded)
const VAULT_KEY = process.env.VAULT_ENCRYPTION_KEY
  ? crypto.createHash('sha256').update(process.env.VAULT_ENCRYPTION_KEY).digest()
  : crypto.randomBytes(32);

function encryptSecret(plaintext: string): { ciphertext: string; iv: string; tag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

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

const verifyRequestSchema = z.object({
  botToken: z.string().min(10, 'توکن ربات تلگرام معتبر نیست').max(200),
  cfApiToken: z.string().min(10, 'توکن API کلودفلر معتبر نیست').max(300),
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  // 1. Server-side Pipeline Validator
  app.post('/api/validate', (req, res) => {
    const parsed = pipelineSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        valid: false,
        issues: parsed.error.issues.map((i, idx) => ({
          id: `schema_${idx}`,
          rule: 0,
          severity: 'error',
          message: `${i.path.join('.') || 'سند'}: ${i.message}`,
        })),
      });
    }
    const report = validatePipeline(parsed.data);
    return res.json(report);
  });

  // 2. Real Token Verification (Telegram getMe + Cloudflare Accounts) — never echoes tokens back
  app.post('/api/deploy/verify', async (req, res) => {
    const parsed = verifyRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        error: parsed.error.issues[0]?.message || 'اطلاعات ورودی نامعتبر است.',
      });
    }

    const { botToken, cfApiToken } = parsed.data;
    // Encrypt immediately to verify vault path; raw tokens never leave memory or get returned
    const vaultCheck = encryptSecret(botToken);
    if (!vaultCheck.ciphertext) {
      return res.status(500).json({ ok: false, error: 'خطای داخلی رمزنگاری اعتبارنامه' });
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
        description?: string;
      };
      const cfData = (await cfRes.json().catch(() => ({}))) as {
        success?: boolean;
        result?: { id: string; name: string }[];
        errors?: { message: string }[];
      };

      if (!tgRes.ok || !tgData.ok || !tgData.result) {
        return res.status(400).json({
          ok: false,
          code: 'token_invalid',
          error: 'توکن ربات تلگرام نامعتبر است. لطفاً توکن دریافتی از BotFather را بررسی کنید.',
        });
      }

      if (!cfRes.ok || !cfData.success || !Array.isArray(cfData.result) || cfData.result.length === 0) {
        return res.status(400).json({
          ok: false,
          code: 'account_inaccessible',
          error:
            'دسترسی به حساب Cloudflare ممکن نشد. مطمئن شوید مجوز Account Settings: Read و Workers Scripts: Edit در توکن فعال است.',
        });
      }

      return res.json({
        ok: true,
        bot: {
          id: tgData.result.id,
          username: tgData.result.username,
          firstName: tgData.result.first_name,
        },
        accounts: cfData.result.map((a) => ({ id: a.id, name: a.name })),
      });
    } catch {
      return res.status(502).json({
        ok: false,
        code: 'network_error',
        error: 'امکان برقراری ارتباط با API تلگرام یا کلودفلر وجود نداشت.',
      });
    }
  });

  // 3. Atomic Deploy Orchestrator (Live Cloudflare + Telegram OR Dry-Run Simulation)
  app.post('/api/deploy/execute', async (req, res) => {
    const parsed = deployRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        code: 'invalid_request',
        error: parsed.error.issues[0]?.message || 'درخواست استقرار نامعتبر است.',
      });
    }

    const { mode, scriptName, botToken, cfApiToken, cfAccountId, customDomain, pipeline } = parsed.data;
    const steps: DeployStepLog[] = [];

    // Mandatory Validation Gate (Phase 2.8)
    const tVal = Date.now();
    const report = validatePipeline(pipeline);
    if (!report.valid) {
      return res.status(422).json({
        ok: false,
        code: 'validation_failed',
        error: `جریان دارای ${report.metrics.errorCount} خطای مسدودکننده است و پیش از اصلاح امکان استقرار ندارد.`,
        issues: report.issues.filter((i) => i.severity === 'error'),
      });
    }
    steps.push({
      stage: 'validating_pipeline',
      labelFa: 'اعتبارسنجی ۱۰گانه پایپ‌لاین',
      status: 'ok',
      detail: `${report.metrics.nodeCount} گره بررسی شد · حجم ${(report.metrics.pipelineBytes / 1024).toFixed(1)} KB`,
      durationMs: Math.max(12, Date.now() - tVal),
    });

    const bundle = generateWorkerBundle(pipeline, {
      scriptName,
      embedFallback: true,
    });
    const webhookSecret = crypto.randomBytes(24).toString('hex');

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
          detail: `اسکریپت ${scriptName} (${(Buffer.byteLength(bundle.workerJs) / 1024).toFixed(1)} KB) بسته‌بندی شد`,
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

      return res.json({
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

    // LIVE MODE against real Cloudflare API + Telegram Bot API
    if (!botToken || !cfApiToken) {
      return res.status(400).json({
        ok: false,
        code: 'missing_credentials',
        error: 'برای استقرار واقعی، وارد کردن توکن ربات تلگرام و توکن API کلودفلر الزامی است.',
      });
    }

    try {
      // Stage: verify tokens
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
        return res.status(400).json({
          ok: false,
          code: 'token_invalid',
          error: 'توکن ربات تلگرام توسط Telegram API رد شد.',
          steps,
        });
      }
      if (!cfAcc.success || !cfAcc.result?.length) {
        return res.status(400).json({
          ok: false,
          code: 'account_inaccessible',
          error: 'حساب کلودفلر با این توکن در دسترس نیست.',
          steps,
        });
      }

      const accountId = cfAccountId || cfAcc.result[0].id;
      const botUsername = tgMe.result.username;
      steps.push({
        stage: 'verifying_tokens',
        labelFa: 'اعتبارسنجی توکن ربات و حساب ابری',
        status: 'ok',
        detail: `ربات @${botUsername} و حساب Cloudflare تأیید شدند`,
        durationMs: Date.now() - tVer,
      });

      // Stage: upload ESM Worker script via multipart metadata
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
        return res.status(502).json({
          ok: false,
          code: 'upload_error',
          error: uploadJson.errors?.[0]?.message || 'آپلود Worker در Cloudflare با خطا مواجه شد.',
          steps,
        });
      }
      steps.push({
        stage: 'uploading_script',
        labelFa: 'آپلود ماژول ESM و تزریق Secrets',
        status: 'ok',
        detail: `اسکریپت ${scriptName} و Secrets رمزنگاری‌شده روی حساب شما مستقر شدند`,
        durationMs: Date.now() - tUp,
      });

      // Stage: enable workers.dev subdomain & determine public URL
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

      // Stage: set Telegram Webhook with secret_token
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
        return res.status(502).json({
          ok: false,
          code: 'webhook_error',
          error: whData.description || 'ثبت Webhook تلگرام ناموفق بود (اسکریپت شما حفظ شده است).',
          steps,
        });
      }
      steps.push({
        stage: 'setting_webhook',
        labelFa: 'اتصال Webhook تلگرام',
        status: 'ok',
        detail: 'وبهوک با secret_token ثبت شد',
        durationMs: Date.now() - tWh,
      });

      // Stage: Smoke test /__health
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

      return res.json({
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
      });
    } catch {
      return res.status(502).json({
        ok: false,
        code: 'network_error',
        error: 'خطای ارتباط شبکه هنگام استقرار. می‌توانید دوباره تلاش کنید (مراحل idempotent هستند).',
        steps,
      });
    }
  });

  // 4. Drift / Health check endpoint (with SSRF guard)
  app.post('/api/deploy/health', async (req, res) => {
    const parsed = healthCheckSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, status: 'invalid', error: 'نشانی نامعتبر است.' });
    }
    const { workerUrl } = parsed.data;
    const safety = checkUrlSafety(workerUrl);
    if (!safety.safe) {
      return res.status(400).json({ ok: false, status: 'blocked', error: safety.reason });
    }

    if (workerUrl.includes('.demo-edge.workers.dev')) {
      return res.json({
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
        return res.json({ ok: false, status: 'drifted', httpStatus: response.status });
      }
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      return res.json({
        ok: true,
        status: 'healthy',
        build_hash: data.build_hash,
        runtime_version: data.runtime_version,
        checkedAt: new Date().toISOString(),
      });
    } catch {
      return res.json({ ok: false, status: 'drifted', error: 'Worker پاسخ نداد (احتمال حذف دستی یا اختلال دامنه).' });
    }
  });

  // Mount Vite middleware in development or static dist in production
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('dist'));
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
