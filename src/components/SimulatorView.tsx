import React, { useState } from 'react';
import { Send, RotateCcw, Play, Database, AlertCircle, CheckCircle2, PauseCircle } from 'lucide-react';
import { PipelineDocument } from '../core/schema';
import {
  SimulatedTelegramMessage,
  SimulationSessionState,
  TraceStep,
  createInitialSession,
  simulatePipelineUpdate,
} from '../core/engine';

interface SimulatorViewProps {
  pipeline: PipelineDocument;
}

function nowTimeFa(): string {
  return new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
}

export const SimulatorView: React.FC<SimulatorViewProps> = ({ pipeline }) => {
  const [session, setSession] = useState<SimulationSessionState>(() => createInitialSession());
  const [messages, setMessages] = useState<SimulatedTelegramMessage[]>([]);
  const [trace, setTrace] = useState<TraceStep[]>([]);
  const [lastStats, setLastStats] = useState<{ subrequests: number; durationMs: number }>({
    subrequests: 0,
    durationMs: 0,
  });
  const [inputText, setInputText] = useState('');
  const [chatType, setChatType] = useState<'private' | 'group'>('private');
  const [simUserName, setSimUserName] = useState('سارا');

  const runUpdate = (
    type: 'command' | 'message' | 'callback',
    text: string,
    callbackData?: string
  ) => {
    const userMsgId = Date.now();
    if (type !== 'callback') {
      setMessages((prev) => [
        ...prev,
        {
          id: userMsgId,
          sender: 'user',
          text,
          timestamp: nowTimeFa(),
        },
      ]);
    }

    const result = simulatePipelineUpdate(
      pipeline,
      {
        type,
        text,
        callbackData,
        chatType,
        user: {
          id: 94821044,
          first_name: simUserName || 'کاربر',
          username: 'demo_user',
        },
      },
      session
    );

    setSession(result.nextSession);
    setTrace(result.trace);
    setLastStats({
      subrequests: result.totalSubrequests,
      durationMs: result.totalDurationMs,
    });

    if (result.botMessages.length > 0) {
      setMessages((prev) => {
        const updated = [...prev];
        for (const bm of result.botMessages) {
          if (bm.editLast) {
            // Find last bot message and update it in-place (Telegram editMessageText behavior)
            const lastBotIdx = [...updated].reverse().findIndex((m) => m.sender === 'bot');
            if (lastBotIdx !== -1) {
              const actualIdx = updated.length - 1 - lastBotIdx;
              updated[actualIdx] = {
                ...updated[actualIdx],
                text: bm.text,
                keyboard: bm.keyboard,
                edited: true,
                timestamp: nowTimeFa(),
                nodeId: bm.nodeId,
              };
              continue;
            }
          }
          updated.push({
            id: Date.now() + Math.floor(Math.random() * 1000),
            sender: 'bot',
            text: bm.text,
            keyboard: bm.keyboard,
            chunksCount: bm.chunksCount,
            timestamp: nowTimeFa(),
            nodeId: bm.nodeId,
          });
        }
        return updated;
      });
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed) return;
    runUpdate(trimmed.startsWith('/') ? 'command' : 'message', trimmed);
    setInputText('');
  };

  const handleReset = () => {
    setSession(createInitialSession());
    setMessages([]);
    setTrace([]);
    setLastStats({ subrequests: 0, durationMs: 0 });
  };

  const d1Entries = Object.entries(session.d1State);
  const varEntries = Object.entries(session.vars);

  return (
    <div className="flex-1 min-h-0 overflow-hidden flex flex-col lg:flex-row bg-[#FAFAFB]">
      {/* Right Column (RTL start): Realistic Telegram Chat Simulator */}
      <section className="lg:w-[460px] xl:w-[500px] bg-white border-l border-slate-200 flex flex-col shrink-0 min-h-0">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-sm font-semibold text-slate-900">شبیه‌ساز چت تلگرام</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              اجرای همان موتور مفسر Worker در حالت simulate بدون نیاز به ربات واقعی
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>شروع مجدد</span>
          </button>
        </div>

        {/* Simulation Context Bar */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <label htmlFor="sim-user" className="text-slate-600">
              نام کاربر:
            </label>
            <input
              id="sim-user"
              type="text"
              value={simUserName}
              onChange={(e) => setSimUserName(e.target.value)}
              className="w-24 px-2 py-1 bg-white border border-slate-300 rounded text-xs"
            />
          </div>
          <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setChatType('private')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                chatType === 'private' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              چت خصوصی
            </button>
            <button
              type="button"
              onClick={() => setChatType('group')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                chatType === 'group' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              گروه (۲۰/دقیقه)
            </button>
          </div>
        </div>

        {/* Chat History */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#F4F7FA]">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10 space-y-4">
              <div className="text-sm font-semibold text-slate-800">
                آزمایش جریان «{pipeline.meta.name}»
              </div>
              <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
                دستور /start را ارسال کنید تا منوی شیشه‌ای، مسیرهای شرطی، ذخیره وضعیت D1 و ردیابی گره‌به‌گره را ببینید.
              </p>
              <button
                type="button"
                onClick={() => runUpdate('command', '/start')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                <span>ارسال دستور /start</span>
              </button>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.sender === 'user' ? 'items-start' : 'items-end'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                    msg.sender === 'user'
                      ? 'bg-sky-700 text-white rounded-tr-sm'
                      : 'bg-white text-slate-900 border border-slate-200 rounded-tl-sm'
                  }`}
                >
                  <div>{msg.text}</div>
                  <div
                    className={`mt-1.5 flex items-center justify-end gap-2 text-[11px] tabular-nums ${
                      msg.sender === 'user' ? 'text-sky-100' : 'text-slate-500'
                    }`}
                  >
                    {msg.edited && <span>ویرایش‌شده</span>}
                    {msg.nodeId && (
                      <span className="font-mono" dir="ltr">
                        {msg.nodeId}
                      </span>
                    )}
                    <span>{msg.timestamp}</span>
                  </div>
                </div>

                {/* Inline Keyboard Buttons */}
                {msg.sender === 'bot' &&
                  msg.keyboard?.type === 'inline' &&
                  msg.keyboard.rows.length > 0 && (
                    <div className="mt-1.5 w-[85%] space-y-1">
                      {msg.keyboard.rows.map((row, rIdx) => (
                        <div key={rIdx} className="flex gap-1">
                          {row.map((btn, cIdx) => (
                            <button
                              key={cIdx}
                              type="button"
                              onClick={() => {
                                if (btn.action === 'goto' && btn.target) {
                                  runUpdate('callback', btn.text, `goto:${btn.target}`);
                                }
                              }}
                              className="flex-1 py-2 px-2.5 text-xs font-medium text-sky-800 bg-white hover:bg-sky-50 border border-slate-200 hover:border-sky-300 rounded-lg transition-colors truncate"
                            >
                              {btn.text}
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
              </div>
            ))
          )}
        </div>

        {/* Waiting for Input Indicator */}
        {session.waitingForInput && (
          <div className="px-5 py-2 bg-amber-50 border-t border-amber-200 text-xs text-amber-900">
            ربات منتظر پاسخ متنی شما برای ذخیره در{' '}
            <span className="font-mono font-semibold" dir="ltr">
              var.{session.waitingForInput.saveAs}
            </span>{' '}
            است.
          </div>
        )}

        {/* Quick Commands + Composer */}
        <div className="p-3.5 bg-white border-t border-slate-200 space-y-2.5">
          <div className="flex items-center gap-2 overflow-x-auto text-[11px]">
            <button
              type="button"
              onClick={() => runUpdate('command', '/start')}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-mono whitespace-nowrap"
              dir="ltr"
            >
              /start
            </button>
            <button
              type="button"
              onClick={() => runUpdate('message', 'سفارش شماره ۴۸۲۰ هنوز نرسیده است')}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded whitespace-nowrap"
            >
              ارسال پیام نمونه
            </button>
            <button
              type="button"
              onClick={() => runUpdate('message', 'متن تست نامرتبط')}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded whitespace-nowrap"
            >
              تست Fallback
            </button>
          </div>
          <form onSubmit={handleSend} className="flex items-center gap-2">
            <input
              type="text"
              aria-label="پیام یا دستور تلگرام"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="پیام یا دستور تلگرام را بنویسید…"
              className="flex-1 px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-sky-600"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center px-3.5 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors shrink-0"
              aria-label="ارسال پیام"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      </section>

      {/* Left Column (RTL end): Step-by-Step Execution Trace & State Inspector */}
      <section className="flex-1 min-w-0 overflow-y-auto p-6 space-y-6">
        {/* Top Metrics Strip (unboxed tabular summary) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-2 md:grid-cols-4 gap-6">
          <div>
            <div className="text-xs text-slate-500">زمان اجرای آخرین آپدیت</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 font-mono tabular-nums" dir="ltr">
              {lastStats.durationMs} ms
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">سقف رایگان کلودفلر: ۱۰ms CPU</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">زیردرخواست مصرف‌شده</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 font-mono tabular-nums" dir="ltr">
              {lastStats.subrequests} / 50
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">شامل خواندن KV، D1 و تلگرام</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">تعداد گام‌های طی‌شده</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 font-mono tabular-nums" dir="ltr">
              {trace.length} / {pipeline.settings.max_steps_per_update}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">محافظ توقف حلقه بی‌پایان</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">کنترل نرخ سه‌سطحی</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 font-mono tabular-nums" dir="ltr">
              {session.rateStats.chatMessagesLastSec} · {session.rateStats.groupMessagesLastMin} ·{' '}
              {session.rateStats.globalMessagesLastSec}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">چت · گروه · کلی</div>
          </div>
        </div>

        {/* Execution Trace Table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">ردیابی اجرای گره‌به‌گره (Trace)</h2>
            <span className="text-xs text-slate-500">مقادیر secrets.* به‌صورت خودکار پنهان می‌شوند</span>
          </div>

          {trace.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              هنوز آپدیتی اجرا نشده است. از ستون چت یک پیام یا /start ارسال کنید تا مسیر اجرا اینجا ثبت شود.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {trace.map((step) => (
                <div key={`${step.step}-${step.nodeId}`} className="px-5 py-3.5 flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="mt-0.5 shrink-0">
                      {step.status === 'ok' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      ) : step.status === 'paused' ? (
                        <PauseCircle className="w-4 h-4 text-sky-600" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-600" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-slate-900">
                          {step.step}. {step.nodeLabel}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[11px] text-slate-500" dir="ltr">
                          {step.nodeId} ({step.nodeType})
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">{step.detail}</p>
                    </div>
                  </div>
                  <div className="text-left font-mono text-[11px] text-slate-500 tabular-nums shrink-0" dir="ltr">
                    <div>{step.durationMs} ms</div>
                    {step.subrequests > 0 && <div>{step.subrequests} subreq</div>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Variables & D1 Conversation State */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center gap-2">
              <Database className="w-4 h-4 text-slate-500" />
              <h3 className="text-xs font-semibold text-slate-900">وضعیت ذخیره‌شده در Cloudflare D1</h3>
            </div>
            {d1Entries.length === 0 ? (
              <div className="p-5 text-xs text-slate-500">
                کلیدی برای این chat_id ثبت نشده است (جایگزین KV برای جلوگیری از سقف ۱٬۰۰۰ نوشتن در روز).
              </div>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {d1Entries.map(([k, v]) => (
                  <div key={k} className="px-5 py-2.5 flex items-center justify-between gap-3">
                    <span className="font-mono text-slate-700" dir="ltr">
                      {k}
                    </span>
                    <span className="text-slate-900 truncate max-w-[200px]">{v}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200">
              <h3 className="text-xs font-semibold text-slate-900">متغیرهای حافظه اجرا (var.*)</h3>
            </div>
            {varEntries.length === 0 ? (
              <div className="p-5 text-xs text-slate-500">
                متغیری در این نشست ساخته نشده است.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {varEntries.map(([k, v]) => (
                  <div key={k} className="px-5 py-2.5 flex items-start justify-between gap-3">
                    <span className="font-mono text-slate-700 shrink-0" dir="ltr">
                      var.{k}
                    </span>
                    <span className="font-mono text-[11px] text-slate-600 text-left break-all" dir="ltr">
                      {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
