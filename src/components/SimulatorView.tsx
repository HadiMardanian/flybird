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
    <div className="flex-1 min-h-0 overflow-hidden flex flex-col lg:flex-row bg-[#0B0D12]">
      {/* Right Column (RTL start): Realistic Telegram Chat Simulator */}
      <section className="lg:w-[460px] xl:w-[500px] bg-[#0f1219] border-l border-white/[0.07] flex flex-col shrink-0 min-h-0">
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between gap-3">
          <div>
            <h1 className="text-sm font-semibold text-white">شبیه‌ساز چت تلگرام</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              اجرای همان موتور مفسر Worker در حالت simulate بدون نیاز به ربات واقعی
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/[0.06] rounded-md transition-colors shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>شروع مجدد</span>
          </button>
        </div>

        {/* Simulation Context Bar */}
        <div className="px-5 py-2.5 bg-white/[0.02] border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <label htmlFor="sim-user" className="text-slate-600">
              نام کاربر:
            </label>
            <input
              id="sim-user"
              type="text"
              value={simUserName}
              onChange={(e) => setSimUserName(e.target.value)}
              className="tf-input w-24 px-2 py-1 text-xs"
            />
          </div>
          <div className="flex items-center gap-1 p-0.5 bg-white/[0.06] rounded-lg">
            <button
              type="button"
              onClick={() => setChatType('private')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                chatType === 'private' ? 'bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/30' : 'text-slate-400'
              }`}
            >
              چت خصوصی
            </button>
            <button
              type="button"
              onClick={() => setChatType('group')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                chatType === 'group' ? 'bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/30' : 'text-slate-400'
              }`}
            >
              گروه (۲۰/دقیقه)
            </button>
          </div>
        </div>

        {/* Chat History */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#12151d]">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10 space-y-4">
              <div className="text-sm font-semibold text-slate-200">
                آزمایش جریان «{pipeline.meta.name}»
              </div>
              <p className="text-xs text-slate-400 max-w-xs leading-relaxed">
                دستور /start را ارسال کنید تا منوی شیشه‌ای، مسیرهای شرطی، ذخیره وضعیت D1 و ردیابی گره‌به‌گره را ببینید.
              </p>
              <button
                type="button"
                onClick={() => runUpdate('command', '/start')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors"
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
                      ? 'bg-sky-400 text-slate-950 rounded-tr-sm'
                      : 'bg-white/[0.04] text-slate-200 border border-white/10 rounded-tl-sm'
                  }`}
                >
                  <div>{msg.text}</div>
                  <div
                    className={`mt-1.5 flex items-center justify-end gap-2 text-[11px] tabular-nums ${
                      msg.sender === 'user' ? 'text-slate-950/80' : 'text-slate-500'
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
                              className="flex-1 py-2 px-2.5 text-xs font-medium text-sky-300 bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-sky-400/30 rounded-lg transition-colors truncate"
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
          <div className="px-5 py-2 bg-amber-400/10 border-t border-amber-400/30 text-xs text-amber-300">
            ربات منتظر پاسخ متنی شما برای ذخیره در{' '}
            <span className="font-mono font-semibold" dir="ltr">
              var.{session.waitingForInput.saveAs}
            </span>{' '}
            است.
          </div>
        )}

        {/* Quick Commands + Composer */}
        <div className="p-3.5 bg-[#0f1219] border-t border-white/[0.07] space-y-2.5">
          <div className="flex items-center gap-2 overflow-x-auto text-[11px]">
            <button
              type="button"
              onClick={() => runUpdate('command', '/start')}
              className="px-2.5 py-1 bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 rounded font-mono whitespace-nowrap"
              dir="ltr"
            >
              /start
            </button>
            <button
              type="button"
              onClick={() => runUpdate('message', 'سفارش شماره ۴۸۲۰ هنوز نرسیده است')}
              className="px-2.5 py-1 bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 rounded whitespace-nowrap"
            >
              ارسال پیام نمونه
            </button>
            <button
              type="button"
              onClick={() => runUpdate('message', 'متن تست نامرتبط')}
              className="px-2.5 py-1 bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 rounded whitespace-nowrap"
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
              className="tf-input flex-1 px-3.5 py-2 text-xs"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center px-3.5 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors shrink-0"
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
        <div className="bg-[#12151d] border border-white/10 rounded-xl p-5 grid grid-cols-2 md:grid-cols-4 gap-6 shadow-2xl shadow-black/50"
          <div>
            <div className="text-xs text-slate-400">زمان اجرای آخرین آپدیت</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 font-mono tabular-nums" dir="ltr">
              {lastStats.durationMs} ms
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">سقف رایگان کلودفلر: ۱۰ms CPU</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">زیردرخواست مصرف‌شده</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">زیردرخواست مصرف‌شده</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 font-mono tabular-nums" dir="ltr">
              {lastStats.subrequests} / 50
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">شامل خواندن KV، D1 و تلگرام</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">تعداد گام‌های طی‌شده</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">تعداد گام‌های طی‌شده</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 font-mono tabular-nums" dir="ltr">
              {trace.length} / {pipeline.settings.max_steps_per_update}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">محافظ توقف حلقه بی‌پایان</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">کنترل نرخ سه‌سطحی</div>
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
        <div className="bg-[#12151d] border border-white/10 rounded-xl overflow-hidden shadow-2xl shadow-black/50">
          <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">ردیابی اجرای گره‌به‌گره (Trace)</h2>
            <span className="text-xs text-slate-400">مقادیر secrets.* به‌صورت خودکار پنهان می‌شوند</span>
          </div>

          {trace.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              هنوز آپدیتی اجرا نشده است. از ستون چت یک پیام یا /start ارسال کنید تا مسیر اجرا اینجا ثبت شود.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {trace.map((step) => (
                <div key={`${step.step}-${step.nodeId}`} className="px-5 py-3.5 flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="mt-0.5 shrink-0">
                      {step.status === 'ok' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-300" />
                      ) : step.status === 'paused' ? (
                        <PauseCircle className="w-4 h-4 text-sky-400" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-400" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-white">
                          {step.step}. {step.nodeLabel}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[11px] text-slate-500" dir="ltr">
                          {step.nodeId} ({step.nodeType})
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1 leading-relaxed">{step.detail}</p>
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
          <div className="bg-[#12151d] border border-white/10 rounded-xl overflow-hidden shadow-2xl shadow-black/50">
            <div className="px-5 py-3 border-b border-white/[0.07] flex items-center gap-2">
              <Database className="w-4 h-4 text-slate-500" />
              <h3 className="text-xs font-semibold text-white">وضعیت ذخیره‌شده در Cloudflare D1</h3>
            </div>
            {d1Entries.length === 0 ? (
              <div className="p-5 text-xs text-slate-400">
                کلیدی برای این chat_id ثبت نشده است (جایگزین KV برای جلوگیری از سقف ۱٬۰۰۰ نوشتن در روز).
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] text-xs">
                {d1Entries.map(([k, v]) => (
                  <div key={k} className="px-5 py-2.5 flex items-center justify-between gap-3">
                    <span className="font-mono text-slate-300" dir="ltr">
                      {k}
                    </span>
                    <span className="text-slate-200 truncate max-w-[200px]">{v}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-[#12151d] border border-white/10 rounded-xl overflow-hidden shadow-2xl shadow-black/50">
            <div className="px-5 py-3 border-b border-white/[0.07]">
              <h3 className="text-xs font-semibold text-white">متغیرهای حافظه اجرا (var.*)</h3>
            </div>
            {varEntries.length === 0 ? (
              <div className="p-5 text-xs text-slate-400">
                متغیری در این نشست ساخته نشده است.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] text-xs">
                {varEntries.map(([k, v]) => (
                  <div key={k} className="px-5 py-2.5 flex items-start justify-between gap-3">
                    <span className="font-mono text-slate-300 shrink-0" dir="ltr">
                      var.{k}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 text-left break-all" dir="ltr">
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
