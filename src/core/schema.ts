import { z } from 'zod';

export const NODE_TYPES = [
  'trigger.command',
  'trigger.message',
  'trigger.callback',
  'send.message',
  'send.edit',
  'ask.input',
  'logic.switch',
  'http.request',
  'logic.delay',
  'transform.set',
  'state.set',
  'end',
] as const;

export type NodeType = (typeof NODE_TYPES)[number];

export interface InlineButton {
  text: string;
  action: 'goto' | 'url';
  target?: string;
  url?: string;
}

export interface KeyboardConfig {
  type: 'inline' | 'reply';
  rows: InlineButton[][];
}

export interface SwitchCase {
  when: string;
  to: string;
  label?: string;
}

export interface NodePosition {
  x: number;
  y: number;
}

export const inlineButtonSchema = z.object({
  text: z.string().min(1, 'متن دکمه نمی‌تواند خالی باشد'),
  action: z.enum(['goto', 'url']).default('goto'),
  target: z.string().optional(),
  url: z.string().optional(),
});

export const keyboardSchema = z.object({
  type: z.enum(['inline', 'reply']),
  rows: z.array(z.array(inlineButtonSchema)),
});

export const switchCaseSchema = z.object({
  when: z.string().min(1, 'عبارت شرط نمی‌تواند خالی باشد'),
  to: z.string().min(1, 'گره مقصد الزامی است'),
  label: z.string().optional(),
});

export const pipelineNodeSchema = z.object({
  id: z
    .string()
    .min(1, 'شناسه گره الزامی است')
    .max(32, 'شناسه گره بیش از حد طولانی است')
    .regex(/^[a-zA-Z0-9_-]+$/, 'شناسه گره فقط می‌تواند شامل حروف لاتین، عدد، _ و - باشد'),
  type: z.enum(NODE_TYPES),
  label: z.string().optional(),
  config: z.record(z.string(), z.unknown()).default({}),
  next: z.string().nullable().default(null),
  ui: z
    .object({
      x: z.number(),
      y: z.number(),
    })
    .optional(),
});

export const pipelineSettingsSchema = z.object({
  fallback_node: z.string().nullable().default(null),
  max_steps_per_update: z.number().int().min(1).max(100).default(20),
  max_text_chars: z.number().int().min(1).max(4096).default(4096),
  max_caption_chars: z.number().int().min(1).max(1024).default(1024),
  state_ttl_seconds: z.number().int().min(60).max(2592000).default(86400),
  rate_limit: z
    .object({
      per_chat_per_second: z.number().min(0.1).max(5).default(1),
      per_group_per_minute: z.number().int().min(1).max(20).default(20),
      global_per_second: z.number().int().min(1).max(30).default(25),
    })
    .default({
      per_chat_per_second: 1,
      per_group_per_minute: 20,
      global_per_second: 25,
    }),
});

export const pipelineSchema = z.object({
  schema_version: z.literal('1.0'),
  meta: z.object({
    name: z.string().min(1, 'نام پروژه الزامی است').max(100),
    locale: z.string().default('fa'),
    description: z.string().optional(),
  }),
  settings: pipelineSettingsSchema,
  nodes: z.array(pipelineNodeSchema).min(1, 'جریان باید حداقل یک گره داشته باشد'),
});

export type PipelineNode = z.infer<typeof pipelineNodeSchema>;
export type PipelineSettings = z.infer<typeof pipelineSettingsSchema>;
export type PipelineDocument = z.infer<typeof pipelineSchema>;

export type NodeCategory = 'trigger' | 'messaging' | 'logic' | 'integration';

export interface NodeCatalogEntry {
  type: NodeType;
  titleFa: string;
  subtitle: string;
  category: NodeCategory;
  categoryLabelFa: string;
  defaultLabel: string;
  defaultConfig: Record<string, unknown>;
}

export const NODE_CATALOG: NodeCatalogEntry[] = [
  {
    type: 'trigger.command',
    titleFa: 'شروع با دستور',
    subtitle: 'اجرا هنگام دریافت /start یا دستور سفارشی',
    category: 'trigger',
    categoryLabelFa: 'شروع‌کننده‌ها',
    defaultLabel: 'دستور شروع',
    defaultConfig: { command: '/start' },
  },
  {
    type: 'trigger.message',
    titleFa: 'شروع با پیام متنی',
    subtitle: 'فیلتر بر اساس متن، کلیدواژه یا هر پیام',
    category: 'trigger',
    categoryLabelFa: 'شروع‌کننده‌ها',
    defaultLabel: 'دریافت پیام',
    defaultConfig: { match: 'any', pattern: '' },
  },
  {
    type: 'trigger.callback',
    titleFa: 'شروع با دکمه شیشه‌ای',
    subtitle: 'دریافت callback_query از دکمه‌های اینلاین',
    category: 'trigger',
    categoryLabelFa: 'شروع‌کننده‌ها',
    defaultLabel: 'کلیک دکمه',
    defaultConfig: { data_prefix: 'goto:' },
  },
  {
    type: 'send.message',
    titleFa: 'ارسال پیام',
    subtitle: 'متن فارسی، متغیرها و کیبورد شیشه‌ای',
    category: 'messaging',
    categoryLabelFa: 'پیام‌رسانی',
    defaultLabel: 'ارسال پیام',
    defaultConfig: {
      text: 'سلام {{user.first_name}}! پیام شما دریافت شد.',
      parse_mode: 'HTML',
      keyboard: { type: 'inline', rows: [] },
    },
  },
  {
    type: 'send.edit',
    titleFa: 'ویرایش پیام جاری',
    subtitle: 'به‌روزرسانی منوی قبلی بدون شلوغی چت',
    category: 'messaging',
    categoryLabelFa: 'پیام‌رسانی',
    defaultLabel: 'ویرایش منو',
    defaultConfig: {
      text: 'بخش انتخابی شما به‌روزرسانی شد.',
      parse_mode: 'HTML',
      keyboard: { type: 'inline', rows: [] },
    },
  },
  {
    type: 'ask.input',
    titleFa: 'پرسیدن از کاربر',
    subtitle: 'توقف جریان و ذخیره پاسخ متنی در متغیر',
    category: 'messaging',
    categoryLabelFa: 'پیام‌رسانی',
    defaultLabel: 'دریافت ورودی',
    defaultConfig: {
      prompt: 'لطفاً توضیح یا شماره تماس خود را بنویسید:',
      save_as: 'user_reply',
    },
  },
  {
    type: 'logic.switch',
    titleFa: 'شرط و مسیریابی',
    subtitle: 'شاخه‌بندی امن با DSL بدون eval',
    category: 'logic',
    categoryLabelFa: 'منطق و داده',
    defaultLabel: 'مسیریاب شرطی',
    defaultConfig: {
      cases: [
        {
          label: 'شرط اول',
          when: "event.text contains 'سفارش'",
          to: '',
        },
      ],
    },
  },
  {
    type: 'transform.set',
    titleFa: 'تنظیم متغیر',
    subtitle: 'ساخت یا ترکیب متغیر از عبارات {{...}}',
    category: 'logic',
    categoryLabelFa: 'منطق و داده',
    defaultLabel: 'ساخت متغیر',
    defaultConfig: {
      key: 'summary',
      value: '{{user.first_name}} - {{event.text}}',
    },
  },
  {
    type: 'state.set',
    titleFa: 'ذخیره وضعیت (D1)',
    subtitle: 'ثبت وضعیت مکالمه کاربر با کلید chat_id',
    category: 'logic',
    categoryLabelFa: 'منطق و داده',
    defaultLabel: 'ذخیره وضعیت',
    defaultConfig: {
      key: 'last_step',
      value: 'completed',
    },
  },
  {
    type: 'logic.delay',
    titleFa: 'تأخیر کوتاه',
    subtitle: 'مکث کنترل‌شده (حداکثر ۳ ثانیه در Worker)',
    category: 'logic',
    categoryLabelFa: 'منطق و داده',
    defaultLabel: 'مکث کوتاه',
    defaultConfig: {
      ms: 500,
    },
  },
  {
    type: 'http.request',
    titleFa: 'درخواست HTTP',
    subtitle: 'اتصال به وب‌سرویس یا API با بررسی SSRF',
    category: 'integration',
    categoryLabelFa: 'یکپارچه‌سازی',
    defaultLabel: 'فراخوانی API',
    defaultConfig: {
      method: 'POST',
      url: 'https://api.example.com/v1/tickets',
      headers: { Authorization: 'Bearer {{secrets.API_KEY}}' },
      body: { chat_id: '{{user.id}}', message: '{{event.text}}' },
      timeout_ms: 4000,
      retry: { attempts: 2, backoff_ms: 300 },
      save_as: 'api_res',
      mock_response: { id: 'TK-4092', status: 'registered' },
    },
  },
  {
    type: 'end',
    titleFa: 'پایان مسیر',
    subtitle: 'خاتمه اجرای آپدیت جاری',
    category: 'logic',
    categoryLabelFa: 'منطق و داده',
    defaultLabel: 'پایان',
    defaultConfig: {},
  },
];

export function getCatalogEntry(type: NodeType): NodeCatalogEntry {
  return NODE_CATALOG.find((item) => item.type === type) ?? NODE_CATALOG[0];
}

/**
 * Verified Cloudflare Workers & Telegram Bot API platform limits
 * (Audited Nov 30, 2026 per technical specification sections 6.5 & 6.6)
 */
export const PLATFORM_LIMITS = {
  auditedDateFa: '۹ آذر ۱۴۰۵ (۳۰ نوامبر ۲۰۲۶)',
  cloudflare: {
    requestsPerDay: 100_000,
    cpuMsPerRequest: 10,
    subrequestsPerInvocation: 50,
    maxExternalHttpRecommended: 5,
    maxConcurrentOutbound: 6,
    envVarMaxBytes: 5 * 1024, // 5 KB per env var -> Pipeline stored in KV
    envVarMaxCount: 64,
    workerMaxSizeMiB: 64,
    workerMemoryMB: 128,
    workersPerAccount: 100,
    kvReadsPerDay: 100_000,
    kvWritesPerDay: 1_000, // Bottleneck -> D1 used for conversation state
    d1RowReadsPerDay: 5_000_000,
    d1RowWritesPerDay: 100_000,
    d1QueriesPerInvocation: 50,
    cronTriggersPerAccount: 5,
  },
  telegram: {
    perChatPerSecond: 1,
    perGroupPerMinute: 20,
    globalPerSecondSafe: 25,
    globalPerSecondMax: 30,
    maxTextChars: 4096,
    maxCaptionChars: 1024,
    maxCallbackDataBytes: 64,
    maxNodeCount: 200,
    maxPipelineBytes: 256 * 1024,
    maxBotUploadMB: 50,
    maxUrlPhotoMB: 5,
    maxUrlOtherMB: 20,
    maxGetFileMB: 20,
    unfetchedUpdateHours: 24,
  },
} as const;
