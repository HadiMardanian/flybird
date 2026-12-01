import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { PipelineNode, getCatalogEntry } from '../core/schema';
import { getNodeParameterDetails } from '../core/nodeParameterSpecs';
import { ValidationIssue } from '../core/validator';

export interface RelativeAnchorRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface NodeSmartTooltipProps {
  node: PipelineNode;
  issues: ValidationIssue[];
  nodeLabelMap: Map<string, string>;
  isFallback?: boolean;
  anchorRect: RelativeAnchorRect;
  containerSize: { width: number; height: number };
}

type Placement = 'top' | 'bottom' | 'left' | 'right';

const TOOLTIP_WIDTH = 328;
const MARGIN = 12;
const GAP = 10;

export const NodeSmartTooltip: React.FC<NodeSmartTooltipProps> = ({
  node,
  issues,
  nodeLabelMap,
  isFallback,
  anchorRect,
  containerSize,
}) => {
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{
    left: number;
    top: number;
    placement: Placement;
    ready: boolean;
  }>({ left: 0, top: 0, placement: 'top', ready: false });

  const catalog = getCatalogEntry(node.type);
  const params = useMemo(
    () => getNodeParameterDetails(node, nodeLabelMap),
    [node, nodeLabelMap]
  );

  const errorIssues = issues.filter((i) => i.severity === 'error');
  const warningIssues = issues.filter((i) => i.severity === 'warning');

  useLayoutEffect(() => {
    const el = tooltipRef.current;
    if (!el) return;

    const tipWidth = el.offsetWidth || TOOLTIP_WIDTH;
    const tipHeight = el.offsetHeight || 220;
    const { width: cw, height: ch } = containerSize;

    const centerX = anchorRect.left + anchorRect.width / 2;
    const centerY = anchorRect.top + anchorRect.height / 2;

    const spaceTop = anchorRect.top - MARGIN;
    const spaceBottom = ch - (anchorRect.top + anchorRect.height) - MARGIN;
    const spaceRight = cw - (anchorRect.left + anchorRect.width) - MARGIN;
    const spaceLeft = anchorRect.left - MARGIN;

    let placement: Placement = 'top';
    let left = centerX - tipWidth / 2;
    let top = anchorRect.top - tipHeight - GAP;

    if (spaceTop >= tipHeight + GAP) {
      placement = 'top';
      top = anchorRect.top - tipHeight - GAP;
      left = centerX - tipWidth / 2;
    } else if (spaceBottom >= tipHeight + GAP) {
      placement = 'bottom';
      top = anchorRect.top + anchorRect.height + GAP;
      left = centerX - tipWidth / 2;
    } else if (spaceRight >= tipWidth + GAP) {
      placement = 'right';
      left = anchorRect.left + anchorRect.width + GAP;
      top = centerY - tipHeight / 2;
    } else if (spaceLeft >= tipWidth + GAP) {
      placement = 'left';
      left = anchorRect.left - tipWidth - GAP;
      top = centerY - tipHeight / 2;
    } else {
      // Fallback: place on whichever vertical side has more room and clamp tightly
      placement = spaceBottom >= spaceTop ? 'bottom' : 'top';
      top =
        placement === 'bottom'
          ? anchorRect.top + anchorRect.height + GAP
          : anchorRect.top - tipHeight - GAP;
      left = centerX - tipWidth / 2;
    }

    // Clamp cleanly within visible canvas bounds
    const clampedLeft = Math.max(MARGIN, Math.min(cw - tipWidth - MARGIN, left));
    const clampedTop = Math.max(MARGIN, Math.min(ch - tipHeight - MARGIN, top));

    setCoords({
      left: Math.round(clampedLeft),
      top: Math.round(clampedTop),
      placement,
      ready: true,
    });
  }, [anchorRect, containerSize, node.id, params.length, issues.length]);

  const initialShift =
    coords.placement === 'top'
      ? 'translateY(4px)'
      : coords.placement === 'bottom'
        ? 'translateY(-4px)'
        : coords.placement === 'left'
          ? 'translateX(4px)'
          : 'translateX(-4px)';

  return (
    <div
      ref={tooltipRef}
      role="tooltip"
      dir="rtl"
      style={{
        left: coords.left,
        top: coords.top,
        width: TOOLTIP_WIDTH,
        opacity: coords.ready ? 1 : 0,
        transform: coords.ready ? 'translate3d(0, 0, 0)' : initialShift,
        transition: 'opacity 150ms cubic-bezier(0.16, 1, 0.3, 1), transform 150ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
      className="pointer-events-none absolute z-40 bg-[#12151d] border border-white/10 rounded-xl shadow-2xl shadow-black/50 overflow-hidden"
    >
      {/* Header: Title + Unboxed Metadata */}
      <div className="px-4 py-3 bg-white/[0.03] border-b border-white/[0.07] space-y-1">
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-medium text-slate-300 truncate">{catalog.titleFa}</span>
            {isFallback && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300 font-medium">گره جایگزین</span>
              </>
            )}
          </div>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0" dir="ltr">
            {node.id}
          </span>
        </div>
        <div className="text-sm font-semibold text-white leading-snug truncate">
          {node.label || catalog.defaultLabel}
        </div>
        <p className="text-[11px] text-slate-500 leading-relaxed">{catalog.subtitle}</p>
      </div>

      {/* Parameter Specifications & Current Values */}
      <div className="px-4 py-3 divide-y divide-white/[0.06]">
        {params.map((param) => (
          <div key={param.key} className="py-2 first:pt-0 last:pb-0 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-xs font-semibold text-slate-200 truncate">
                  {param.labelFa}
                </span>
                <span className="font-mono text-[11px] text-slate-500 shrink-0" dir="ltr">
                  {param.key}
                </span>
              </div>
              {param.meta && (
                <span
                  className={`font-mono text-[11px] tabular-nums shrink-0 ${
                    param.status === 'error'
                      ? 'text-red-300 font-semibold'
                      : param.status === 'warning'
                        ? 'text-amber-300 font-semibold'
                        : 'text-slate-500'
                  }`}
                >
                  {param.meta}
                </span>
              )}
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">{param.descriptionFa}</p>

            <div
              className={`text-xs leading-relaxed break-words ${
                param.isUnset
                  ? 'text-slate-500 italic'
                  : param.status === 'error'
                    ? 'text-red-300 font-medium'
                    : param.status === 'warning'
                      ? 'text-amber-300 font-medium'
                      : 'text-slate-200'
              } ${param.isMono ? 'font-mono text-[11px] text-left bg-white/[0.04] px-2 py-1 rounded border border-white/10' : ''}`}
              dir={param.isMono ? 'ltr' : 'rtl'}
            >
              {param.value}
            </div>
          </div>
        ))}
      </div>

      {/* Validation Status Footer */}
      <div className="px-4 py-2.5 bg-white/[0.02] border-t border-white/[0.07] space-y-1.5">
        {errorIssues.length === 0 && warningIssues.length === 0 ? (
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>پیکربندی گره معتبر و آماده استقرار است.</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            {errorIssues.slice(0, 2).map((iss) => (
              <div key={iss.id} className="flex items-start gap-1.5 text-[11px] text-red-300 leading-snug">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{iss.message}</span>
              </div>
            ))}
            {warningIssues.slice(0, 2).map((iss) => (
              <div key={iss.id} className="flex items-start gap-1.5 text-[11px] text-amber-300 leading-snug">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{iss.message}</span>
              </div>
            ))}
            {errorIssues.length + warningIssues.length > 4 && (
              <div className="text-[11px] text-slate-500 tabular-nums">
                + {errorIssues.length + warningIssues.length - 4} مورد دیگر در گزارش اعتبارسنجی
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
