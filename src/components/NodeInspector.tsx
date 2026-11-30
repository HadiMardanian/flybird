import React from 'react';
import { Plus, Trash2, AlertCircle, AlertTriangle, ShieldCheck } from 'lucide-react';
import {
  InlineButton,
  KeyboardConfig,
  PLATFORM_LIMITS,
  PipelineDocument,
  PipelineNode,
  SwitchCase,
  getCatalogEntry,
} from '../core/schema';
import { ValidationIssue, checkUrlSafety, utf8ByteLength } from '../core/validator';
import { validateConditionSyntax } from '../core/expressions';

interface NodeInspectorProps {
  pipeline: PipelineDocument;
  selectedNodeId: string | null;
  issues: ValidationIssue[];
  onUpdateNode: (nodeId: string, updater: (node: PipelineNode) => PipelineNode) => void;
  onRenameNodeId: (oldId: string, newId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onUpdatePipelineMeta: (updater: (doc: PipelineDocument) => PipelineDocument) => void;
}

const QUICK_VARIABLES = [
  '{{user.first_name}}',
  '{{user.id}}',
  '{{event.text}}',
  '{{event.callback.data}}',
  '{{var.ticket.id}}',
];

export const NodeInspector: React.FC<NodeInspectorProps> = ({
  pipeline,
  selectedNodeId,
  issues,
  onUpdateNode,
  onRenameNodeId,
  onDeleteNode,
  onUpdatePipelineMeta,
}) => {
  const node = selectedNodeId
    ? pipeline.nodes.find((n) => n.id === selectedNodeId) ?? null
    : null;

  if (!node) {
    return (
      <aside className="w-[330px] bg-white border-r border-slate-200 flex flex-col overflow-y-auto shrink-0">
        <div className="p-4 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">تنظیمات کلی پایپ‌لاین</h2>
          <p className="text-xs text-slate-500 mt-1">
            برای ویرایش گره‌ها روی یکی از گره‌های بوم کلیک کنید.
          </p>
        </div>

        <div className="p-4 space-y-5 text-xs">
          <div>
            <label htmlFor="pi-project-name" className="block font-medium text-slate-700 mb-1.5">نام پروژه ربات</label>
            <input
              id="pi-project-name"
              type="text"
              value={pipeline.meta.name}
              onChange={(e) =>
                onUpdatePipelineMeta((doc) => ({
                  ...doc,
                  meta: { ...doc.meta, name: e.target.value },
                }))
              }
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>

          <div>
            <label htmlFor="pi-fallback" className="block font-medium text-slate-700 mb-1.5">گره پاسخ پیش‌فرض (Fallback)</label>
            <select
              id="pi-fallback"
              value={pipeline.settings.fallback_node ?? ''}
              onChange={(e) =>
                onUpdatePipelineMeta((doc) => ({
                  ...doc,
                  settings: { ...doc.settings, fallback_node: e.target.value || null },
                }))
              }
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            >
              <option value="">بدون گره پیش‌فرض</option>
              {pipeline.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label || n.id} ({n.id})
                </option>
              ))}
            </select>
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-3">
            <h3 className="font-semibold text-slate-800">محافظ‌های اجرایی Worker</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="pi-max-steps" className="block text-slate-600 mb-1">سقف گام در آپدیت</label>
                <input
                  id="pi-max-steps"
                  type="number"
                  min={1}
                  max={100}
                  value={pipeline.settings.max_steps_per_update}
                  onChange={(e) =>
                    onUpdatePipelineMeta((doc) => ({
                      ...doc,
                      settings: {
                        ...doc.settings,
                        max_steps_per_update: Math.max(1, Math.min(100, Number(e.target.value) || 20)),
                      },
                    }))
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono tabular-nums text-left"
                  dir="ltr"
                />
              </div>
              <div>
                <label htmlFor="pi-state-ttl" className="block text-slate-600 mb-1">اعتبار وضعیت (ثانیه)</label>
                <input
                  id="pi-state-ttl"
                  type="number"
                  min={60}
                  value={pipeline.settings.state_ttl_seconds}
                  onChange={(e) =>
                    onUpdatePipelineMeta((doc) => ({
                      ...doc,
                      settings: {
                        ...doc.settings,
                        state_ttl_seconds: Math.max(60, Number(e.target.value) || 86400),
                      },
                    }))
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono tabular-nums text-left"
                  dir="ltr"
                />
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-3">
            <h3 className="font-semibold text-slate-800">محدودیت نرخ سه‌سطحی تلگرام</h3>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor="pi-rl-chat" className="block text-slate-600 mb-1">چت/ثانیه</label>
                <input
                  id="pi-rl-chat"
                  type="number"
                  step={0.5}
                  min={0.5}
                  max={5}
                  value={pipeline.settings.rate_limit.per_chat_per_second}
                  onChange={(e) =>
                    onUpdatePipelineMeta((doc) => ({
                      ...doc,
                      settings: {
                        ...doc.settings,
                        rate_limit: {
                          ...doc.settings.rate_limit,
                          per_chat_per_second: Number(e.target.value) || 1,
                        },
                      },
                    }))
                  }
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono tabular-nums text-left"
                  dir="ltr"
                />
              </div>
              <div>
                <label htmlFor="pi-rl-group" className="block text-slate-600 mb-1">گروه/دقیقه</label>
                <input
                  id="pi-rl-group"
                  type="number"
                  min={1}
                  max={20}
                  value={pipeline.settings.rate_limit.per_group_per_minute}
                  onChange={(e) =>
                    onUpdatePipelineMeta((doc) => ({
                      ...doc,
                      settings: {
                        ...doc.settings,
                        rate_limit: {
                          ...doc.settings.rate_limit,
                          per_group_per_minute: Math.min(20, Number(e.target.value) || 20),
                        },
                      },
                    }))
                  }
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono tabular-nums text-left"
                  dir="ltr"
                />
              </div>
              <div>
                <label htmlFor="pi-rl-global" className="block text-slate-600 mb-1">کلی/ثانیه</label>
                <input
                  id="pi-rl-global"
                  type="number"
                  min={1}
                  max={30}
                  value={pipeline.settings.rate_limit.global_per_second}
                  onChange={(e) =>
                    onUpdatePipelineMeta((doc) => ({
                      ...doc,
                      settings: {
                        ...doc.settings,
                        rate_limit: {
                          ...doc.settings.rate_limit,
                          global_per_second: Math.min(30, Number(e.target.value) || 25),
                        },
                      },
                    }))
                  }
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono tabular-nums text-left"
                  dir="ltr"
                />
              </div>
            </div>
          </div>
        </div>
      </aside>
    );
  }

  const catalog = getCatalogEntry(node.type);
  const nodeIssues = issues.filter((i) => i.nodeId === node.id);
  const updateConfig = (patch: Record<string, unknown>) => {
    onUpdateNode(node.id, (n) => ({
      ...n,
      config: { ...n.config, ...patch },
    }));
  };

  const keyboard = (node.config.keyboard as KeyboardConfig | undefined) ?? {
    type: 'inline' as const,
    rows: [],
  };

  const addButtonRow = () => {
    const nextRows: InlineButton[][] = [
      ...keyboard.rows,
      [{ text: 'دکمه جدید', action: 'goto', target: pipeline.nodes[0]?.id || '' }],
    ];
    updateConfig({ keyboard: { ...keyboard, type: 'inline', rows: nextRows } });
  };

  const updateButton = (rowIdx: number, colIdx: number, patch: Partial<InlineButton>) => {
    const nextRows = keyboard.rows.map((row, r) =>
      r === rowIdx ? row.map((b, c) => (c === colIdx ? { ...b, ...patch } : b)) : row
    );
    updateConfig({ keyboard: { ...keyboard, rows: nextRows } });
  };

  const removeButton = (rowIdx: number, colIdx: number) => {
    const nextRows = keyboard.rows
      .map((row, r) => (r === rowIdx ? row.filter((_, c) => c !== colIdx) : row))
      .filter((row) => row.length > 0);
    updateConfig({ keyboard: { ...keyboard, rows: nextRows } });
  };

  const addButtonToRow = (rowIdx: number) => {
    const nextRows = keyboard.rows.map((row, r) =>
      r === rowIdx
        ? [...row, { text: 'گزینه', action: 'goto' as const, target: pipeline.nodes[0]?.id || '' }]
        : row
    );
    updateConfig({ keyboard: { ...keyboard, rows: nextRows } });
  };

  const switchCases = (Array.isArray(node.config.cases) ? node.config.cases : []) as SwitchCase[];
  const updateSwitchCases = (cases: SwitchCase[]) => updateConfig({ cases });

  return (
    <aside className="w-[340px] bg-white border-r border-slate-200 flex flex-col overflow-y-auto shrink-0">
      <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] text-slate-500">{catalog.titleFa}</div>
          <h2 className="text-sm font-semibold text-slate-900 truncate">
            {node.label || catalog.defaultLabel}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            if (
              !window.confirm(
                `گره «${node.label || node.id}» حذف شود؟ این کار قابل بازگشت نیست.`
              )
            )
              return;
            onDeleteNode(node.id);
          }}
          disabled={pipeline.nodes.length <= 1}
          className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors shrink-0 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-400"
          title={pipeline.nodes.length <= 1 ? 'حداقل یک گره باید روی بوم بماند' : 'حذف این گره'}
          aria-label="حذف گره"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Inline Validation Issues for Selected Node */}
      {nodeIssues.length > 0 && (
        <div className="p-3.5 bg-slate-50 border-b border-slate-200 space-y-2">
          {nodeIssues.map((iss) => (
            <div
              key={iss.id}
              className={`flex items-start gap-2 text-xs leading-relaxed ${
                iss.severity === 'error' ? 'text-red-700' : 'text-amber-800'
              }`}
            >
              {iss.severity === 'error' ? (
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              )}
              <span>{iss.message}</span>
            </div>
          ))}
        </div>
      )}

      <div className="p-4 space-y-4 text-xs">
        {/* Core Identity */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="ni-label" className="block font-medium text-slate-700 mb-1">عنوان گره</label>
            <input
              id="ni-label"
              type="text"
              value={node.label ?? ''}
              onChange={(e) => onUpdateNode(node.id, (n) => ({ ...n, label: e.target.value }))}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>
          <div>
            <label htmlFor="ni-id" className="block font-medium text-slate-700 mb-1">شناسه کوتاه (ID)</label>
            <input
              id="ni-id"
              type="text"
              defaultValue={node.id}
              key={node.id}
              onBlur={(e) => {
                const clean = e.target.value.trim();
                if (clean && clean !== node.id && /^[a-zA-Z0-9_-]+$/.test(clean)) {
                  onRenameNodeId(node.id, clean);
                }
              }}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-left text-slate-900 focus:outline-none focus:border-sky-600"
              dir="ltr"
            />
            <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
              طول goto:{node.id} = {utf8ByteLength(`goto:${node.id}`)} / 64 بایت
            </div>
          </div>
        </div>

        {/* Type-specific Configs */}
        {node.type === 'trigger.command' && (
          <div>
            <label htmlFor="ni-command" className="block font-medium text-slate-700 mb-1">دستور تلگرام</label>
            <input
              id="ni-command"
              type="text"
              value={String(node.config.command ?? '/start')}
              onChange={(e) => updateConfig({ command: e.target.value })}
              placeholder="/start"
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-left"
              dir="ltr"
            />
          </div>
        )}

        {node.type === 'trigger.message' && (
          <div className="space-y-3">
            <div>
              <label htmlFor="ni-match" className="block font-medium text-slate-700 mb-1">نوع تطابق پیام</label>
              <select
                id="ni-match"
                value={String(node.config.match ?? 'any')}
                onChange={(e) => updateConfig({ match: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                <option value="any">هر پیام متنی</option>
                <option value="contains">شامل کلیدواژه</option>
                <option value="exact">تطابق دقیق متن</option>
              </select>
            </div>
            {node.config.match !== 'any' && (
              <div>
                <label htmlFor="ni-pattern" className="block font-medium text-slate-700 mb-1">الگو یا کلیدواژه</label>
                <input
                  id="ni-pattern"
                  type="text"
                  value={String(node.config.pattern ?? '')}
                  onChange={(e) => updateConfig({ pattern: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
            )}
          </div>
        )}

        {node.type === 'trigger.callback' && (
          <div>
            <label htmlFor="ni-callback-prefix" className="block font-medium text-slate-700 mb-1">پیشوند callback_data</label>
            <input
              id="ni-callback-prefix"
              type="text"
              value={String(node.config.data_prefix ?? '')}
              onChange={(e) => updateConfig({ data_prefix: e.target.value })}
              placeholder="goto:"
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-left"
              dir="ltr"
            />
          </div>
        )}

        {(node.type === 'send.message' || node.type === 'send.edit') && (
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="ni-text" className="font-medium text-slate-700">متن پیام</label>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    String(node.config.text ?? '').length > PLATFORM_LIMITS.telegram.maxTextChars
                      ? 'text-red-600 font-semibold'
                      : 'text-slate-500'
                  }`}
                >
                  {String(node.config.text ?? '').length} / 4096
                </span>
              </div>
              <textarea
                id="ni-text"
                rows={4}
                value={String(node.config.text ?? '')}
                onChange={(e) => updateConfig({ text: e.target.value })}
                className="w-full p-2.5 border border-slate-300 rounded-lg text-slate-900 leading-relaxed focus:outline-none focus:border-sky-600"
              />
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {QUICK_VARIABLES.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updateConfig({ text: `${String(node.config.text ?? '')} ${v}` })}
                    className="px-1.5 py-0.5 text-[11px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition-colors"
                    dir="ltr"
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>

            {/* Inline Keyboard Builder */}
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-700">دکمه‌های شیشه‌ای (Inline)</span>
                <button
                  type="button"
                  onClick={addButtonRow}
                  className="inline-flex items-center gap-1 text-sky-700 hover:text-sky-800 font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>ردیف جدید</span>
                </button>
              </div>

              {keyboard.rows.length === 0 ? (
                <p className="text-slate-500">دکمه‌ای تعریف نشده است.</p>
              ) : (
                <div className="space-y-2.5">
                  {keyboard.rows.map((row, rIdx) => (
                    <div key={rIdx} className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span>ردیف {rIdx + 1}</span>
                        <button
                          type="button"
                          onClick={() => addButtonToRow(rIdx)}
                          className="text-sky-700 hover:underline"
                        >
                          + افزودن دکمه کنار آن
                        </button>
                      </div>
                      {row.map((btn, cIdx) => {
                        const cbBytes = utf8ByteLength(`goto:${btn.target ?? ''}`);
                        return (
                          <div key={cIdx} className="space-y-1.5 pt-1.5 border-t border-slate-200 first:border-t-0 first:pt-0">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                aria-label="متن دکمه"
                                value={btn.text}
                                onChange={(e) => updateButton(rIdx, cIdx, { text: e.target.value })}
                                placeholder="متن دکمه"
                                className="flex-1 px-2 py-1 bg-white border border-slate-300 rounded text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => removeButton(rIdx, cIdx)}
                                className="p-1 text-slate-400 hover:text-red-600"
                                aria-label="حذف دکمه"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <select
                                aria-label="نوع عملکرد دکمه"
                                value={btn.action}
                                onChange={(e) =>
                                  updateButton(rIdx, cIdx, {
                                    action: e.target.value as 'goto' | 'url',
                                  })
                                }
                                className="px-2 py-1 bg-white border border-slate-300 rounded text-[11px]"
                              >
                                <option value="goto">رفتن به گره</option>
                                <option value="url">لینک بیرونی</option>
                              </select>
                              {btn.action === 'goto' ? (
                                <select
                                  aria-label="گره مقصد دکمه"
                                  value={btn.target ?? ''}
                                  onChange={(e) => updateButton(rIdx, cIdx, { target: e.target.value })}
                                  className="flex-1 px-2 py-1 bg-white border border-slate-300 rounded text-[11px]"
                                >
                                  <option value="">انتخاب گره مقصد...</option>
                                  {pipeline.nodes.map((targetNode) => (
                                    <option key={targetNode.id} value={targetNode.id}>
                                      {targetNode.label || targetNode.id} ({targetNode.id})
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type="url"
                                  aria-label="نشانی لینک دکمه"
                                  value={btn.url ?? ''}
                                  onChange={(e) => updateButton(rIdx, cIdx, { url: e.target.value })}
                                  placeholder="https://example.com"
                                  className="flex-1 px-2 py-1 bg-white border border-slate-300 rounded font-mono text-[11px] text-left"
                                  dir="ltr"
                                />
                              )}
                            </div>
                            {btn.action === 'goto' && (
                              <div
                                className={`text-[11px] font-mono tabular-nums ${
                                  cbBytes > 64 ? 'text-red-600 font-semibold' : 'text-slate-500'
                                }`}
                                dir="ltr"
                              >
                                callback_data: goto:{btn.target || '—'} ({cbBytes}/64 bytes)
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {node.type === 'ask.input' && (
          <div className="space-y-3">
            <div>
              <label htmlFor="ni-prompt" className="block font-medium text-slate-700 mb-1">متن پرسش از کاربر</label>
              <textarea
                id="ni-prompt"
                rows={3}
                value={String(node.config.prompt ?? '')}
                onChange={(e) => updateConfig({ prompt: e.target.value })}
                className="w-full p-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="ni-save-as" className="block font-medium text-slate-700 mb-1">نام متغیر ذخیره پاسخ (var.*)</label>
              <input
                id="ni-save-as"
                type="text"
                value={String(node.config.save_as ?? 'user_reply')}
                onChange={(e) => updateConfig({ save_as: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-left"
                dir="ltr"
              />
            </div>
          </div>
        )}

        {node.type === 'logic.switch' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">شاخه‌های شرطی (DSL امن)</span>
              <button
                type="button"
                onClick={() =>
                  updateSwitchCases([
                    ...switchCases,
                    { label: 'شرط جدید', when: "event.text contains 'سلام'", to: '' },
                  ])
                }
                className="inline-flex items-center gap-1 text-sky-700 hover:text-sky-800 font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن شرط</span>
              </button>
            </div>
            {switchCases.map((c, idx) => {
              const syntax = validateConditionSyntax(c.when);
              return (
                <div key={idx} className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      aria-label="برچسب شاخه"
                      value={c.label ?? ''}
                      onChange={(e) =>
                        updateSwitchCases(
                          switchCases.map((item, i) =>
                            i === idx ? { ...item, label: e.target.value } : item
                          )
                        )
                      }
                      placeholder="برچسب شاخه"
                      className="flex-1 px-2 py-1 bg-white border border-slate-300 rounded text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => updateSwitchCases(switchCases.filter((_, i) => i !== idx))}
                      className="p-1 text-slate-400 hover:text-red-600"
                      aria-label="حذف شرط"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    aria-label="شرط شاخه (DSL)"
                    value={c.when}
                    onChange={(e) =>
                      updateSwitchCases(
                        switchCases.map((item, i) =>
                          i === idx ? { ...item, when: e.target.value } : item
                        )
                      )
                    }
                    className={`w-full px-2 py-1 bg-white border rounded font-mono text-[11px] text-left ${
                      syntax.valid ? 'border-slate-300' : 'border-red-400'
                    }`}
                    dir="ltr"
                  />
                  {!syntax.valid && <div className="text-[11px] text-red-600">{syntax.error}</div>}
                  <select
                    aria-label="گره مقصد شرط"
                    value={c.to}
                    onChange={(e) =>
                      updateSwitchCases(
                        switchCases.map((item, i) =>
                          i === idx ? { ...item, to: e.target.value } : item
                        )
                      )
                    }
                    className="w-full px-2 py-1 bg-white border border-slate-300 rounded text-xs"
                  >
                    <option value="">انتخاب گره مقصد...</option>
                    {pipeline.nodes
                      .filter((n) => n.id !== node.id)
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.label || n.id} ({n.id})
                        </option>
                      ))}
                  </select>
                </div>
              );
            })}
          </div>
        )}

        {node.type === 'http.request' && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor="ni-method" className="block font-medium text-slate-700 mb-1">متد</label>
                <select
                  id="ni-method"
                  value={String(node.config.method ?? 'POST')}
                  onChange={(e) => updateConfig({ method: e.target.value })}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                  dir="ltr"
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                  <option value="PATCH">PATCH</option>
                  <option value="DELETE">DELETE</option>
                </select>
              </div>
              <div className="col-span-2">
                <label htmlFor="ni-http-save-as" className="block font-medium text-slate-700 mb-1">ذخیره پاسخ در (var.*)</label>
                <input
                  id="ni-http-save-as"
                  type="text"
                  value={String(node.config.save_as ?? 'api_res')}
                  onChange={(e) => updateConfig({ save_as: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-left"
                  dir="ltr"
                />
              </div>
            </div>
            <div>
              <label htmlFor="ni-url" className="block font-medium text-slate-700 mb-1">نشانی وب‌سرویس (URL)</label>
              <input
                id="ni-url"
                type="url"
                value={String(node.config.url ?? '')}
                onChange={(e) => updateConfig({ url: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-left"
                dir="ltr"
              />
              {(() => {
                const safety = checkUrlSafety(String(node.config.url ?? ''));
                return safety.safe ? (
                  <div className="mt-1 flex items-center gap-1 text-[11px] text-emerald-700">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>بررسی محافظ SSRF: مجاز (غیرمحلی)</span>
                  </div>
                ) : (
                  <div className="mt-1 flex items-center gap-1 text-[11px] text-red-600">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>{safety.reason}</span>
                  </div>
                );
              })()}
            </div>
            <div>
              <label htmlFor="ni-mock" className="block font-medium text-slate-700 mb-1">پاسخ آزمایشی برای شبیه‌ساز (JSON)</label>
              <textarea
                id="ni-mock"
                rows={3}
                defaultValue={JSON.stringify(node.config.mock_response ?? { ok: true }, null, 2)}
                key={`${node.id}-mock`}
                onBlur={(e) => {
                  try {
                    const parsed = JSON.parse(e.target.value);
                    updateConfig({ mock_response: parsed });
                  } catch {
                    // keep previous valid JSON
                  }
                }}
                className="w-full p-2 border border-slate-300 rounded-lg font-mono text-[11px] text-left"
                dir="ltr"
              />
            </div>
          </div>
        )}

        {(node.type === 'transform.set' || node.type === 'state.set') && (
          <div className="space-y-3">
            <div>
              <label htmlFor="ni-key" className="block font-medium text-slate-700 mb-1">نام کلید</label>
              <input
                id="ni-key"
                type="text"
                value={String(node.config.key ?? '')}
                onChange={(e) => updateConfig({ key: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-left"
                dir="ltr"
              />
            </div>
            <div>
              <label htmlFor="ni-value" className="block font-medium text-slate-700 mb-1">مقدار (پشتیبانی از {'{{...}}'})</label>
              <input
                id="ni-value"
                type="text"
                value={String(node.config.value ?? '')}
                onChange={(e) => updateConfig({ value: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        )}

        {node.type === 'logic.delay' && (
          <div>
            <label htmlFor="ni-delay" className="block font-medium text-slate-700 mb-1">مدت تأخیر (میلی‌ثانیه)</label>
            <input
              id="ni-delay"
              type="number"
              min={0}
              max={5000}
              step={100}
              value={Number(node.config.ms ?? 500)}
              onChange={(e) => updateConfig({ ms: Number(e.target.value) || 0 })}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-left tabular-nums"
              dir="ltr"
            />
          </div>
        )}

        {/* Next Node Connection */}
        {node.type !== 'end' && (
          <div className="pt-3 border-t border-slate-100">
            <label htmlFor="ni-next" className="block font-medium text-slate-700 mb-1">{node.type === 'logic.switch' ? 'گره پیش‌فرض (در صورت عدم تطابق)' : 'گره بعدی (next)'}</label>
            <select
              id="ni-next"
              value={node.next ?? ''}
              onChange={(e) =>
                onUpdateNode(node.id, (n) => ({ ...n, next: e.target.value || null }))
              }
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              <option value="">پایان (null)</option>
              {pipeline.nodes
                .filter((n) => n.id !== node.id)
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label || n.id} ({n.id})
                  </option>
                ))}
            </select>
          </div>
        )}
      </div>
    </aside>
  );
};
