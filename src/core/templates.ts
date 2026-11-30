import { PipelineDocument } from './schema';

export interface PersianTemplate {
  id: string;
  name: string;
  category: string;
  summary: string;
  pipeline: PipelineDocument;
}

export const PERSIAN_TEMPLATES: PersianTemplate[] = [
  {
    id: 'shop-support',
    name: 'پشتیبانی فروشگاه و ثبت تیکت',
    category: 'پشتیبانی و خدمات',
    summary: 'منوی شیشه‌ای فارسی، دریافت پیام مشکل کاربر، ثبت تیکت با فراخوانی HTTP و اعلام کد پیگیری.',
    pipeline: {
      schema_version: '1.0',
      meta: {
        name: 'پشتیبانی فروشگاه',
        locale: 'fa',
        description: 'ربات پاسخ‌گویی و ثبت تیکت پشتیبانی با منوی شیشه‌ای و اتصال API',
      },
      settings: {
        fallback_node: 'n_fall',
        max_steps_per_update: 20,
        max_text_chars: 4096,
        max_caption_chars: 1024,
        state_ttl_seconds: 86400,
        rate_limit: {
          per_chat_per_second: 1,
          per_group_per_minute: 20,
          global_per_second: 25,
        },
      },
      nodes: [
        {
          id: 'n_start',
          type: 'trigger.command',
          label: 'شروع با /start',
          config: { command: '/start' },
          next: 'n_menu',
          ui: { x: 40, y: 170 },
        },
        {
          id: 'n_menu',
          type: 'send.message',
          label: 'منوی اصلی پشتیبانی',
          config: {
            text: 'سلام {{user.first_name}} عزیز!\nبه پشتیبانی فروشگاه خوش آمدید. لطفاً یکی از گزینه‌های زیر را انتخاب کنید:',
            parse_mode: 'HTML',
            keyboard: {
              type: 'inline',
              rows: [
                [
                  { text: 'کاتالوگ محصولات', action: 'goto', target: 'n_prod' },
                  { text: 'ثبت تیکت پشتیبانی', action: 'goto', target: 'n_ask' },
                ],
                [{ text: 'پیگیری وضعیت ارسال', action: 'goto', target: 'n_track' }],
              ],
            },
          },
          next: 'n_wait',
          ui: { x: 310, y: 170 },
        },
        {
          id: 'n_wait',
          type: 'trigger.callback',
          label: 'دریافت کلیک دکمه',
          config: { data_prefix: 'goto:' },
          next: 'n_route',
          ui: { x: 610, y: 170 },
        },
        {
          id: 'n_route',
          type: 'logic.switch',
          label: 'مسیریابی منو',
          config: {
            cases: [
              { label: 'محصولات', when: "event.callback.data == 'goto:n_prod'", to: 'n_prod' },
              { label: 'ثبت تیکت', when: "event.callback.data == 'goto:n_ask'", to: 'n_ask' },
              { label: 'پیگیری ارسال', when: "event.callback.data == 'goto:n_track'", to: 'n_track' },
              { label: 'بازگشت به منو', when: "event.callback.data == 'goto:n_menu'", to: 'n_menu' },
            ],
          },
          next: 'n_fall',
          ui: { x: 890, y: 170 },
        },
        {
          id: 'n_prod',
          type: 'send.edit',
          label: 'نمایش محصولات',
          config: {
            text: 'فهرست محصولات پرفروش:\n۱. اشتراک ویژه یک‌ساله\n۲. بسته آموزشی جامع\n۳. مشاوره اختصاصی راه‌اندازی',
            parse_mode: 'HTML',
            keyboard: {
              type: 'inline',
              rows: [
                [{ text: 'ثبت تیکت خرید', action: 'goto', target: 'n_ask' }],
                [{ text: 'بازگشت به منوی اصلی', action: 'goto', target: 'n_menu' }],
              ],
            },
          },
          next: null,
          ui: { x: 1190, y: 10 },
        },
        {
          id: 'n_ask',
          type: 'ask.input',
          label: 'پرسیدن شرح مشکل',
          config: {
            prompt: 'لطفاً شرح سوال یا شماره سفارش خود را در یک پیام بنویسید تا تیکت شما ثبت شود:',
            save_as: 'issue_text',
          },
          next: 'n_api',
          ui: { x: 1190, y: 185 },
        },
        {
          id: 'n_api',
          type: 'http.request',
          label: 'ثبت تیکت در وب‌سرویس',
          config: {
            method: 'POST',
            url: 'https://api.example.com/support/ticket',
            headers: {
              Authorization: 'Bearer {{secrets.SUPPORT_API_KEY}}',
              'Content-Type': 'application/json',
            },
            body: {
              chat_id: '{{user.id}}',
              name: '{{user.first_name}}',
              text: '{{var.issue_text}}',
            },
            timeout_ms: 4000,
            retry: { attempts: 2, backoff_ms: 300 },
            save_as: 'ticket',
            mock_response: { id: 'SUP-8421', eta: 'کمتر از ۲ ساعت' },
          },
          next: 'n_reply',
          ui: { x: 1470, y: 185 },
        },
        {
          id: 'n_reply',
          type: 'send.message',
          label: 'اعلام کد پیگیری',
          config: {
            text: 'تیکت شما با موفقیت ثبت شد.\nشماره پیگیری: {{var.ticket.id}}\nزمان تقریبی پاسخ: {{var.ticket.eta}}',
            parse_mode: 'HTML',
            keyboard: {
              type: 'inline',
              rows: [[{ text: 'بازگشت به منوی اصلی', action: 'goto', target: 'n_menu' }]],
            },
          },
          next: null,
          ui: { x: 1750, y: 185 },
        },
        {
          id: 'n_track',
          type: 'send.edit',
          label: 'راهنمای پیگیری',
          config: {
            text: 'سفارش‌های ثبت‌شده تا ساعت ۱۶ همان روز تحویل پست می‌شوند. برای دریافت کد رهگیری، تیکت پشتیبانی ثبت کنید.',
            parse_mode: 'HTML',
            keyboard: {
              type: 'inline',
              rows: [[{ text: 'بازگشت به منوی اصلی', action: 'goto', target: 'n_menu' }]],
            },
          },
          next: null,
          ui: { x: 1190, y: 360 },
        },
        {
          id: 'n_fall',
          type: 'send.message',
          label: 'پاسخ پیش‌فرض',
          config: {
            text: 'متوجه پیام شما نشدم. برای مشاهده منوی اصلی دستور /start را ارسال کنید.',
            parse_mode: 'HTML',
            keyboard: { type: 'inline', rows: [] },
          },
          next: null,
          ui: { x: 890, y: 400 },
        },
      ],
    },
  },
  {
    id: 'store-order',
    name: 'منوی فروشگاه و ثبت سفارش',
    category: 'فروشگاه و کاتالوگ',
    summary: 'جابه‌جایی روان بین دسته‌بندی‌ها با ویرایش پیام، ثبت انتخاب مشتری در Cloudflare D1 و تأیید نهایی.',
    pipeline: {
      schema_version: '1.0',
      meta: {
        name: 'منوی فروشگاه و ثبت سفارش',
        locale: 'fa',
        description: 'کاتالوگ تعاملی با ویرایش پیام جاری و ذخیره وضعیت سبد خرید در D1',
      },
      settings: {
        fallback_node: 'n_fall',
        max_steps_per_update: 20,
        max_text_chars: 4096,
        max_caption_chars: 1024,
        state_ttl_seconds: 86400,
        rate_limit: {
          per_chat_per_second: 1,
          per_group_per_minute: 20,
          global_per_second: 25,
        },
      },
      nodes: [
        {
          id: 'n_start',
          type: 'trigger.command',
          label: 'شروع فروشگاه',
          config: { command: '/start' },
          next: 'n_cat',
          ui: { x: 40, y: 160 },
        },
        {
          id: 'n_cat',
          type: 'send.message',
          label: 'دسته‌بندی محصولات',
          config: {
            text: 'سلام {{user.first_name}}!\nدسته‌بندی مورد نظر خود را انتخاب کنید:',
            parse_mode: 'HTML',
            keyboard: {
              type: 'inline',
              rows: [
                [
                  { text: 'قهوه تخصصی', action: 'goto', target: 'n_cof' },
                  { text: 'تجهیزات دم‌آوری', action: 'goto', target: 'n_gear' },
                ],
              ],
            },
          },
          next: 'n_cb',
          ui: { x: 310, y: 160 },
        },
        {
          id: 'n_cb',
          type: 'trigger.callback',
          label: 'انتخاب از منو',
          config: { data_prefix: 'goto:' },
          next: 'n_sw',
          ui: { x: 600, y: 160 },
        },
        {
          id: 'n_sw',
          type: 'logic.switch',
          label: 'توزیع دسته‌ها',
          config: {
            cases: [
              { label: 'قهوه', when: "event.callback.data == 'goto:n_cof'", to: 'n_cof' },
              { label: 'تجهیزات', when: "event.callback.data == 'goto:n_gear'", to: 'n_gear' },
              { label: 'ثبت سفارش', when: "event.callback.data == 'goto:n_ord'", to: 'n_ord' },
              { label: 'بازگشت', when: "event.callback.data == 'goto:n_cat'", to: 'n_cat' },
            ],
          },
          next: 'n_fall',
          ui: { x: 880, y: 160 },
        },
        {
          id: 'n_cof',
          type: 'send.edit',
          label: 'بسته قهوه تخصصی',
          config: {
            text: 'دانه قهوه اتیوپی یرگاچف (۲۵۰ گرم)\nبرشته‌کاری تازه — قیمت: ۴۹۰٬۰۰۰ تومان',
            parse_mode: 'HTML',
            keyboard: {
              type: 'inline',
              rows: [
                [{ text: 'سفارش این محصول', action: 'goto', target: 'n_ord' }],
                [{ text: 'بازگشت به دسته‌ها', action: 'goto', target: 'n_cat' }],
              ],
            },
          },
          next: null,
          ui: { x: 1180, y: 40 },
        },
        {
          id: 'n_gear',
          type: 'send.edit',
          label: 'تجهیزات دم‌آوری',
          config: {
            text: 'دریپر V60 سرامیکی سایز ۰۲ به همراه بسته ۱۰۰ عددی فیلتر\nقیمت: ۷۸۰٬۰۰۰ تومان',
            parse_mode: 'HTML',
            keyboard: {
              type: 'inline',
              rows: [
                [{ text: 'سفارش این محصول', action: 'goto', target: 'n_ord' }],
                [{ text: 'بازگشت به دسته‌ها', action: 'goto', target: 'n_cat' }],
              ],
            },
          },
          next: null,
          ui: { x: 1180, y: 260 },
        },
        {
          id: 'n_ord',
          type: 'ask.input',
          label: 'دریافت آدرس و تماس',
          config: {
            prompt: 'لطفاً شماره تماس و شهر خود را جهت ثبت پیش‌فاکتور بنویسید:',
            save_as: 'contact',
          },
          next: 'n_save',
          ui: { x: 1470, y: 150 },
        },
        {
          id: 'n_save',
          type: 'state.set',
          label: 'ثبت سفارش در D1',
          config: {
            key: 'last_order_contact',
            value: '{{var.contact}}',
          },
          next: 'n_done',
          ui: { x: 1740, y: 150 },
        },
        {
          id: 'n_done',
          type: 'send.message',
          label: 'تأیید ثبت سفارش',
          config: {
            text: 'سفارش شما ثبت شد، {{user.first_name}}!\nاطلاعات تماس ثبت‌شده: {{var.contact}}\nهمکاران ما به‌زودی لینک پرداخت را ارسال می‌کنند.',
            parse_mode: 'HTML',
            keyboard: { type: 'inline', rows: [] },
          },
          next: null,
          ui: { x: 2010, y: 150 },
        },
        {
          id: 'n_fall',
          type: 'send.message',
          label: 'پاسخ پیش‌فرض',
          config: {
            text: 'برای مشاهده کاتالوگ محصولات /start را بزنید.',
            parse_mode: 'HTML',
            keyboard: { type: 'inline', rows: [] },
          },
          next: null,
          ui: { x: 880, y: 380 },
        },
      ],
    },
  },
  {
    id: 'feedback-survey',
    name: 'نظرسنجی و ارزیابی رضایت',
    category: 'نظرسنجی و بازخورد',
    summary: 'ثبت امتیاز مشتری با دکمه شیشه‌ای، شاخه‌بندی هوشمند (امتیاز بالا ← کد تخفیف، امتیاز پایین ← پیگیری).',
    pipeline: {
      schema_version: '1.0',
      meta: {
        name: 'نظرسنجی رضایت مشتری',
        locale: 'fa',
        description: 'ارزیابی تجربه خرید و هدایت هوشمند بر اساس امتیاز کاربر',
      },
      settings: {
        fallback_node: 'n_fall',
        max_steps_per_update: 15,
        max_text_chars: 4096,
        max_caption_chars: 1024,
        state_ttl_seconds: 86400,
        rate_limit: {
          per_chat_per_second: 1,
          per_group_per_minute: 20,
          global_per_second: 25,
        },
      },
      nodes: [
        {
          id: 'n_start',
          type: 'trigger.command',
          label: 'شروع نظرسنجی',
          config: { command: '/start' },
          next: 'n_rate',
          ui: { x: 40, y: 160 },
        },
        {
          id: 'n_rate',
          type: 'send.message',
          label: 'پرسش امتیازدهی',
          config: {
            text: 'سلام {{user.first_name}}!\nاز خدمات اخیر ما چقدر رضایت داشتید؟',
            parse_mode: 'HTML',
            keyboard: {
              type: 'inline',
              rows: [
                [
                  { text: 'عالی (۵)', action: 'goto', target: 'n_high' },
                  { text: 'متوسط (۳)', action: 'goto', target: 'n_low' },
                  { text: 'نیاز به بهبود (۱)', action: 'goto', target: 'n_low' },
                ],
              ],
            },
          },
          next: 'n_cb',
          ui: { x: 320, y: 160 },
        },
        {
          id: 'n_cb',
          type: 'trigger.callback',
          label: 'ثبت انتخاب امتیاز',
          config: { data_prefix: 'goto:' },
          next: 'n_sw',
          ui: { x: 610, y: 160 },
        },
        {
          id: 'n_sw',
          type: 'logic.switch',
          label: 'تحلیل رضایت',
          config: {
            cases: [
              { label: 'رضایت بالا', when: "event.callback.data == 'goto:n_high'", to: 'n_high' },
              { label: 'نیاز به پیگیری', when: "event.callback.data == 'goto:n_low'", to: 'n_low' },
            ],
          },
          next: 'n_fall',
          ui: { x: 890, y: 160 },
        },
        {
          id: 'n_high',
          type: 'state.set',
          label: 'ذخیره امتیاز عالی',
          config: { key: 'nps_tier', value: 'promoter' },
          next: 'n_gift',
          ui: { x: 1180, y: 50 },
        },
        {
          id: 'n_gift',
          type: 'send.edit',
          label: 'ارسال کد تخفیف',
          config: {
            text: 'از اعتماد شما سپاسگزاریم {{user.first_name}}!\nهدیه تشکر برای سفارش بعدی شما: OFF20',
            parse_mode: 'HTML',
            keyboard: { type: 'inline', rows: [] },
          },
          next: null,
          ui: { x: 1460, y: 50 },
        },
        {
          id: 'n_low',
          type: 'ask.input',
          label: 'دریافت علت نارضایتی',
          config: {
            prompt: 'بابت تجربه ناخوشایند پوزش می‌خواهیم. لطفاً بنویسید چه چیزی را باید بهتر کنیم؟',
            save_as: 'feedback',
          },
          next: 'n_log',
          ui: { x: 1180, y: 260 },
        },
        {
          id: 'n_log',
          type: 'state.set',
          label: 'ثبت بازخورد در D1',
          config: { key: 'detractor_note', value: '{{var.feedback}}' },
          next: 'n_ack',
          ui: { x: 1460, y: 260 },
        },
        {
          id: 'n_ack',
          type: 'send.message',
          label: 'تشکر و پیگیری',
          config: {
            text: 'بازخورد شما ثبت شد و مستقیم به مدیر کیفیت ارجاع گردید. سپاس که به بهتر شدن ما کمک می‌کنید.',
            parse_mode: 'HTML',
            keyboard: { type: 'inline', rows: [] },
          },
          next: null,
          ui: { x: 1740, y: 260 },
        },
        {
          id: 'n_fall',
          type: 'send.message',
          label: 'پاسخ پیش‌فرض',
          config: {
            text: 'برای شروع نظرسنجی دستور /start را ارسال کنید.',
            parse_mode: 'HTML',
            keyboard: { type: 'inline', rows: [] },
          },
          next: null,
          ui: { x: 890, y: 370 },
        },
      ],
    },
  },
];
