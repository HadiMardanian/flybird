import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  MarkerType,
  type Edge,
  type Connection,
  type OnNodesChange,
  BackgroundVariant,
} from '@xyflow/react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  History,
  Info,
  LayoutGrid,
  Map as MapIcon,
  Plus,
  RotateCcw,
  Save,
  ChevronDown,
  ChevronUp,
  Layers,
} from 'lucide-react';
import {
  KeyboardConfig,
  NODE_CATALOG,
  NodeCategory,
  NodeType,
  PipelineDocument,
  PipelineNode,
  SwitchCase,
  getCatalogEntry,
} from '../core/schema';
import { PERSIAN_TEMPLATES } from '../core/templates';
import { ValidationReport } from '../core/validator';
import { FlowNodeCard, type FlowNodeType } from './FlowNodeCard';
import { NodeInspector } from './NodeInspector';
import { NodeSmartTooltip, type RelativeAnchorRect } from './NodeSmartTooltip';

const TOOLTIP_PREF_KEY = 'teleflow_node_tooltips_v1';
const MINIMAP_PREF_KEY = 'teleflow_minimap_visible_v1';
const HOVER_DELAY_MS = 240;

export interface PipelineSnapshot {
  version: number;
  hash: string;
  savedAt: string;
  note: string;
  pipeline: PipelineDocument;
}

interface StudioViewProps {
  pipeline: PipelineDocument;
  validation: ValidationReport;
  snapshots: PipelineSnapshot[];
  onChangePipeline: (next: PipelineDocument) => void;
  onSaveSnapshot: (note?: string) => void;
  onRestoreSnapshot: (version: number) => void;
  onLoadTemplate: (templateId: string) => void;
}

const nodeTypes = {
  pipelineNode: FlowNodeCard,
};

const FIT_VIEW_OPTIONS = { padding: 0.22 };
const PRO_OPTIONS = { hideAttribution: true };

const CATEGORY_ORDER: { key: NodeCategory; label: string }[] = [
  { key: 'trigger', label: 'شروع‌کننده‌ها' },
  { key: 'messaging', label: 'پیام‌رسانی و منو' },
  { key: 'logic', label: 'منطق، شرط و وضعیت' },
  { key: 'integration', label: 'یکپارچه‌سازی' },
];

export const StudioView: React.FC<StudioViewProps> = ({
  pipeline,
  validation,
  snapshots,
  onChangePipeline,
  onSaveSnapshot,
  onRestoreSnapshot,
  onLoadTemplate,
}) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    pipeline.nodes[1]?.id ?? pipeline.nodes[0]?.id ?? null
  );
  const [showValidationDrawer, setShowValidationDrawer] = useState(false);
  const [showHistoryPopover, setShowHistoryPopover] = useState(false);
  const [showTemplatesPopover, setShowTemplatesPopover] = useState(false);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [tooltipsEnabled, setTooltipsEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(TOOLTIP_PREF_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [showMiniMap, setShowMiniMap] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(MINIMAP_PREF_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [hoveredTooltip, setHoveredTooltip] = useState<{
    nodeId: string;
    anchorRect: RelativeAnchorRect;
    containerSize: { width: number; height: number };
  } | null>(null);

  const canvasWrapperRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const templatesPopoverRef = useRef<HTMLDivElement | null>(null);
  const historyPopoverRef = useRef<HTMLDivElement | null>(null);

  const clearHoverTooltip = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoveredTooltip(null);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(TOOLTIP_PREF_KEY, String(tooltipsEnabled));
    } catch {
      // ignore storage errors
    }
    if (!tooltipsEnabled) {
      clearHoverTooltip();
    }
  }, [tooltipsEnabled, clearHoverTooltip]);

  useEffect(() => {
    try {
      localStorage.setItem(MINIMAP_PREF_KEY, String(showMiniMap));
    } catch {
      // ignore storage errors
    }
  }, [showMiniMap]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'KeyM' || e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setShowMiniMap((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  // Popovers close on Escape and on any click outside their trigger/panel.
  const popoverOpen = showTemplatesPopover || showHistoryPopover;

  useEffect(() => {
    if (!popoverOpen) return;
    const closeAll = () => {
      setShowTemplatesPopover(false);
      setShowHistoryPopover(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAll();
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (templatesPopoverRef.current?.contains(target) || historyPopoverRef.current?.contains(target)) {
        return;
      }
      closeAll();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [popoverOpen]);

  const nodeLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of pipeline.nodes) {
      map.set(n.id, n.label || getCatalogEntry(n.type).defaultLabel);
    }
    return map;
  }, [pipeline.nodes]);

  const buildTooltipAnchor = useCallback((nodeId: string, targetEl: HTMLElement) => {
    const container = canvasWrapperRef.current;
    if (!container) return null;
    const containerRect = container.getBoundingClientRect();
    const nodeRect = targetEl.getBoundingClientRect();
    const anchorRect: RelativeAnchorRect = {
      left: nodeRect.left - containerRect.left,
      top: nodeRect.top - containerRect.top,
      width: nodeRect.width,
      height: nodeRect.height,
    };
    return {
      nodeId,
      anchorRect,
      containerSize: { width: containerRect.width, height: containerRect.height },
    };
  }, []);

  const handleNodeMouseEnter = useCallback(
    (evt: React.MouseEvent, node: FlowNodeType) => {
      if (!tooltipsEnabled) return;
      const anchor = buildTooltipAnchor(node.id, evt.currentTarget as HTMLElement);
      if (!anchor) return;

      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }

      hoverTimerRef.current = window.setTimeout(() => {
        setHoveredTooltip(anchor);
        hoverTimerRef.current = null;
      }, HOVER_DELAY_MS);
    },
    [buildTooltipAnchor, tooltipsEnabled]
  );

  // Keyboard parity: tabbing to a node shows the same tooltip as hovering it.
  const handleNodeFocus = useCallback(
    (evt: React.FocusEvent<HTMLDivElement>) => {
      if (!tooltipsEnabled) return;
      const nodeEl = (evt.target as Element).closest('.react-flow__node') as HTMLElement | null;
      const nodeId = nodeEl?.dataset.id;
      if (!nodeEl || !nodeId) return;
      const anchor = buildTooltipAnchor(nodeId, nodeEl);
      if (anchor) setHoveredTooltip(anchor);
    },
    [buildTooltipAnchor, tooltipsEnabled]
  );

  const handleNodeBlur = useCallback(
    (evt: React.FocusEvent<HTMLDivElement>) => {
      const next = evt.relatedTarget;
      if (next instanceof Element && next.closest('.react-flow__node')) return;
      clearHoverTooltip();
    },
    [clearHoverTooltip]
  );

  const hoveredPipelineNode = useMemo(() => {
    if (!hoveredTooltip) return null;
    return pipeline.nodes.find((n) => n.id === hoveredTooltip.nodeId) ?? null;
  }, [hoveredTooltip, pipeline.nodes]);

  const flowNodes: FlowNodeType[] = useMemo(() => {
    return pipeline.nodes.map((node, index) => ({
      id: node.id,
      type: 'pipelineNode',
      position: node.ui ?? { x: 60 + (index % 4) * 300, y: 80 + Math.floor(index / 4) * 180 },
      selected: node.id === selectedNodeId,
      data: {
        pipelineNode: node,
        issues: validation.issues.filter((iss) => iss.nodeId === node.id),
        isFallback: pipeline.settings.fallback_node === node.id,
      },
    }));
  }, [pipeline.nodes, pipeline.settings.fallback_node, selectedNodeId, validation.issues]);

  const flowEdges: Edge[] = useMemo(() => {
    const edges: Edge[] = [];
    const nodeIds = new Set(pipeline.nodes.map((n) => n.id));

    for (const node of pipeline.nodes) {
      if (node.next && nodeIds.has(node.next)) {
        edges.push({
          id: `e_next_${node.id}_${node.next}`,
          source: node.id,
          target: node.next,
          type: 'smoothstep',
          animated: node.type.startsWith('trigger.'),
          label: node.type === 'logic.switch' ? 'پیش‌فرض' : undefined,
          style: { stroke: '#64748b', strokeWidth: 1.75 },
          markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b', width: 16, height: 16 },
        });
      }

      if (node.type === 'logic.switch' && Array.isArray(node.config.cases)) {
        (node.config.cases as SwitchCase[]).forEach((c, idx) => {
          if (c.to && nodeIds.has(c.to)) {
            edges.push({
              id: `e_case_${node.id}_${idx}_${c.to}`,
              source: node.id,
              target: c.to,
              type: 'smoothstep',
              label: c.label || `شرط ${idx + 1}`,
              labelStyle: { fontSize: 11, fill: '#0369a1', fontFamily: 'Vazirmatn' },
              labelBgStyle: { fill: '#f0f9ff', stroke: '#bae6fd' },
              style: { stroke: '#0284c7', strokeWidth: 1.75 },
              markerEnd: { type: MarkerType.ArrowClosed, color: '#0284c7', width: 16, height: 16 },
            });
          }
        });
      }

      const kb = node.config.keyboard as KeyboardConfig | undefined;
      if (kb?.type === 'inline' && Array.isArray(kb.rows)) {
        kb.rows.forEach((row, rIdx) => {
          row.forEach((btn, cIdx) => {
            if (btn.action === 'goto' && btn.target && nodeIds.has(btn.target)) {
              edges.push({
                id: `e_btn_${node.id}_${rIdx}_${cIdx}_${btn.target}`,
                source: node.id,
                target: btn.target,
                type: 'smoothstep',
                style: { stroke: '#94a3b8', strokeWidth: 1.25, strokeDasharray: '4 4' },
                markerEnd: { type: MarkerType.ArrowClosed, color: '#94a3b8', width: 14, height: 14 },
              });
            }
          });
        });
      }
    }
    return edges;
  }, [pipeline.nodes]);

  const handleNodesChange: OnNodesChange<FlowNodeType> = useCallback(
    (changes) => {
      const posUpdates = new Map<string, { x: number; y: number }>();
      for (const ch of changes) {
        if (ch.type === 'position' && ch.position) {
          posUpdates.set(ch.id, {
            x: Math.round(ch.position.x),
            y: Math.round(ch.position.y),
          });
        }
      }
      if (posUpdates.size === 0) return;

      onChangePipeline({
        ...pipeline,
        nodes: pipeline.nodes.map((n) =>
          posUpdates.has(n.id) ? { ...n, ui: posUpdates.get(n.id)! } : n
        ),
      });
    },
    [onChangePipeline, pipeline]
  );

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return;
      onChangePipeline({
        ...pipeline,
        nodes: pipeline.nodes.map((n) => {
          if (n.id !== conn.source) return n;
          if (n.type === 'logic.switch') {
            const existing = Array.isArray(n.config.cases) ? (n.config.cases as SwitchCase[]) : [];
            return {
              ...n,
              config: {
                ...n.config,
                cases: [
                  ...existing,
                  {
                    label: `مسیر ${existing.length + 1}`,
                    when: `event.callback.data == 'goto:${conn.target}'`,
                    to: conn.target!,
                  },
                ],
              },
            };
          }
          return { ...n, next: conn.target! };
        }),
      });
    },
    [onChangePipeline, pipeline]
  );

  const handleAddNode = (type: NodeType) => {
    const entry = getCatalogEntry(type);
    const existingIds = new Set(pipeline.nodes.map((n) => n.id));
    let seq = pipeline.nodes.length + 1;
    let newId = `n_${seq}`;
    while (existingIds.has(newId)) {
      seq++;
      newId = `n_${seq}`;
    }

    const lastNode = pipeline.nodes[pipeline.nodes.length - 1];
    const basePos = lastNode?.ui ?? { x: 120, y: 120 };
    const newNode: PipelineNode = {
      id: newId,
      type,
      label: entry.defaultLabel,
      config: structuredClone(entry.defaultConfig),
      next: null,
      ui: { x: basePos.x + 120, y: basePos.y + 80 },
    };

    onChangePipeline({
      ...pipeline,
      nodes: [...pipeline.nodes, newNode],
    });
    setSelectedNodeId(newId);
  };

  const handleUpdateNode = (nodeId: string, updater: (node: PipelineNode) => PipelineNode) => {
    onChangePipeline({
      ...pipeline,
      nodes: pipeline.nodes.map((n) => (n.id === nodeId ? updater(n) : n)),
    });
  };

  const handleRenameNodeId = (oldId: string, newId: string) => {
    if (pipeline.nodes.some((n) => n.id === newId)) return;
    const updatedNodes = pipeline.nodes.map((n) => {
      const renamedSelf = n.id === oldId ? newId : n.id;
      const updatedNext = n.next === oldId ? newId : n.next;
      let updatedConfig = n.config;

      if (n.type === 'logic.switch' && Array.isArray(n.config.cases)) {
        updatedConfig = {
          ...updatedConfig,
          cases: (n.config.cases as SwitchCase[]).map((c) => ({
            ...c,
            to: c.to === oldId ? newId : c.to,
            when: c.when.replace(`goto:${oldId}`, `goto:${newId}`),
          })),
        };
      }

      const kb = updatedConfig.keyboard as KeyboardConfig | undefined;
      if (kb?.type === 'inline' && Array.isArray(kb.rows)) {
        updatedConfig = {
          ...updatedConfig,
          keyboard: {
            ...kb,
            rows: kb.rows.map((row) =>
              row.map((btn) =>
                btn.action === 'goto' && btn.target === oldId ? { ...btn, target: newId } : btn
              )
            ),
          },
        };
      }

      return { ...n, id: renamedSelf, next: updatedNext, config: updatedConfig };
    });

    onChangePipeline({
      ...pipeline,
      settings: {
        ...pipeline.settings,
        fallback_node:
          pipeline.settings.fallback_node === oldId ? newId : pipeline.settings.fallback_node,
      },
      nodes: updatedNodes,
    });
    setSelectedNodeId(newId);
  };

  const handleDeleteNode = (nodeId: string) => {
    if (pipeline.nodes.length <= 1) return;
    const nextNodes = pipeline.nodes
      .filter((n) => n.id !== nodeId)
      .map((n) => ({
        ...n,
        next: n.next === nodeId ? null : n.next,
      }));
    onChangePipeline({
      ...pipeline,
      settings: {
        ...pipeline.settings,
        fallback_node: pipeline.settings.fallback_node === nodeId ? null : pipeline.settings.fallback_node,
      },
      nodes: nextNodes,
    });
    setSelectedNodeId(nextNodes[0]?.id ?? null);
  };

  const handleAutoArrange = () => {
    // Simple BFS layered horizontal layout
    const nodeMap = new Map(pipeline.nodes.map((n) => [n.id, n]));
    const depth = new Map<string, number>();
    const roots = pipeline.nodes.filter((n) => n.type.startsWith('trigger.'));
    const queue: string[] = roots.length ? roots.map((r) => r.id) : [pipeline.nodes[0].id];
    queue.forEach((id) => depth.set(id, 0));

    while (queue.length > 0) {
      const id = queue.shift()!;
      const curDepth = depth.get(id) ?? 0;
      const node = nodeMap.get(id);
      if (!node) continue;
      const nextTargets: string[] = [];
      if (node.next) nextTargets.push(node.next);
      if (node.type === 'logic.switch' && Array.isArray(node.config.cases)) {
        (node.config.cases as SwitchCase[]).forEach((c) => {
          if (c.to) nextTargets.push(c.to);
        });
      }
      for (const target of nextTargets) {
        if (!depth.has(target) && nodeMap.has(target)) {
          depth.set(target, curDepth + 1);
          queue.push(target);
        }
      }
    }

    const columns = new Map<number, string[]>();
    for (const n of pipeline.nodes) {
      const col = depth.get(n.id) ?? 2;
      const arr = columns.get(col) ?? [];
      arr.push(n.id);
      columns.set(col, arr);
    }

    const posById = new Map<string, { x: number; y: number }>();
    for (const [col, ids] of columns.entries()) {
      ids.forEach((id, rowIdx) => {
        posById.set(id, {
          x: 40 + col * 290,
          y: 40 + rowIdx * 175,
        });
      });
    }

    onChangePipeline({
      ...pipeline,
      nodes: pipeline.nodes.map((n) => ({ ...n, ui: posById.get(n.id) ?? n.ui })),
    });
  };

  const triggerSaveSnapshot = () => {
    onSaveSnapshot(`نسخه v${snapshots.length + 1}`);
    setSaveToast(`نسخه v${snapshots.length + 1} ذخیره شد`);
    window.setTimeout(() => setSaveToast(null), 2200);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Contextual Workspace Toolbar */}
      <div className="h-12 bg-white border-b border-slate-200 px-5 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-600 min-w-0">
            <span className="font-semibold text-slate-900 truncate max-w-[200px]">
              {pipeline.meta.name}
            </span>
            <span aria-hidden="true" className="text-slate-300">
              /
            </span>
            <span className="tabular-nums whitespace-nowrap">{validation.metrics.nodeCount} گره</span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-mono tabular-nums whitespace-nowrap" dir="ltr">
              {(validation.metrics.pipelineBytes / 1024).toFixed(1)} KB
            </span>
          </div>

          <div className="h-4 w-px bg-slate-200" aria-hidden="true" />

          {/* Template Picker */}
          <div ref={templatesPopoverRef} className="relative">
            <button
              type="button"
              aria-expanded={showTemplatesPopover}
              aria-controls="studio-templates-popover"
              onClick={() => {
                setShowTemplatesPopover((v) => !v);
                setShowHistoryPopover(false);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-slate-500" />
              <span>قالب‌های فارسی</span>
            </button>
            {showTemplatesPopover && (
              <div
                id="studio-templates-popover"
                role="group"
                aria-label="قالب‌های آماده"
                className="absolute right-0 mt-1.5 w-80 bg-white border border-slate-200 rounded-xl shadow-lg p-2 z-30 space-y-1"
              >
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-slate-500 border-b border-slate-100">
                  انتخاب قالب آماده (جایگزینی روی بوم)
                </div>
                {PERSIAN_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      onLoadTemplate(tpl.id);
                      setSelectedNodeId(tpl.pipeline.nodes[1]?.id ?? tpl.pipeline.nodes[0]?.id ?? null);
                      setShowTemplatesPopover(false);
                    }}
                    className="w-full text-right p-2.5 rounded-lg hover:bg-slate-50 transition-colors block"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">{tpl.name}</span>
                      <span className="text-[11px] text-slate-500">{tpl.category}</span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">{tpl.summary}</p>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Version History Popover */}
          <div ref={historyPopoverRef} className="relative">
            <button
              type="button"
              aria-expanded={showHistoryPopover}
              aria-controls="studio-history-popover"
              onClick={() => {
                setShowHistoryPopover((v) => !v);
                setShowTemplatesPopover(false);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5 text-slate-500" />
              <span className="tabular-nums">نسخه‌ها ({snapshots.length})</span>
            </button>
            {showHistoryPopover && (
              <div
                id="studio-history-popover"
                role="group"
                aria-label="تاریخچه نسخه‌ها"
                className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-lg p-2 z-30 space-y-1"
              >
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-slate-500 border-b border-slate-100">
                  تاریخچه نسخه‌های پایپ‌لاین
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                  {snapshots.map((snap) => (
                    <div key={snap.version} className="p-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 truncate">{snap.note}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
                          #{snap.hash} · {snap.savedAt}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            !window.confirm(
                              `بازگردانی «${snap.note}» جایگزین وضعیت فعلی بوم شود؟ تغییرات ذخیره‌نشده از بین می‌رود.`
                            )
                          )
                            return;
                          onRestoreSnapshot(snap.version);
                          setShowHistoryPopover(false);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-sky-700 hover:bg-sky-50 rounded transition-colors shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>بازگردانی</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Controls: Tooltip Toggle, Auto-layout, Save Snapshot, Validation Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <span role="status" className="text-xs text-emerald-700 font-medium">{saveToast}</span>
          <button
            type="button"
            aria-pressed={tooltipsEnabled}
            onClick={() => setTooltipsEnabled((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 ${
              tooltipsEnabled
                ? 'text-sky-800 bg-sky-50 border-sky-200 hover:bg-sky-100'
                : 'text-slate-600 bg-white border-slate-200 hover:bg-slate-50'
            }`}
            title="فعال یا غیرفعال‌سازی نمایش Tooltip هوشمند هنگام هاور روی گره‌ها"
          >
            <Info className="w-3.5 h-3.5" aria-hidden="true" />
            <span>راهنمای هاور</span>
          </button>

          <button
            type="button"
            aria-pressed={showMiniMap}
            onClick={() => setShowMiniMap((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 ${
              showMiniMap
                ? 'text-sky-800 bg-sky-50 border-sky-200 hover:bg-sky-100'
                : 'text-slate-600 bg-white border-slate-200 hover:bg-slate-50'
            }`}
            title="نمایش یا مخفی‌سازی نقشه کوچک بوم (کلید میانبر M)"
          >
            <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>نقشه کوچک</span>
          </button>

          <button
            type="button"
            onClick={handleAutoArrange}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-slate-500" />
            <span>چیدمان خودکار</span>
          </button>

          <button
            type="button"
            onClick={triggerSaveSnapshot}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>ذخیره نسخه</span>
          </button>

          <button
            type="button"
            onClick={() => setShowValidationDrawer((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
              validation.metrics.errorCount > 0
                ? 'text-red-700 border-red-200 bg-red-50 hover:bg-red-100'
                : validation.metrics.warningCount > 0
                  ? 'text-amber-800 border-amber-200 bg-amber-50 hover:bg-amber-100'
                  : 'text-emerald-700 border-emerald-200 bg-emerald-50 hover:bg-emerald-100'
            }`}
          >
            {validation.metrics.errorCount > 0 ? (
              <AlertCircle className="w-3.5 h-3.5" />
            ) : validation.metrics.warningCount > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span className="tabular-nums">
              {validation.metrics.errorCount > 0
                ? `${validation.metrics.errorCount} خطای مسدودکننده`
                : validation.metrics.warningCount > 0
                  ? `${validation.metrics.warningCount} هشدار`
                  : 'آماده استقرار'}
            </span>
            {showValidationDrawer ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Main 3-Pane Visual Builder */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Right Sidebar (RTL start): Node Palette */}
        <aside className="w-[248px] bg-white border-l border-slate-200 flex flex-col overflow-y-auto shrink-0">
          <div className="px-4 py-3 border-b border-slate-100">
            <h2 className="text-xs font-semibold text-slate-900">پالت گره‌های پایپ‌لاین</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">برای افزودن به بوم کلیک کنید</p>
          </div>

          <div className="p-3 space-y-5">
            {CATEGORY_ORDER.map((cat) => {
              const items = NODE_CATALOG.filter((n) => n.category === cat.key);
              return (
                <div key={cat.key} className="space-y-1.5">
                  <div className="px-1 text-[11px] font-semibold text-slate-500">{cat.label}</div>
                  <div className="space-y-1">
                    {items.map((item) => (
                      <button
                        key={item.type}
                        type="button"
                        onClick={() => handleAddNode(item.type)}
                        className="w-full text-right p-2.5 rounded-lg border border-slate-200 hover:border-sky-400 hover:bg-sky-50/40 transition-colors group"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-800 group-hover:text-sky-900">
                            {item.titleFa}
                          </span>
                          <Plus className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-700 shrink-0" />
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {item.subtitle}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Center Canvas + Bottom Validation Drawer */}
        <div className="flex-1 flex flex-col min-w-0 bg-[#FAFAFB] relative">
          <div
            ref={canvasWrapperRef}
            className="flex-1 min-h-0 relative overflow-hidden"
            dir="ltr"
            onFocus={handleNodeFocus}
            onBlur={handleNodeBlur}
          >
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              onNodesChange={handleNodesChange}
              onConnect={handleConnect}
              onNodeClick={(_evt, n) => {
                clearHoverTooltip();
                setSelectedNodeId(n.id);
              }}
              onPaneClick={() => {
                clearHoverTooltip();
                setSelectedNodeId(null);
              }}
              onNodeMouseEnter={handleNodeMouseEnter}
              onNodeMouseLeave={clearHoverTooltip}
              onNodeDragStart={clearHoverTooltip}
              onMoveStart={clearHoverTooltip}
              fitView
              fitViewOptions={FIT_VIEW_OPTIONS}
              minZoom={0.35}
              maxZoom={1.5}
              proOptions={PRO_OPTIONS}
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#cbd5e1" />
              <Controls position="bottom-left" />
              {showMiniMap && (
                <MiniMap
                  position="bottom-right"
                  nodeStrokeColor="#94a3b8"
                  nodeColor="#f8fafc"
                  maskColor="rgba(241, 245, 249, 0.75)"
                />
              )}
            </ReactFlow>

            {tooltipsEnabled && hoveredTooltip && hoveredPipelineNode && (
              <NodeSmartTooltip
                node={hoveredPipelineNode}
                issues={validation.issues.filter((iss) => iss.nodeId === hoveredPipelineNode.id)}
                nodeLabelMap={nodeLabelMap}
                isFallback={pipeline.settings.fallback_node === hoveredPipelineNode.id}
                anchorRect={hoveredTooltip.anchorRect}
                containerSize={hoveredTooltip.containerSize}
              />
            )}
          </div>

          {/* Collapsible Pre-Deploy Validation Drawer */}
          {showValidationDrawer && (
            <div className="h-52 bg-white border-t border-slate-200 flex flex-col shrink-0">
              <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-900">
                  گزارش اعتبارسنجی پیش از استقرار (۱۰ قانون فنی و امنیتی)
                </div>
                <button
                  type="button"
                  onClick={() => setShowValidationDrawer(false)}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  بستن
                </button>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {validation.issues.length === 0 ? (
                  <div className="p-6 text-center text-xs text-emerald-700 flex items-center justify-center gap-2">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>تمامی ۱۰ قانون اعتبارسنجی (گراف، چرخه، SSRF، سقف ۴٬۰۹۶ کاراکتر و ۶۴ بایت دکمه) با موفقیت پاس شدند.</span>
                  </div>
                ) : (
                  validation.issues.map((iss) => (
                    <div
                      key={iss.id}
                      className="px-4 py-2.5 flex items-start justify-between gap-4 hover:bg-slate-50 text-xs"
                    >
                      <div className="flex items-start gap-2.5">
                        {iss.severity === 'error' ? (
                          <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                        )}
                        <div>
                          <div className="text-slate-900 font-medium">{iss.message}</div>
                          {iss.hint && <div className="text-[11px] text-slate-500 mt-0.5">{iss.hint}</div>}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-[11px] text-slate-500 tabular-nums">قانون {iss.rule}</span>
                        {iss.nodeId && (
                          <button
                            type="button"
                            onClick={() => setSelectedNodeId(iss.nodeId!)}
                            className="text-sky-700 hover:underline font-mono text-[11px]"
                            dir="ltr"
                          >
                            {iss.nodeId}
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Left Sidebar (RTL end): Node Inspector */}
        <NodeInspector
          pipeline={pipeline}
          selectedNodeId={selectedNodeId}
          issues={validation.issues}
          onUpdateNode={handleUpdateNode}
          onRenameNodeId={handleRenameNodeId}
          onDeleteNode={handleDeleteNode}
          onUpdatePipelineMeta={(updater) => onChangePipeline(updater(pipeline))}
        />
      </div>
    </div>
  );
};
