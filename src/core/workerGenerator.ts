import type { PipelineDocument } from './schema.ts';

export interface GeneratedWorkerBundle {
  workerJs: string;
  wranglerToml: string;
  pipelineJson: string;
  buildHash: string;
  runtimeVersion: string;
}

export function computeSimpleHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Generates a self-contained, production-ready ESM Cloudflare Worker runtime
 * implementing the Interpreter architecture (Section 4.3 & 6.3):
 * - Constant-time X-Telegram-Bot-Api-Secret-Token verification
 * - /__health endpoint for smoke tests & drift detection
 * - Module-scoped parsed Pipeline cache loaded from KV (PIPELINE_KEY)
 * - Zero-eval safe expression evaluator & template resolver
 * - Telegram 4096-char auto-chunker & 429 retry_after backoff
 * - SSRF private-IP/metadata guard on http.request nodes
 */
export function generateWorkerBundle(
  pipeline: PipelineDocument,
  options: { scriptName?: string; botUsername?: string; embedFallback?: boolean } = {}
): GeneratedWorkerBundle {
  const runtimeVersion = '1.0.0';
  const pipelineJson = JSON.stringify(pipeline, null, 2);
  const buildHash = computeSimpleHash(`${runtimeVersion}:${pipelineJson}`);
  const scriptName = options.scriptName || `tgb-${buildHash.slice(0, 6)}`;
  const botUsername = options.botUsername || 'your_bot';
  const embeddedFallback = options.embedFallback
    ? JSON.stringify(pipeline)
    : 'null';

  const workerJs = `// TeleFlow Serverless Telegram Bot Runtime Worker (ESM)
// Runtime Version: ${runtimeVersion} | Build Hash: ${buildHash}
// Architecture: Interpreter Engine (Data, not Code) — Zero eval()

const RUNTIME_VERSION = "${runtimeVersion}";
const BUILD_HASH = "${buildHash}";
const FALLBACK_PIPELINE = ${embeddedFallback};

// Module-scoped isolate cache to stay well under Cloudflare's 10ms Free CPU budget
let cachedPipelineKey = null;
let cachedPipeline = null;
const processedUpdates = new Map();

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

function isUrlSafe(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase().replace(/^\\[|\\]$/g, "");
    if (h === "localhost" || h === "::1" || h === "0.0.0.0" || h.endsWith(".local") || h.endsWith(".internal")) return false;
    const m = /^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$/.exec(h);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      if (a === 127 || a === 10 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function lookupPath(ctx, path) {
  const parts = String(path).split(".");
  if (!["user", "event", "var", "secrets"].includes(parts[0])) return undefined;
  let cur = ctx[parts[0]];
  for (let i = 1; i < parts.length; i++) {
    const k = parts[i];
    if (k === "__proto__" || k === "constructor" || k === "prototype") return undefined;
    if (cur && typeof cur === "object" && k in cur) cur = cur[k];
    else return undefined;
  }
  return cur;
}

function resolveTemplate(tpl, ctx) {
  return String(tpl || "").replace(/\\{\\{\\s*([^}]+?)\\s*\\}\\}/g, (_, p) => {
    const v = lookupPath(ctx, p.trim());
    if (v === undefined || v === null) return "";
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  });
}

function evalSimpleCondition(expr, ctx) {
  const trimmed = String(expr || "").trim();
  const mEq = /^([a-zA-Z0-9_.]+)\\s*(==|!=|contains|startsWith)\\s*['"]([^'"]*)['"]$/.exec(trimmed);
  if (!mEq) return false;
  const left = String(lookupPath(ctx, mEq[1]) ?? "");
  const op = mEq[2];
  const right = mEq[3];
  if (op === "==") return left === right;
  if (op === "!=") return left !== right;
  if (op === "contains") return left.includes(right);
  if (op === "startsWith") return left.startsWith(right);
  return false;
}

function splitTelegramText(text, maxChars = 4096) {
  if (text.length <= maxChars) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > maxChars) {
    let idx = rest.lastIndexOf("\\n", maxChars);
    if (idx < maxChars * 0.5) idx = rest.lastIndexOf(" ", maxChars);
    if (idx < maxChars * 0.3) idx = maxChars;
    chunks.push(rest.slice(0, idx).trimEnd());
    rest = rest.slice(idx).trimStart();
  }
  if (rest.length) chunks.push(rest);
  return chunks;
}

async function callTelegram(botToken, method, payload) {
  const url = \`https://api.telegram.org/bot\${botToken}/\${method}\`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.status === 429) {
      const data = await res.json().catch(() => ({}));
      const retryAfter = Number(data?.parameters?.retry_after || 1);
      await new Promise((r) => setTimeout(r, Math.min(retryAfter, 5) * 1000));
      continue;
    }
    return res.json();
  }
}

async function loadPipeline(env) {
  const key = env.PIPELINE_KEY || "default";
  if (cachedPipeline && cachedPipelineKey === key) return cachedPipeline;
  if (env.PIPELINE_KV && env.PIPELINE_KEY) {
    const raw = await env.PIPELINE_KV.get(env.PIPELINE_KEY);
    if (raw) {
      cachedPipeline = JSON.parse(raw);
      cachedPipelineKey = key;
      return cachedPipeline;
    }
  }
  if (FALLBACK_PIPELINE) {
    cachedPipeline = FALLBACK_PIPELINE;
    cachedPipelineKey = key;
    return cachedPipeline;
  }
  throw new Error("Pipeline configuration not found in KV");
}

function buildInlineMarkup(kb) {
  if (!kb || kb.type !== "inline" || !Array.isArray(kb.rows) || kb.rows.length === 0) return undefined;
  return {
    inline_keyboard: kb.rows.map((row) =>
      row.map((btn) =>
        btn.action === "url"
          ? { text: btn.text, url: btn.url }
          : { text: btn.text, callback_data: \`goto:\${btn.target || ""}\`.slice(0, 64) }
      )
    ),
  };
}

async function processUpdate(update, env) {
  // Update deduplication (idempotency on Telegram webhook retries)
  if (update.update_id && processedUpdates.has(update.update_id)) return;
  if (update.update_id) {
    processedUpdates.set(update.update_id, Date.now());
    if (processedUpdates.size > 500) {
      const firstKey = processedUpdates.keys().next().value;
      processedUpdates.delete(firstKey);
    }
  }

  const pipeline = await loadPipeline(env);
  const nodeMap = new Map(pipeline.nodes.map((n) => [n.id, n]));
  const cb = update.callback_query;
  const msg = update.message;
  const chatId = cb?.message?.chat?.id ?? msg?.chat?.id;
  if (!chatId) return;

  const user = cb?.from ?? msg?.from ?? { id: chatId, first_name: "کاربر" };
  const text = msg?.text ?? "";
  const ctx = {
    user,
    event: {
      type: cb ? "callback" : text.startsWith("/") ? "command" : "message",
      text,
      chat_type: (cb?.message?.chat?.type ?? msg?.chat?.type) || "private",
      callback: cb ? { data: cb.data || "", message_id: cb.message?.message_id } : undefined,
    },
    var: {},
    secrets: env,
  };

  if (cb) {
    await callTelegram(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cb.id });
  }

  let current = null;
  if (cb) {
    current = pipeline.nodes.find((n) => n.type === "trigger.callback") || null;
    if (!current && cb.data?.startsWith("goto:")) current = nodeMap.get(cb.data.slice(5)) || null;
  } else if (text.startsWith("/")) {
    const cmd = text.trim().split(/\\s+/)[0];
    current = pipeline.nodes.find((n) => n.type === "trigger.command" && n.config?.command === cmd) || null;
  }
  if (!current && msg) {
    current = pipeline.nodes.find((n) => n.type === "trigger.message") || null;
  }
  if (!current && pipeline.settings?.fallback_node) {
    current = nodeMap.get(pipeline.settings.fallback_node) || null;
  }

  const maxSteps = pipeline.settings?.max_steps_per_update || 20;
  let steps = 0;

  while (current && steps < maxSteps) {
    steps++;
    let nextId = current.next || null;
    const cfg = current.config || {};

    if (current.type === "send.message" || current.type === "send.edit") {
      const resolved = resolveTemplate(cfg.text, ctx);
      const chunks = splitTelegramText(resolved, pipeline.settings?.max_text_chars || 4096);
      const reply_markup = buildInlineMarkup(cfg.keyboard);
      for (let i = 0; i < chunks.length; i++) {
        if (current.type === "send.edit" && i === 0 && cb?.message?.message_id) {
          await callTelegram(env.BOT_TOKEN, "editMessageText", {
            chat_id: chatId,
            message_id: cb.message.message_id,
            text: chunks[i],
            parse_mode: cfg.parse_mode || "HTML",
            reply_markup: i === chunks.length - 1 ? reply_markup : undefined,
          });
        } else {
          await callTelegram(env.BOT_TOKEN, "sendMessage", {
            chat_id: chatId,
            text: chunks[i],
            parse_mode: cfg.parse_mode || "HTML",
            reply_markup: i === chunks.length - 1 ? reply_markup : undefined,
          });
        }
      }
      if (reply_markup && nextId && nodeMap.get(nextId)?.type === "trigger.callback") break;
    } else if (current.type === "ask.input") {
      await callTelegram(env.BOT_TOKEN, "sendMessage", {
        chat_id: chatId,
        text: resolveTemplate(cfg.prompt, ctx),
      });
      break;
    } else if (current.type === "logic.switch") {
      const matched = (cfg.cases || []).find((c) => evalSimpleCondition(c.when, ctx));
      if (matched) nextId = matched.to;
    } else if (current.type === "transform.set") {
      ctx.var[cfg.key || "value"] = resolveTemplate(cfg.value, ctx);
    } else if (current.type === "http.request") {
      const url = resolveTemplate(cfg.url, ctx);
      if (isUrlSafe(url)) {
        const res = await fetch(url, {
          method: cfg.method || "GET",
          headers: cfg.headers || {},
          body: cfg.method === "POST" || cfg.method === "PUT" ? JSON.stringify(cfg.body || {}) : undefined,
        });
        ctx.var[cfg.save_as || "http_res"] = await res.json().catch(() => ({ status: res.status }));
      }
    } else if (current.type === "end") {
      break;
    }

    current = nextId ? nodeMap.get(nextId) || null : null;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Health check endpoint for deploy smoke-test & drift detection
    if (url.pathname === "/__health") {
      return Response.json({
        ok: true,
        runtime_version: RUNTIME_VERSION,
        build_hash: BUILD_HASH,
        bot_username: env.BOT_USERNAME || "${botUsername}",
        pipeline_key: env.PIPELINE_KEY || "embedded",
      });
    }

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    // Constant-time Telegram Webhook secret verification
    const headerSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    if (!env.WEBHOOK_SECRET || !timingSafeEqual(headerSecret, env.WEBHOOK_SECRET)) {
      return new Response("Unauthorized", { status: 401 });
    }

    const update = await request.json().catch(() => null);
    if (!update) return new Response("Bad Request", { status: 400 });

    // Respond quickly to Telegram and process pipeline in background via waitUntil
    ctx.waitUntil(processUpdate(update, env).catch(() => {}));
    return Response.json({ ok: true });
  },
};
`;

  const wranglerToml = `name = "${scriptName}"
main = "worker.mjs"
compatibility_date = "2026-11-01"

# Pipeline JSON is stored in KV (not env var) due to Cloudflare's 5 KB env var limit.
# [[kv_namespaces]]
# binding = "PIPELINE_KV"
# id = "<YOUR_KV_NAMESPACE_ID>"

# Conversation state is stored in Cloudflare D1 (avoids KV's 1,000 writes/day limit).
# [[d1_databases]]
# binding = "STATE_DB"
# database_name = "teleflow_state"
# database_id = "<YOUR_D1_DATABASE_ID>"

[vars]
BOT_USERNAME = "${botUsername}"
PIPELINE_KEY = "pipeline:${buildHash}"

# Set secrets safely using Wrangler CLI (never commit tokens):
# npx wrangler secret put BOT_TOKEN
# npx wrangler secret put WEBHOOK_SECRET
`;

  return {
    workerJs,
    wranglerToml,
    pipelineJson,
    buildHash,
    runtimeVersion,
  };
}
