import {
  extractTemplateExpressions,
  validateConditionSyntax,
  validateTemplatePath,
} from './expressions.ts';
import {
  PLATFORM_LIMITS,
  pipelineSchema,
  type KeyboardConfig,
  type PipelineDocument,
  type PipelineNode,
  type SwitchCase,
} from './schema.ts';

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  id: string;
  rule: number;
  severity: ValidationSeverity;
  nodeId?: string;
  message: string;
  hint?: string;
}

export interface PipelineMetrics {
  nodeCount: number;
  triggerCount: number;
  httpNodeCount: number;
  maxHttpInPath: number;
  pipelineBytes: number;
  exceedsEnvVarLimit: boolean;
  estimatedCpuMs: number;
  maxCallbackBytes: number;
  maxTextLength: number;
  errorCount: number;
  warningCount: number;
}

export interface ValidationReport {
  valid: boolean;
  issues: ValidationIssue[];
  metrics: PipelineMetrics;
}

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(str: string): number {
  return utf8Encoder.encode(str).length;
}

/**
 * Checks whether an HTTP URL targets loopback, link-local metadata, or private CIDR ranges (SSRF guard)
 */
export function checkUrlSafety(rawUrl: string): { safe: boolean; reason?: string } {
  // Replace template vars inside URL with safe placeholder for parsing
  const sanitized = rawUrl.replace(/\{\{[^}]+\}\}/g, 'placeholder');
  let parsed: URL;
  try {
    parsed = new URL(sanitized);
  } catch {
    return { safe: false, reason: 'نشانی URL نامعتبر است.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { safe: false, reason: `پروتکل «${parsed.protocol}» مجاز نیست. فقط HTTP/HTTPS پشتیبانی می‌شود.` };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host === '0.0.0.0'
  ) {
    return { safe: false, reason: 'دسترسی به میزبان‌های محلی (localhost/internal) برای جلوگیری از SSRF مسدود است.' };
  }

  // IPv4 private / loopback / link-local ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return {
        safe: false,
        reason: `آدرس IP خصوصی یا متادیتای ابری (${host}) مجاز نیست (قانون امنیت SSRF).`,
      };
    }
  }

  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return { safe: false, reason: 'آدرس IPv6 خصوصی یا لینک-لوکال مجاز نیست.' };
  }

  return { safe: true };
}

function getOutgoingTargets(node: PipelineNode): { target: string; viaPause: boolean }[] {
  const targets: { target: string; viaPause: boolean }[] = [];
  const isPauseNode = node.type === 'ask.input';

  if (node.next) {
    targets.push({ target: node.next, viaPause: isPauseNode });
  }

  if (node.type === 'logic.switch' && Array.isArray(node.config.cases)) {
    for (const c of node.config.cases as SwitchCase[]) {
      if (c && typeof c.to === 'string' && c.to.trim()) {
        targets.push({ target: c.to, viaPause: false });
      }
    }
  }

  const keyboard = node.config.keyboard as KeyboardConfig | undefined;
  if (keyboard && Array.isArray(keyboard.rows)) {
    for (const row of keyboard.rows) {
      if (!Array.isArray(row)) continue;
      for (const btn of row) {
        if (btn?.action === 'goto' && btn.target) {
          // Clicking an inline button happens in a separate Telegram update (pause boundary)
          targets.push({ target: btn.target, viaPause: true });
        }
      }
    }
  }

  return targets;
}

function collectStringsFromUnknown(value: unknown, out: string[]) {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStringsFromUnknown(item, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectStringsFromUnknown(v, out);
    }
  }
}

export function validatePipeline(pipeline: PipelineDocument): ValidationReport {
  const issues: ValidationIssue[] = [];
  let issueSeq = 1;
  const push = (
    rule: number,
    severity: ValidationSeverity,
    message: string,
    nodeId?: string,
    hint?: string
  ) => {
    issues.push({ id: `val_${issueSeq++}`, rule, severity, nodeId, message, hint });
  };

  // Zod structural check
  const parsed = pipelineSchema.safeParse(pipeline);
  if (!parsed.success) {
    for (const err of parsed.error.issues) {
      push(0, 'error', `${err.path.join('.') || 'سند'}: ${err.message}`);
    }
  }

  const nodeMap = new Map<string, PipelineNode>();
  const duplicateIds = new Set<string>();
  for (const node of pipeline.nodes) {
    if (nodeMap.has(node.id)) {
      duplicateIds.add(node.id);
    }
    nodeMap.set(node.id, node);
  }
  for (const dupId of duplicateIds) {
    push(2, 'error', `شناسه گره «${dupId}» تکراری است.`, dupId);
  }

  // Rule 1: At least one root trigger.* node with valid next
  const triggers = pipeline.nodes.filter((n) => n.type.startsWith('trigger.'));
  if (triggers.length === 0) {
    push(
      1,
      'error',
      'حداقل یک گره شروع (trigger.command، trigger.message یا trigger.callback) الزامی است.',
      undefined,
      'از پالت سمت راست یک گره شروع به بوم اضافه کنید.'
    );
  } else {
    for (const trig of triggers) {
      if (!trig.next) {
        push(
          1,
          'error',
          `گره شروع «${trig.label || trig.id}» به هیچ گره بعدی متصل نیست.`,
          trig.id
        );
      }
    }
  }

  // Rule 2: Reference integrity + orphan detection
  const incomingCount = new Map<string, number>();
  for (const n of pipeline.nodes) incomingCount.set(n.id, 0);

  if (pipeline.settings.fallback_node && !nodeMap.has(pipeline.settings.fallback_node)) {
    push(
      2,
      'error',
      `گره جایگزین (fallback_node: ${pipeline.settings.fallback_node}) در جریان وجود ندارد.`
    );
  } else if (pipeline.settings.fallback_node) {
    incomingCount.set(
      pipeline.settings.fallback_node,
      (incomingCount.get(pipeline.settings.fallback_node) ?? 0) + 1
    );
  }

  for (const node of pipeline.nodes) {
    const outgoing = getOutgoingTargets(node);
    for (const edge of outgoing) {
      if (!nodeMap.has(edge.target)) {
        push(
          2,
          'error',
          `گره «${node.label || node.id}» به شناسه ناموجود «${edge.target}» اشاره دارد.`,
          node.id
        );
      } else {
        incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
      }
    }
  }

  for (const node of pipeline.nodes) {
    if (!node.type.startsWith('trigger.') && (incomingCount.get(node.id) ?? 0) === 0) {
      push(
        2,
        'warning',
        `گره «${node.label || node.id}» بدون ورودی (یتیم) است و اجرا نخواهد شد.`,
        node.id
      );
    }
  }

  // Rule 3: Unconditional infinite cycle detection (edges without pause boundary or trigger)
  const visitState = new Map<string, 'unvisited' | 'visiting' | 'done'>();
  const cycleReported = new Set<string>();
  const dfsCycle = (nodeId: string, stack: string[]) => {
    visitState.set(nodeId, 'visiting');
    const node = nodeMap.get(nodeId);
    if (node) {
      for (const edge of getOutgoingTargets(node)) {
        if (edge.viaPause) continue; // Crossing inline button or ask.input is safe
        const targetNode = nodeMap.get(edge.target);
        if (!targetNode || targetNode.type.startsWith('trigger.')) continue;

        const state = visitState.get(edge.target) ?? 'unvisited';
        if (state === 'visiting') {
          if (!cycleReported.has(edge.target)) {
            cycleReported.add(edge.target);
            push(
              3,
              'error',
              `حلقه بی‌شرط (بی‌پایان) در مسیر گره «${node.label || node.id}» به «${targetNode.label || targetNode.id}» شناسایی شد.`,
              node.id,
              'حلقه‌ها فقط پس از توقف ورودی کاربر (دکمه شیشه‌ای یا گره پرسش) مجاز هستند.'
            );
          }
        } else if (state === 'unvisited') {
          dfsCycle(edge.target, [...stack, edge.target]);
        }
      }
    }
    visitState.set(nodeId, 'done');
  };

  for (const node of pipeline.nodes) {
    if ((visitState.get(node.id) ?? 'unvisited') === 'unvisited') {
      dfsCycle(node.id, [node.id]);
    }
  }

  // Rule 4, 6, 8, 9: Per-node deep checks
  let maxCallbackBytes = 0;
  let maxTextLength = 0;
  let httpNodeCount = 0;

  for (const node of pipeline.nodes) {
    // Rule 4: Template expressions whitelist
    const strings: string[] = [];
    collectStringsFromUnknown(node.config, strings);
    for (const s of strings) {
      const exprs = extractTemplateExpressions(s);
      for (const expr of exprs) {
        const res = validateTemplatePath(expr);
        if (!res.valid) {
          push(4, 'error', `${res.reason} (در گره ${node.label || node.id})`, node.id);
        }
      }
    }

    // Rule 4b: Switch condition DSL syntax
    if (node.type === 'logic.switch' && Array.isArray(node.config.cases)) {
      for (const c of node.config.cases as SwitchCase[]) {
        if (!c.when || !c.when.trim()) {
          push(4, 'error', `عبارت شرط در گره «${node.label || node.id}» خالی است.`, node.id);
        } else {
          const check = validateConditionSyntax(c.when);
          if (!check.valid) {
            push(
              4,
              'error',
              `خطا در عبارت شرطی «${c.when}»: ${check.error}`,
              node.id
            );
          }
        }
      }
    }

    // Rule 6: SSRF URL scan on http.request
    if (node.type === 'http.request') {
      httpNodeCount++;
      const url = typeof node.config.url === 'string' ? node.config.url : '';
      if (!url) {
        push(6, 'error', `نشانی URL در گره HTTP «${node.label || node.id}» الزامی است.`, node.id);
      } else {
        const safety = checkUrlSafety(url);
        if (!safety.safe) {
          push(6, 'error', `${safety.reason}`, node.id);
        }
      }
    }

    // Rule 8: Telegram text (<= 4096) & caption (<= 1024) limits
    if (node.type === 'send.message' || node.type === 'send.edit') {
      const text = typeof node.config.text === 'string' ? node.config.text : '';
      maxTextLength = Math.max(maxTextLength, text.length);
      if (text.length > pipeline.settings.max_text_chars) {
        push(
          8,
          'error',
          `طول متن ثابت در گره «${node.label || node.id}» (${text.length} کاراکتر) از سقف مجاز تلگرام (${pipeline.settings.max_text_chars}) بیشتر است.`,
          node.id,
          'متن را کوتاه کنید یا به دو گره پیام تقسیم نمایید.'
        );
      }
      const caption = typeof node.config.caption === 'string' ? node.config.caption : '';
      if (caption.length > pipeline.settings.max_caption_chars) {
        push(
          8,
          'error',
          `طول کپشن رسانه در گره «${node.label || node.id}» (${caption.length} کاراکتر) از سقف ۱٬۰۲۴ کاراکتر بیشتر است.`,
          node.id
        );
      }
    }

    // Rule 9: Telegram callback_data <= 64 bytes UTF-8
    const keyboard = node.config.keyboard as KeyboardConfig | undefined;
    if (keyboard?.type === 'inline' && Array.isArray(keyboard.rows)) {
      for (const row of keyboard.rows) {
        if (!Array.isArray(row)) continue;
        for (const btn of row) {
          if (btn?.action === 'goto') {
            const payload = `goto:${btn.target ?? ''}`;
            const byteLen = utf8ByteLength(payload);
            maxCallbackBytes = Math.max(maxCallbackBytes, byteLen);
            if (byteLen > PLATFORM_LIMITS.telegram.maxCallbackDataBytes) {
              push(
                9,
                'error',
                `داده دکمه «${btn.text}» (${payload}) برابر ${byteLen} بایت است و از سقف ۶۴ بایت تلگرام تجاوز می‌کند.`,
                node.id,
                'شناسه گره مقصد را کوتاه‌تر (حداکثر ۸ کاراکتر) انتخاب کنید.'
              );
            }
          } else if (btn?.action === 'url' && btn.url) {
            const safe = checkUrlSafety(btn.url);
            if (!safe.safe) {
              push(6, 'error', `نشانی دکمه «${btn.text}» نامعتبر است: ${safe.reason}`, node.id);
            }
          }
        }
      }
    }

    // Delay guardrail (Workers free CPU / wall timeout)
    if (node.type === 'logic.delay') {
      const ms = Number(node.config.ms ?? 0);
      if (ms > 3000) {
        push(
          5,
          'warning',
          `تأخیر ${ms} میلی‌ثانیه در گره «${node.label || node.id}» می‌تواند باعث تایم‌اوت وبهوک تلگرام شود (سقف پیشنهادی ۳۰۰۰ms).`,
          node.id
        );
      }
    }
  }

  // Rule 5: Node count ceiling & CPU estimate
  if (pipeline.nodes.length > PLATFORM_LIMITS.telegram.maxNodeCount) {
    push(
      5,
      'error',
      `تعداد گره‌ها (${pipeline.nodes.length}) از سقف مجاز ۲۰۰ گره بیشتر است.`
    );
  }
  const estimatedCpuMs = Number((1.4 + pipeline.nodes.length * 0.14 + httpNodeCount * 0.6).toFixed(1));
  if (estimatedCpuMs > 8) {
    push(
      5,
      'warning',
      `تخمین زمان CPU حدود ${estimatedCpuMs}ms است و به سقف ۱۰ms پلن رایگان Cloudflare نزدیک می‌شود.`
    );
  }

  // Rule 7: Document byte size <= 256 KB + 5 KB Env Var note
  const serialized = JSON.stringify(pipeline);
  const pipelineBytes = utf8ByteLength(serialized);
  if (pipelineBytes > PLATFORM_LIMITS.telegram.maxPipelineBytes) {
    push(
      7,
      'error',
      `حجم سند پایپ‌لاین (${Math.round(pipelineBytes / 1024)} KB) از سقف ۲۵۶ KB بیشتر است.`
    );
  }

  // Rule 10: Subrequest budget (max 5 external HTTP calls along any single update path)
  const memoHttp = new Map<string, number>();
  const calcMaxHttp = (nodeId: string, visiting: Set<string>): number => {
    if (visiting.has(nodeId)) return 0;
    if (memoHttp.has(nodeId)) return memoHttp.get(nodeId)!;
    const node = nodeMap.get(nodeId);
    if (!node) return 0;
    visiting.add(nodeId);
    const self = node.type === 'http.request' ? 1 : 0;
    let bestChild = 0;
    for (const edge of getOutgoingTargets(node)) {
      if (edge.viaPause) continue;
      bestChild = Math.max(bestChild, calcMaxHttp(edge.target, visiting));
    }
    visiting.delete(nodeId);
    const total = self + bestChild;
    memoHttp.set(nodeId, total);
    return total;
  };

  let maxHttpInPath = 0;
  for (const trig of triggers) {
    maxHttpInPath = Math.max(maxHttpInPath, calcMaxHttp(trig.id, new Set()));
  }
  if (maxHttpInPath > PLATFORM_LIMITS.cloudflare.maxExternalHttpRecommended) {
    push(
      10,
      'warning',
      `در یک مسیر اجرا حداکثر ${maxHttpInPath} درخواست HTTP بیرونی وجود دارد (سقف پیشنهادی برای حفظ بودجه ۵۰ زیردرخواست Cloudflare برابر ۵ است).`
    );
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  return {
    valid: errorCount === 0,
    issues,
    metrics: {
      nodeCount: pipeline.nodes.length,
      triggerCount: triggers.length,
      httpNodeCount,
      maxHttpInPath,
      pipelineBytes,
      exceedsEnvVarLimit: pipelineBytes > PLATFORM_LIMITS.cloudflare.envVarMaxBytes,
      estimatedCpuMs,
      maxCallbackBytes,
      maxTextLength,
      errorCount,
      warningCount,
    },
  };
}
