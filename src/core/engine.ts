import {
  EvalContext,
  evaluateCondition,
  resolveTemplateObject,
  resolveTemplateString,
} from './expressions';
import { KeyboardConfig, PipelineDocument, PipelineNode, SwitchCase } from './schema';
import { checkUrlSafety } from './validator';

export interface SimulatedTelegramMessage {
  id: number;
  sender: 'user' | 'bot';
  text: string;
  timestamp: string;
  edited?: boolean;
  keyboard?: KeyboardConfig;
  chunksCount?: number;
  nodeId?: string;
}

export interface TraceStep {
  step: number;
  nodeId: string;
  nodeLabel: string;
  nodeType: PipelineNode['type'];
  status: 'ok' | 'paused' | 'error' | 'rate_limited';
  durationMs: number;
  detail: string;
  subrequests: number;
  varsSnapshot: Record<string, unknown>;
}

export interface SimulationSessionState {
  waitingForInput: {
    nodeId: string;
    saveAs: string;
    nextNodeId: string | null;
  } | null;
  vars: Record<string, unknown>;
  d1State: Record<string, string>;
  rateStats: {
    chatMessagesLastSec: number;
    groupMessagesLastMin: number;
    globalMessagesLastSec: number;
    throttledCount: number;
  };
  lastBotMessageId: number;
}

export interface SimulationInput {
  type: 'message' | 'command' | 'callback';
  text: string;
  callbackData?: string;
  chatType?: 'private' | 'group' | 'supergroup';
  user?: {
    id: number;
    first_name: string;
    username?: string;
  };
  secrets?: Record<string, string>;
}

export interface SimulationOutput {
  botMessages: {
    text: string;
    editLast?: boolean;
    keyboard?: KeyboardConfig;
    nodeId: string;
    chunksCount: number;
  }[];
  trace: TraceStep[];
  nextSession: SimulationSessionState;
  totalSubrequests: number;
  totalDurationMs: number;
}

/**
 * Splits long dynamic Telegram messages (> 4096 chars) preserving line/word boundaries
 */
export function splitTelegramText(text: string, maxChars = 4096): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxChars) {
    let splitAt = remaining.lastIndexOf('\n', maxChars);
    if (splitAt < maxChars * 0.5) {
      splitAt = remaining.lastIndexOf(' ', maxChars);
    }
    if (splitAt < maxChars * 0.3) {
      splitAt = maxChars;
    }
    chunks.push(remaining.slice(0, splitAt).trimEnd());
    remaining = remaining.slice(splitAt).trimStart();
  }
  if (remaining.length > 0) {
    chunks.push(remaining);
  }
  return chunks;
}

export function createInitialSession(): SimulationSessionState {
  return {
    waitingForInput: null,
    vars: {},
    d1State: {},
    rateStats: {
      chatMessagesLastSec: 0,
      groupMessagesLastMin: 0,
      globalMessagesLastSec: 0,
      throttledCount: 0,
    },
    lastBotMessageId: 100,
  };
}

function findEntryNode(
  pipeline: PipelineDocument,
  input: SimulationInput,
  session: SimulationSessionState
): { startNode: PipelineNode | null; reason: string } {
  const nodeMap = new Map(pipeline.nodes.map((n) => [n.id, n]));

  // 1. Direct goto:<node_id> callback routing from inline buttons
  if (input.type === 'callback' && input.callbackData) {
    // First check explicit trigger.callback nodes
    const cbTrigger = pipeline.nodes.find((n) => {
      if (n.type !== 'trigger.callback') return false;
      const prefix = String(n.config.data_prefix ?? '');
      return !prefix || input.callbackData!.startsWith(prefix);
    });
    if (cbTrigger) {
      return { startNode: cbTrigger, reason: `تطابق با گره شروع دکمه (${cbTrigger.id})` };
    }
    if (input.callbackData.startsWith('goto:')) {
      const targetId = input.callbackData.slice(5);
      const target = nodeMap.get(targetId);
      if (target) {
        return { startNode: target, reason: `هدایت مستقیم دکمه شیشه‌ای به ${targetId}` };
      }
    }
  }

  // 2. Command trigger (/start, /help, ...)
  if (input.type === 'command' || input.text.trim().startsWith('/')) {
    const cmd = input.text.trim().split(/\s+/)[0];
    const cmdNode = pipeline.nodes.find(
      (n) => n.type === 'trigger.command' && String(n.config.command ?? '/start').trim() === cmd
    );
    if (cmdNode) {
      return { startNode: cmdNode, reason: `تطابق با دستور ${cmd}` };
    }
  }

  // 3. Pending ask.input continuation
  if (session.waitingForInput && input.type === 'message') {
    const nextNode = session.waitingForInput.nextNodeId
      ? nodeMap.get(session.waitingForInput.nextNodeId) ?? null
      : null;
    if (nextNode) {
      return {
        startNode: nextNode,
        reason: `ادامه مکالمه پس از ذخیره ورودی در var.${session.waitingForInput.saveAs}`,
      };
    }
  }

  // 4. Message trigger
  if (input.type === 'message' || input.type === 'command') {
    const msgTriggers = pipeline.nodes.filter((n) => n.type === 'trigger.message');
    for (const trig of msgTriggers) {
      const match = String(trig.config.match ?? 'any');
      const pattern = String(trig.config.pattern ?? '');
      if (match === 'any') {
        return { startNode: trig, reason: `تطابق با گره دریافت پیام (${trig.id})` };
      }
      if (match === 'contains' && pattern && input.text.includes(pattern)) {
        return { startNode: trig, reason: `تطابق کلیدواژه «${pattern}»` };
      }
      if (match === 'exact' && input.text.trim() === pattern.trim()) {
        return { startNode: trig, reason: `تطابق دقیق متن «${pattern}»` };
      }
    }
  }

  // 5. Fallback node
  if (pipeline.settings.fallback_node && nodeMap.has(pipeline.settings.fallback_node)) {
    return {
      startNode: nodeMap.get(pipeline.settings.fallback_node)!,
      reason: 'عدم تطابق شروع‌کننده؛ اجرای گره جایگزین (fallback)',
    };
  }

  return { startNode: null, reason: 'هیچ گره شروع یا جایگزینی برای این آپدیت یافت نشد.' };
}

export function simulatePipelineUpdate(
  pipeline: PipelineDocument,
  input: SimulationInput,
  prevSession: SimulationSessionState
): SimulationOutput {
  const nodeMap = new Map(pipeline.nodes.map((n) => [n.id, n]));
  const nextSession: SimulationSessionState = {
    waitingForInput: prevSession.waitingForInput,
    vars: { ...prevSession.vars },
    d1State: { ...prevSession.d1State },
    rateStats: { ...prevSession.rateStats },
    lastBotMessageId: prevSession.lastBotMessageId,
  };

  const trace: TraceStep[] = [];
  const botMessages: SimulationOutput['botMessages'] = [];
  let totalSubrequests = 1; // 1 KV read for cached/loaded pipeline
  let totalDurationMs = 0.8;

  // If resuming from ask.input on normal message
  if (nextSession.waitingForInput && input.type === 'message' && !input.text.trim().startsWith('/')) {
    nextSession.vars[nextSession.waitingForInput.saveAs] = input.text;
    nextSession.d1State[nextSession.waitingForInput.saveAs] = input.text;
    totalSubrequests += 1; // D1 state write
  }

  const ctx: EvalContext = {
    user: input.user ?? {
      id: 94821044,
      first_name: 'سارا',
      username: 'sara_dev',
      language_code: 'fa',
    },
    event: {
      type: input.type,
      text: input.text,
      command: input.text.trim().startsWith('/') ? input.text.trim().split(/\s+/)[0] : undefined,
      chat_type: input.chatType ?? 'private',
      callback: input.callbackData
        ? { data: input.callbackData, message_id: nextSession.lastBotMessageId }
        : undefined,
    },
    var: nextSession.vars,
    secrets: input.secrets ?? {
      SUPPORT_API_KEY: 'sk_live_redacted_demo',
      API_KEY: 'tk_demo_secret',
    },
  };

  const { startNode, reason } = findEntryNode(pipeline, input, prevSession);

  // Clear waitingForInput once consumed or overridden by command/callback
  if (startNode) {
    nextSession.waitingForInput = null;
  }

  if (!startNode) {
    trace.push({
      step: 1,
      nodeId: 'router',
      nodeLabel: 'مسیریاب ورودی',
      nodeType: 'end',
      status: 'error',
      durationMs: 0.4,
      detail: reason,
      subrequests: 0,
      varsSnapshot: { ...nextSession.vars },
    });
    return { botMessages, trace, nextSession, totalSubrequests, totalDurationMs };
  }

  let current: PipelineNode | null = startNode;
  let stepNum = 0;
  const maxSteps = pipeline.settings.max_steps_per_update || 20;

  while (current && stepNum < maxSteps) {
    stepNum++;
    const node: PipelineNode = current;
    const nodeLabel = node.label || node.id;
    let nextId: string | null = node.next ?? null;

    if (node.type.startsWith('trigger.')) {
      const dur = 0.3;
      totalDurationMs += dur;
      trace.push({
        step: stepNum,
        nodeId: node.id,
        nodeLabel,
        nodeType: node.type,
        status: 'ok',
        durationMs: dur,
        detail: stepNum === 1 ? reason : `عبور از شروع‌کننده ${node.type}`,
        subrequests: 0,
        varsSnapshot: { ...nextSession.vars },
      });

      // If trigger.callback is encountered in the middle of a message flow, pause for user click
      if (node.type === 'trigger.callback' && stepNum > 1 && input.type !== 'callback') {
        trace[trace.length - 1].status = 'paused';
        trace[trace.length - 1].detail = 'منتظر کلیک کاربر روی دکمه شیشه‌ای';
        break;
      }
    } else if (node.type === 'send.message' || node.type === 'send.edit') {
      const rawText = String(node.config.text ?? '');
      const resolvedText = resolveTemplateString(rawText, ctx, { redactSecrets: true });
      const chunks = splitTelegramText(resolvedText, pipeline.settings.max_text_chars);
      const keyboard = node.config.keyboard as KeyboardConfig | undefined;

      // Update 3-tier rate limiter counters
      nextSession.rateStats.chatMessagesLastSec += chunks.length;
      nextSession.rateStats.globalMessagesLastSec += chunks.length;
      if (ctx.event.chat_type !== 'private') {
        nextSession.rateStats.groupMessagesLastMin += chunks.length;
      }

      const throttled =
        nextSession.rateStats.chatMessagesLastSec > pipeline.settings.rate_limit.per_chat_per_second;
      if (throttled) {
        nextSession.rateStats.throttledCount += 1;
      }

      chunks.forEach((chunk, idx) => {
        nextSession.lastBotMessageId += 1;
        botMessages.push({
          text: chunk,
          editLast: node.type === 'send.edit' && idx === 0,
          keyboard: idx === chunks.length - 1 ? keyboard : undefined,
          nodeId: node.id,
          chunksCount: chunks.length,
        });
      });

      const dur = 0.6;
      totalDurationMs += dur;
      totalSubrequests += chunks.length;
      trace.push({
        step: stepNum,
        nodeId: node.id,
        nodeLabel,
        nodeType: node.type,
        status: throttled ? 'rate_limited' : 'ok',
        durationMs: dur,
        detail:
          node.type === 'send.edit'
            ? `ویرایش پیام در چت (${resolvedText.length} کاراکتر)`
            : chunks.length > 1
              ? `تقسیم خودکار متن به ${chunks.length} پیام مجزا برای رعایت سقف ۴٬۰۹۶ کاراکتر`
              : throttled
                ? `ارسال پیام با صف‌بندی کنترل نرخ (۱ پیام/ثانیه در چت)`
                : `ارسال پیام (${resolvedText.length} کاراکتر)`,
        subrequests: chunks.length,
        varsSnapshot: { ...nextSession.vars },
      });

      // If this message has inline goto buttons and next is a callback trigger or null, stop and wait
      const hasInlineGoto =
        keyboard?.type === 'inline' &&
        keyboard.rows.some((r) => r.some((b) => b.action === 'goto'));
      if (hasInlineGoto) {
        const nextNodeObj = nextId ? nodeMap.get(nextId) : null;
        if (!nextNodeObj || nextNodeObj.type === 'trigger.callback') {
          break;
        }
      }
    } else if (node.type === 'ask.input') {
      const prompt = resolveTemplateString(
        String(node.config.prompt ?? 'لطفاً پاسخ خود را ارسال کنید:'),
        ctx,
        { redactSecrets: true }
      );
      const saveAs = String(node.config.save_as ?? 'user_reply');
      nextSession.lastBotMessageId += 1;
      botMessages.push({
        text: prompt,
        nodeId: node.id,
        chunksCount: 1,
      });
      nextSession.waitingForInput = {
        nodeId: node.id,
        saveAs,
        nextNodeId: nextId,
      };
      const dur = 0.5;
      totalDurationMs += dur;
      totalSubrequests += 2; // 1 sendMessage + 1 D1 state save
      trace.push({
        step: stepNum,
        nodeId: node.id,
        nodeLabel,
        nodeType: node.type,
        status: 'paused',
        durationMs: dur,
        detail: `توقف جریان و ذخیره انتظار پاسخ در D1 (متغیر var.${saveAs})`,
        subrequests: 2,
        varsSnapshot: { ...nextSession.vars },
      });
      break;
    } else if (node.type === 'logic.switch') {
      const cases = (Array.isArray(node.config.cases) ? node.config.cases : []) as SwitchCase[];
      let matchedCase: SwitchCase | null = null;
      let evalError: string | null = null;

      for (const c of cases) {
        try {
          if (evaluateCondition(c.when, ctx)) {
            matchedCase = c;
            break;
          }
        } catch (err) {
          evalError = err instanceof Error ? err.message : 'خطای ارزیابی شرط';
        }
      }

      const dur = 0.4;
      totalDurationMs += dur;
      if (matchedCase) {
        nextId = matchedCase.to;
        trace.push({
          step: stepNum,
          nodeId: node.id,
          nodeLabel,
          nodeType: node.type,
          status: 'ok',
          durationMs: dur,
          detail: `شرط «${matchedCase.when}» برقرار شد → هدایت به ${matchedCase.to}`,
          subrequests: 0,
          varsSnapshot: { ...nextSession.vars },
        });
      } else if (evalError) {
        trace.push({
          step: stepNum,
          nodeId: node.id,
          nodeLabel,
          nodeType: node.type,
          status: 'error',
          durationMs: dur,
          detail: `خطا در ارزیابی شرط: ${evalError}`,
          subrequests: 0,
          varsSnapshot: { ...nextSession.vars },
        });
        break;
      } else {
        trace.push({
          step: stepNum,
          nodeId: node.id,
          nodeLabel,
          nodeType: node.type,
          status: 'ok',
          durationMs: dur,
          detail: nextId
            ? `هیچ شرطی برقرار نشد → مسیر پیش‌فرض (${nextId})`
            : 'هیچ شرطی برقرار نشد و مسیر پیش‌فرضی تنظیم نشده است.',
          subrequests: 0,
          varsSnapshot: { ...nextSession.vars },
        });
      }
    } else if (node.type === 'transform.set') {
      const key = String(node.config.key ?? 'value');
      const val = resolveTemplateString(String(node.config.value ?? ''), ctx, {
        redactSecrets: true,
      });
      nextSession.vars[key] = val;
      ctx.var = nextSession.vars;
      const dur = 0.2;
      totalDurationMs += dur;
      trace.push({
        step: stepNum,
        nodeId: node.id,
        nodeLabel,
        nodeType: node.type,
        status: 'ok',
        durationMs: dur,
        detail: `تنظیم var.${key} = «${val}»`,
        subrequests: 0,
        varsSnapshot: { ...nextSession.vars },
      });
    } else if (node.type === 'state.set') {
      const key = String(node.config.key ?? 'state_key');
      const val = resolveTemplateString(String(node.config.value ?? ''), ctx, {
        redactSecrets: true,
      });
      nextSession.d1State[key] = val;
      nextSession.vars[key] = val;
      ctx.var = nextSession.vars;
      const dur = 0.5;
      totalDurationMs += dur;
      totalSubrequests += 1;
      trace.push({
        step: stepNum,
        nodeId: node.id,
        nodeLabel,
        nodeType: node.type,
        status: 'ok',
        durationMs: dur,
        detail: `ذخیره در Cloudflare D1: [${ctx.user.id}:${key}] = «${val}»`,
        subrequests: 1,
        varsSnapshot: { ...nextSession.vars },
      });
    } else if (node.type === 'logic.delay') {
      const ms = Math.min(3000, Math.max(0, Number(node.config.ms ?? 500)));
      const dur = 0.1;
      totalDurationMs += dur;
      trace.push({
        step: stepNum,
        nodeId: node.id,
        nodeLabel,
        nodeType: node.type,
        status: 'ok',
        durationMs: dur,
        detail: `مکث شبیه‌سازی‌شده به مدت ${ms}ms (بدون مصرف CPU در Worker)`,
        subrequests: 0,
        varsSnapshot: { ...nextSession.vars },
      });
    } else if (node.type === 'http.request') {
      const method = String(node.config.method ?? 'GET');
      const url = resolveTemplateString(String(node.config.url ?? ''), ctx, {
        redactSecrets: true,
      });
      const safety = checkUrlSafety(url);
      if (!safety.safe) {
        trace.push({
          step: stepNum,
          nodeId: node.id,
          nodeLabel,
          nodeType: node.type,
          status: 'error',
          durationMs: 0.2,
          detail: `مسدودشده توسط محافظ SSRF: ${safety.reason}`,
          subrequests: 0,
          varsSnapshot: { ...nextSession.vars },
        });
        break;
      }

      const saveAs = String(node.config.save_as ?? 'http_res');
      const resolvedBody = resolveTemplateObject(node.config.body ?? {}, ctx, {
        redactSecrets: true,
      });
      const mockResp =
        node.config.mock_response && typeof node.config.mock_response === 'object'
          ? node.config.mock_response
          : { ok: true, id: `TK-${Math.floor(1000 + Math.random() * 9000)}`, received: resolvedBody };

      nextSession.vars[saveAs] = mockResp;
      ctx.var = nextSession.vars;
      const dur = 0.9;
      totalDurationMs += dur;
      totalSubrequests += 1;
      trace.push({
        step: stepNum,
        nodeId: node.id,
        nodeLabel,
        nodeType: node.type,
        status: 'ok',
        durationMs: dur,
        detail: `${method} ${url} → پاسخ ۲۰۰ شبیه‌سازی‌شده در var.${saveAs} (هدرهای محرمانه پنهان شدند)`,
        subrequests: 1,
        varsSnapshot: { ...nextSession.vars },
      });
    } else if (node.type === 'end') {
      const dur = 0.1;
      totalDurationMs += dur;
      trace.push({
        step: stepNum,
        nodeId: node.id,
        nodeLabel,
        nodeType: node.type,
        status: 'ok',
        durationMs: dur,
        detail: 'پایان اجرای آپدیت',
        subrequests: 0,
        varsSnapshot: { ...nextSession.vars },
      });
      break;
    }

    current = nextId ? nodeMap.get(nextId) ?? null : null;
  }

  if (stepNum >= maxSteps && current) {
    trace.push({
      step: stepNum + 1,
      nodeId: current.id,
      nodeLabel: current.label || current.id,
      nodeType: current.type,
      status: 'error',
      durationMs: 0.1,
      detail: `اجرا پس از رسیدن به سقف ${maxSteps} گام (max_steps_per_update) متوقف شد.`,
      subrequests: 0,
      varsSnapshot: { ...nextSession.vars },
    });
  }

  return {
    botMessages,
    trace,
    nextSession,
    totalSubrequests,
    totalDurationMs: Number(totalDurationMs.toFixed(2)),
  };
}
