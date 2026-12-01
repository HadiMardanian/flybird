import React from 'react';
import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import { AlertCircle, AlertTriangle, Globe, MessageSquare, GitBranch, Zap, Database, HelpCircle, Clock, Square, Edit3, Sliders } from 'lucide-react';
import { KeyboardConfig, PipelineNode, SwitchCase, getCatalogEntry } from '../core/schema';
import { ValidationIssue } from '../core/validator';

export interface FlowNodeData extends Record<string, unknown> {
  pipelineNode: PipelineNode;
  issues: ValidationIssue[];
  isFallback?: boolean;
  isHighlighted?: boolean;
}

export type FlowNodeType = Node<FlowNodeData, 'pipelineNode'>;

function getNodeIcon(type: PipelineNode['type']) {
  switch (type) {
    case 'trigger.command':
    case 'trigger.message':
    case 'trigger.callback':
      return Zap;
    case 'send.message':
      return MessageSquare;
    case 'send.edit':
      return Edit3;
    case 'ask.input':
      return HelpCircle;
    case 'logic.switch':
      return GitBranch;
    case 'http.request':
      return Globe;
    case 'state.set':
      return Database;
    case 'transform.set':
      return Sliders;
    case 'logic.delay':
      return Clock;
    case 'end':
    default:
      return Square;
  }
}

function renderSummary(node: PipelineNode): string {
  const cfg = node.config;
  switch (node.type) {
    case 'trigger.command':
      return `دستور ${String(cfg.command || '/start')}`;
    case 'trigger.message':
      return cfg.match === 'any'
        ? 'دریافت هر پیام متنی'
        : `تطابق ${String(cfg.match)}: ${String(cfg.pattern || '—')}`;
    case 'trigger.callback':
      return `پیشوند داده: ${String(cfg.data_prefix || 'همه دکمه‌ها')}`;
    case 'send.message':
    case 'send.edit': {
      const txt = String(cfg.text || '').replace(/\s+/g, ' ').trim();
      return txt.length > 68 ? `${txt.slice(0, 68)}…` : txt || 'بدون متن';
    }
    case 'ask.input':
      return `ذخیره پاسخ در var.${String(cfg.save_as || 'user_reply')}`;
    case 'logic.switch': {
      const cases = Array.isArray(cfg.cases) ? (cfg.cases as SwitchCase[]) : [];
      return `${cases.length} مسیر شرطی فعال`;
    }
    case 'http.request':
      return `${String(cfg.method || 'GET')} ${String(cfg.url || '—')}`;
    case 'transform.set':
      return `var.${String(cfg.key || 'val')} ← ${String(cfg.value || '')}`;
    case 'state.set':
      return `D1[${String(cfg.key || 'key')}] ← ${String(cfg.value || '')}`;
    case 'logic.delay':
      return `مکث ${Number(cfg.ms || 0)} میلی‌ثانیه`;
    case 'end':
      return 'پایان پردازش آپدیت';
    default:
      return '';
  }
}

export const FlowNodeCard: React.FC<NodeProps<FlowNodeType>> = React.memo(({ data, selected }) => {
  const { pipelineNode, issues, isFallback, isHighlighted } = data;
  const catalog = getCatalogEntry(pipelineNode.type);
  const Icon = getNodeIcon(pipelineNode.type);
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;
  const keyboard = pipelineNode.config.keyboard as KeyboardConfig | undefined;
  const inlineButtons =
    keyboard?.type === 'inline'
      ? keyboard.rows.flatMap((row) => row.map((b) => b.text)).slice(0, 3)
      : [];

  const borderClass =
    errorCount > 0
      ? 'border-red-500/60 ring-1 ring-red-500/20'
      : selected || isHighlighted
        ? 'border-sky-400/70 ring-2 ring-sky-400/20'
        : 'border-white/[0.09] hover:border-white/[0.2]';

  const isTrigger = pipelineNode.type.startsWith('trigger.');

  return (
    <div
      className={`w-[244px] bg-[#12151d] rounded-xl border ${borderClass} transition-all duration-200 shadow-[0_2px_8px_rgba(0,0,0,0.35)] hover:shadow-[0_4px_16px_rgba(0,0,0,0.45)]`}
    >
      {!isTrigger && (
        <Handle
          type="target"
          position={Position.Left}
          className="!-left-1.5"
          aria-label="ورودی گره"
        />
      )}

      <div className="p-3.5 space-y-2">
        {/* Metadata row */}
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
          <div className="flex items-center gap-1.5 min-w-0">
            <Icon className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
            <span className="truncate font-medium">{catalog.titleFa}</span>
            {isFallback && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300 font-medium">جایگزین</span>
              </>
            )}
          </div>
          <span className="font-mono text-[10px] text-slate-500 shrink-0 tabular-nums" dir="ltr">
            {pipelineNode.id}
          </span>
        </div>

        {/* Node Title */}
        <div className="text-sm font-semibold text-slate-50 leading-snug truncate">
          {pipelineNode.label || catalog.defaultLabel}
        </div>

        {/* Config excerpt */}
        <p
          className="text-xs text-slate-400 leading-relaxed line-clamp-2"
          dir={pipelineNode.type === 'http.request' ? 'ltr' : 'rtl'}
        >
          {renderSummary(pipelineNode)}
        </p>

        {/* Inline buttons preview */}
        {inlineButtons.length > 0 && (
          <div className="pt-1.5 border-t border-white/[0.06] flex flex-wrap gap-1.5 text-[11px] text-sky-300">
            {inlineButtons.map((btnText, idx) => (
              <span
                key={idx}
                className="truncate max-w-[100px] bg-white/[0.05] border border-white/[0.1] rounded px-1.5 py-0.5"
              >
                {btnText}
              </span>
            ))}
          </div>
        )}

        {/* Validation footer */}
        {(errorCount > 0 || warnCount > 0) && (
          <div className="pt-1.5 border-t border-white/[0.06] flex items-center gap-3 text-[11px] font-medium">
            {errorCount > 0 && (
              <span className="inline-flex items-center gap-1 text-red-400">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">{errorCount} خطا</span>
              </span>
            )}
            {warnCount > 0 && (
              <span className="inline-flex items-center gap-1 text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">{warnCount} هشدار</span>
              </span>
            )}
          </div>
        )}
      </div>

      {pipelineNode.type !== 'end' && (
        <Handle
          type="source"
          position={Position.Right}
          className="!-right-1.5"
          aria-label="خروجی گره"
        />
      )}
    </div>
  );
});
FlowNodeCard.displayName = 'FlowNodeCard';
