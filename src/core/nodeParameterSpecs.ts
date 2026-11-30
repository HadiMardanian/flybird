import {
  KeyboardConfig,
  PLATFORM_LIMITS,
  PipelineNode,
  SwitchCase,
} from './schema';
import { checkUrlSafety, utf8ByteLength } from './validator';

export interface NodeParamDetail {
  key: string;
  labelFa: string;
  descriptionFa: string;
  value: string;
  isMono?: boolean;
  isUnset?: boolean;
  status?: 'ok' | 'warning' | 'error';
  meta?: string;
}

function redactSecretStrings(text: string): string {
  return text.replace(/\{\{\s*secrets\.[a-zA-Z0-9_.]+\s*\}\}/g, '{{secrets.[محرمانه]}}');
}

function truncateText(text: string, maxLen = 88): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen)}…`;
}

/**
 * Returns structured Persian parameter documentation, live values, and constraint status
 * for each of the 12 Phase 1 pipeline node types.
 */
export function getNodeParameterDetails(
  node: PipelineNode,
  nodeLabelMap: Map<string, string>
): NodeParamDetail[] {
  const cfg = node.config ?? {};
  const formatTarget = (targetId: string | null | undefined) => {
    if (!targetId) return 'تنظیم نشده';
    const lbl = nodeLabelMap.get(targetId);
    return lbl ? `${lbl} (${targetId})` : targetId;
  };

  switch (node.type) {
    case 'trigger.command': {
      const cmd = String(cfg.command ?? '').trim();
      return [
        {
          key: 'command',
          labelFa: 'دستور تلگرام',
          descriptionFa: 'دستوری که با ارسال آن توسط کاربر این جریان آغاز می‌شود.',
          value: cmd || 'تنظیم نشده',
          isMono: true,
          isUnset: !cmd,
        },
        {
          key: 'next',
          labelFa: 'گره بعدی',
          descriptionFa: 'اولین مرحله‌ای که پس از دریافت دستور اجرا می‌گردد.',
          value: formatTarget(node.next),
          isUnset: !node.next,
          status: node.next ? 'ok' : 'error',
        },
      ];
    }

    case 'trigger.message': {
      const match = String(cfg.match ?? 'any');
      const pattern = String(cfg.pattern ?? '');
      const matchLabels: Record<string, string> = {
        any: 'هر پیام متنی',
        contains: 'شامل کلیدواژه',
        exact: 'تطابق دقیق متن',
      };
      const items: NodeParamDetail[] = [
        {
          key: 'match',
          labelFa: 'حالت تطابق',
          descriptionFa: 'نحوه فیلتر کردن پیام‌های ورودی کاربر برای فعال‌سازی جریان.',
          value: matchLabels[match] ?? match,
        },
      ];
      if (match !== 'any') {
        items.push({
          key: 'pattern',
          labelFa: 'الگو یا کلیدواژه',
          descriptionFa: 'عبارتی که متن پیام کاربر با آن سنجیده می‌شود.',
          value: pattern ? truncateText(pattern, 50) : 'تنظیم نشده',
          isUnset: !pattern,
        });
      }
      items.push({
        key: 'next',
        labelFa: 'گره بعدی',
        descriptionFa: 'مقصد اجرا پس از تطابق پیام ورودی.',
        value: formatTarget(node.next),
        isUnset: !node.next,
        status: node.next ? 'ok' : 'error',
      });
      return items;
    }

    case 'trigger.callback': {
      const prefix = String(cfg.data_prefix ?? '');
      return [
        {
          key: 'data_prefix',
          labelFa: 'پیشوند callback_data',
          descriptionFa: 'پیشوند داده دکمه‌های شیشه‌ای که این گره دریافت و مسیریابی می‌کند.',
          value: prefix || 'همه دکمه‌ها (بدون فیلتر)',
          isMono: Boolean(prefix),
        },
        {
          key: 'next',
          labelFa: 'گره بعدی',
          descriptionFa: 'معمولاً به یک گره شرطی (logic.switch) متصل می‌شود.',
          value: formatTarget(node.next),
          isUnset: !node.next,
          status: node.next ? 'ok' : 'error',
        },
      ];
    }

    case 'send.message':
    case 'send.edit': {
      const rawText = String(cfg.text ?? '');
      const parseMode = String(cfg.parse_mode ?? 'HTML');
      const keyboard = cfg.keyboard as KeyboardConfig | undefined;
      const buttons =
        keyboard?.type === 'inline' && Array.isArray(keyboard.rows)
          ? keyboard.rows.flatMap((row) => row)
          : [];
      const maxCbBytes = buttons.reduce((max, b) => {
        if (b.action === 'goto') {
          return Math.max(max, utf8ByteLength(`goto:${b.target ?? ''}`));
        }
        return max;
      }, 0);

      const textOver = rawText.length > PLATFORM_LIMITS.telegram.maxTextChars;
      const items: NodeParamDetail[] = [
        {
          key: 'text',
          labelFa: node.type === 'send.edit' ? 'متن جایگزین پیام' : 'متن پیام ارسالی',
          descriptionFa: 'محتوای پیام با پشتیبانی از متغیرهای {{user.*}} و {{var.*}}.',
          value: rawText ? truncateText(redactSecretStrings(rawText), 95) : 'متن خالی است',
          isUnset: !rawText,
          status: textOver ? 'error' : 'ok',
          meta: `${rawText.length} / ${PLATFORM_LIMITS.telegram.maxTextChars} کاراکتر`,
        },
        {
          key: 'parse_mode',
          labelFa: 'قالب‌بندی متن',
          descriptionFa: 'نحوه پردازش برچسب‌های قالب‌بندی در تلگرام.',
          value: parseMode,
          isMono: true,
        },
        {
          key: 'keyboard',
          labelFa: 'دکمه‌های شیشه‌ای',
          descriptionFa: 'دکمه‌های تعاملی زیر پیام با سقف ۶۴ بایت UTF-8 برای callback_data.',
          value:
            buttons.length > 0
              ? buttons
                  .slice(0, 3)
                  .map((b) => b.text)
                  .join(' · ') + (buttons.length > 3 ? ` (+${buttons.length - 3})` : '')
              : 'بدون دکمه',
          isUnset: buttons.length === 0,
          status: maxCbBytes > PLATFORM_LIMITS.telegram.maxCallbackDataBytes ? 'error' : 'ok',
          meta: buttons.length > 0 ? `حداکثر ${maxCbBytes}/64 بایت` : undefined,
        },
      ];
      return items;
    }

    case 'ask.input': {
      const prompt = String(cfg.prompt ?? '');
      const saveAs = String(cfg.save_as ?? '');
      return [
        {
          key: 'prompt',
          labelFa: 'متن پرسش',
          descriptionFa: 'پیامی که برای کاربر ارسال می‌شود و جریان منتظر پاسخ می‌ماند.',
          value: prompt ? truncateText(redactSecretStrings(prompt), 85) : 'تنظیم نشده',
          isUnset: !prompt,
        },
        {
          key: 'save_as',
          labelFa: 'متغیر ذخیره پاسخ',
          descriptionFa: 'پاسخ متنی کاربر در این متغیر و در وضعیت Cloudflare D1 ذخیره می‌شود.',
          value: saveAs ? `var.${saveAs}` : 'تنظیم نشده',
          isMono: true,
          isUnset: !saveAs,
        },
        {
          key: 'next',
          labelFa: 'ادامه پس از پاسخ',
          descriptionFa: 'گره‌ای که بلافاصله بعد از دریافت پاسخ کاربر اجرا می‌شود.',
          value: formatTarget(node.next),
          isUnset: !node.next,
        },
      ];
    }

    case 'logic.switch': {
      const cases = Array.isArray(cfg.cases) ? (cfg.cases as SwitchCase[]) : [];
      const preview = cases
        .slice(0, 3)
        .map((c, idx) => `${c.label || `شرط ${idx + 1}`} ← ${c.to || '—'}`)
        .join(' · ');
      return [
        {
          key: 'cases',
          labelFa: 'شاخه‌های شرطی (DSL امن)',
          descriptionFa: 'ارزیابی ترتیب‌دار شرط‌ها بدون eval؛ اولین شرط برقرار مسیر را تعیین می‌کند.',
          value:
            cases.length > 0
              ? preview + (cases.length > 3 ? ` (+${cases.length - 3})` : '')
              : 'شرطی تعریف نشده',
          isUnset: cases.length === 0,
          meta: `${cases.length} شرط`,
        },
        {
          key: 'next',
          labelFa: 'مسیر پیش‌فرض (Else)',
          descriptionFa: 'مقصد اجرا در صورتی که هیچ‌یک از شاخه‌های بالا برقرار نشود.',
          value: formatTarget(node.next),
          isUnset: !node.next,
        },
      ];
    }

    case 'http.request': {
      const method = String(cfg.method ?? 'GET');
      const url = String(cfg.url ?? '');
      const saveAs = String(cfg.save_as ?? 'api_res');
      const timeoutMs = Number(cfg.timeout_ms ?? 4000);
      const retry = cfg.retry as { attempts?: number; backoff_ms?: number } | undefined;
      const safety = url ? checkUrlSafety(url) : { safe: false, reason: 'نشانی خالی است' };

      return [
        {
          key: 'url',
          labelFa: 'متد و نشانی وب‌سرویس',
          descriptionFa: 'درخواست بیرونی با محافظ SSRF (مسدودسازی IPهای خصوصی و محلی).',
          value: url ? `${method} ${truncateText(url, 60)}` : 'تنظیم نشده',
          isMono: true,
          isUnset: !url,
          status: safety.safe ? 'ok' : 'error',
          meta: safety.safe ? 'SSRF مجاز' : 'مسدود/نامعتبر',
        },
        {
          key: 'save_as',
          labelFa: 'ذخیره خروجی JSON',
          descriptionFa: 'پاسخ وب‌سرویس در این متغیر برای استفاده در گره‌های بعدی قرار می‌گیرد.',
          value: `var.${saveAs}`,
          isMono: true,
        },
        {
          key: 'timeout_ms',
          labelFa: 'زمان‌سنج و تلاش مجدد',
          descriptionFa: 'محدودیت انتظار پاسخ و تعداد تلاش مجدد هنگام خطای موقت شبکه.',
          value: `${timeoutMs}ms · ${retry?.attempts ?? 1} تلاش`,
          isMono: true,
        },
      ];
    }

    case 'transform.set': {
      const key = String(cfg.key ?? '');
      const value = String(cfg.value ?? '');
      return [
        {
          key: 'key',
          labelFa: 'نام متغیر (var.*)',
          descriptionFa: 'کلید متغیر موقت در حافظه اجرای آپدیت جاری.',
          value: key ? `var.${key}` : 'تنظیم نشده',
          isMono: true,
          isUnset: !key,
        },
        {
          key: 'value',
          labelFa: 'مقدار قالب',
          descriptionFa: 'عبارت ساخت مقدار جدید با ترکیب متن و متغیرهای {{...}}.',
          value: value ? truncateText(redactSecretStrings(value), 70) : 'خالی',
          isUnset: !value,
        },
      ];
    }

    case 'state.set': {
      const key = String(cfg.key ?? '');
      const value = String(cfg.value ?? '');
      return [
        {
          key: 'key',
          labelFa: 'کلید وضعیت در Cloudflare D1',
          descriptionFa: 'ذخیره پایدار وضعیت مکالمه بر اساس chat_id کاربر (جایگزین KV).',
          value: key || 'تنظیم نشده',
          isMono: true,
          isUnset: !key,
        },
        {
          key: 'value',
          labelFa: 'مقدار ذخیره‌شونده',
          descriptionFa: 'مقدار نهایی که در پایگاه داده D1 ثبت و در متغیرها در دسترس می‌شود.',
          value: value ? truncateText(redactSecretStrings(value), 70) : 'خالی',
          isUnset: !value,
        },
      ];
    }

    case 'logic.delay': {
      const ms = Number(cfg.ms ?? 0);
      return [
        {
          key: 'ms',
          labelFa: 'مدت مکث',
          descriptionFa: 'توقف کوتاه پیش از گام بعدی (سقف پیشنهادی ۳۰۰۰ms برای جلوگیری از تایم‌اوت وبهوک).',
          value: `${ms} میلی‌ثانیه`,
          isMono: true,
          status: ms > 3000 ? 'warning' : 'ok',
        },
      ];
    }

    case 'end':
    default:
      return [
        {
          key: 'end',
          labelFa: 'رفتار پایان',
          descriptionFa: 'پردازش آپدیت جاری تلگرام را با موفقیت خاتمه می‌دهد و پاسخ ۲۰۰ برمی‌گرداند.',
          value: 'پایان قطعی مسیر',
        },
      ];
  }
}
