import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  MarkerType,
  useNodesState,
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
  LayoutGrid,
  Map as MapIcon,
  Plus,
  RotateCcw,
  Save,
  ChevronDown,
  ChevronUp,
  Layers,
  Link2,
  Shapes,
  SlidersHorizontal,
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

const MINIMAP_PREF_KEY = 'teleflow_minimap_visible_v1';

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

const FIT_VIEW_OPTIONS = { padding: '24px', maxZoom: 1 } as const;
const READABLE_ZOOM = 0.6;
const NODE_CARD_WIDTH = 244;
const DESKTOP_SIDEBARS_WIDTH = 670;
const PRO_OPTIONS = { hideAttribution: true };

/**
 * The palette and inspector are side-by-side panes only on wide screens with a fine
 * pointer. Everywhere else (phones, tablets, narrow windows) they live in bottom
 * sheets, so a tap on a node has to open the sheet rather than the hidden pane.
 * Must stay in sync with the `lg:` breakpoint used for the three-pane layout below.
 */
const usesDrawerPanels = () =>
  window.matchMedia('(pointer: coarse)').matches ||
  !window.matchMedia('(min-width: 1024px)').matches;

/**
 * Initial viewport: fit only the nodes near the flow's start that fit at a readable
 * zoom, instead of shrinking the whole graph until node text is illegible.
 */
function buildInitialFitViewOptions(nodes: PipelineNode[]) {
  if (nodes.length === 0) return FIT_VIEW_OPTIONS;
  const positions = nodes.map((node, index) => ({
    id: node.id,
    x: nodePosition(node, index).x,
    isStart: NODE_CATALOG.find((entry) => entry.type === node.type)?.category === 'trigger',
  }));
  const starts = positions.filter((n) => n.isStart);
  const canvasWidth = window.innerWidth - (usesDrawerPanels() ? 0 : DESKTOP_SIDEBARS_WIDTH);
  const minX = Math.min(...(starts.length > 0 ? starts : positions).map((n) => n.x));
  const maxX = minX + canvasWidth / READABLE_ZOOM - NODE_CARD_WIDTH;
  return {
    ...FIT_VIEW_OPTIONS,
    nodes: positions.filter((n) => n.x >= minX && n.x <= maxX).map((n) => ({ id: n.id })),
  };
}

const nodePosition = (node: PipelineNode, index: number) =>
  node.ui ?? { x: 60 + (index % 4) * 300, y: 80 + Math.floor(index / 4) * 180 };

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
  // Computed once: React Flow only applies fitViewOptions on its initial fit.
  const initialFitViewOptions = useMemo(() => buildInitialFitViewOptions(pipeline.nodes), []);

  const [showMiniMap, setShowMiniMap] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(MINIMAP_PREF_KEY);
      if (saved !== null) return saved === 'true';
    } catch {
      // ignore storage errors
    }
    // Default: minimap on for fine pointers (desktop), off on coarse pointers (touch).
    try {
      return !window.matchMedia('(pointer: coarse)').matches;
    } catch {
      return true;
    }
  });
  // Coarse pointers zoom the canvas with a pinch (and double-tap), so the React Flow
  // zoom buttons are redundant there and only take room away from the nodes.
  const [coarsePointer, setCoarsePointer] = useState<boolean>(() => {
    try {
      return window.matchMedia('(pointer: coarse)').matches;
    } catch {
      return false;
    }
  });
  // Mobile drawers for the two side panels (palette + inspector).
  const [showMobilePalette, setShowMobilePalette] = useState(false);
  const [showMobileInspector, setShowMobileInspector] = useState(false);
  // Tap-to-connect mode (touch-friendly edge creation).
  const [connectMode, setConnectMode] = useState(false);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);

  // Refs + focus management for the mobile bottom-sheet drawers (a11y).
  const paletteDrawerRef = useRef<HTMLElement | null>(null);
  const inspectorDrawerRef = useRef<HTMLDivElement | null>(null);
  const lastFocusBeforeDrawerRef = useRef<HTMLElement | null>(null);
  const reactFlowInstanceRef = useRef<any>(null);
  const prevNodeCountRef = useRef<number>(pipeline.nodes.length);

  const templatesPopoverRef = useRef<HTMLDivElement | null>(null);
  const addedNodeIdRef = useRef<string | null>(null);
  const refitPendingRef = useRef(false);
  const historyPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(MINIMAP_PREF_KEY, String(showMiniMap));
    } catch {
      // ignore storage errors
    }
  }, [showMiniMap]);

  // Track the pointer type so plugging in a mouse/trackpad on a tablet restores the
  // zoom controls without a reload.
  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse)');
    const onChange = () => setCoarsePointer(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Mobile drawer a11y: body scroll lock + focus restore + Escape to close.
  useEffect(() => {
    const open = showMobilePalette || showMobileInspector;
    if (!open) return;
    lastFocusBeforeDrawerRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Move focus into the drawer's close button.
    const ref = showMobilePalette ? paletteDrawerRef : inspectorDrawerRef;
    const closeBtn = ref.current?.querySelector<HTMLButtonElement>(
      'button[aria-label^="بستن"]',
    );
    closeBtn?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      lastFocusBeforeDrawerRef.current?.focus?.();
    };
  }, [showMobilePalette, showMobileInspector]);

  useEffect(() => {
    if (!showMobilePalette && !showMobileInspector) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowMobilePalette(false);
        setShowMobileInspector(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showMobilePalette, showMobileInspector]);

  // Refit after a node is added (focusing it on drawer layouts) or the pipeline is
  // replaced by a template/snapshot (framing the flow's start).
  useEffect(() => {
    const shouldRefit = pipeline.nodes.length > prevNodeCountRef.current || refitPendingRef.current;
    refitPendingRef.current = false;
    if (shouldRefit && reactFlowInstanceRef.current) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          try {
            const addedId = addedNodeIdRef.current;
            addedNodeIdRef.current = null;
            let options: ReturnType<typeof buildInitialFitViewOptions> = FIT_VIEW_OPTIONS;
            if (usesDrawerPanels()) {
              options = addedId
                ? { ...FIT_VIEW_OPTIONS, nodes: [{ id: addedId }] }
                : buildInitialFitViewOptions(pipeline.nodes);
            }
            reactFlowInstanceRef.current?.fitView?.(options);
          } catch {
            // ignore
          }
        });
      });
    }
    prevNodeCountRef.current = pipeline.nodes.length;
  }, [pipeline.nodes]);

  // Keyboard-occlusion guard for bottom-sheet forms on touch devices: scroll the
  // focused input into view and track the visual viewport so sheets shrink above
  // the on-screen keyboard instead of being hidden behind it.
  useEffect(() => {
    const isMobileSheet = () =>
      window.matchMedia('(max-width: 1023px)').matches ||
      window.matchMedia('(pointer: coarse)').matches;
    if (!isMobileSheet()) return;

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const inDrawer =
        paletteDrawerRef.current?.contains(target) ||
        inspectorDrawerRef.current?.contains(target);
      if (!inDrawer) return;
      const tag = target.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return;
      window.setTimeout(() => {
        try {
          target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        } catch {
          // ignore
        }
      }, 120);
    };
    document.addEventListener('focusin', handleFocusIn, true);

    const vv = window.visualViewport;
    const updateVvh = () => {
      const h = vv ? vv.height : window.innerHeight;
      document.documentElement.style.setProperty('--tf-vvh', `${h}px`);
    };
    updateVvh();
    vv?.addEventListener('resize', updateVvh);
    vv?.addEventListener('scroll', updateVvh);

    return () => {
      document.removeEventListener('focusin', handleFocusIn, true);
      vv?.removeEventListener('resize', updateVvh);
      vv?.removeEventListener('scroll', updateVvh);
    };
  }, []);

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

  // Reset connect source when leaving connect mode.
  useEffect(() => {
    if (!connectMode) setConnectSourceId(null);
  }, [connectMode]);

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

  const derivedNodes: FlowNodeType[] = useMemo(() => {
    return pipeline.nodes.map((node, index) => ({
      id: node.id,
      type: 'pipelineNode',
      position: nodePosition(node, index),
      selected: node.id === selectedNodeId,
      data: {
        pipelineNode: node,
        issues: validation.issues.filter((iss) => iss.nodeId === node.id),
        isFallback: pipeline.settings.fallback_node === node.id,
        isHighlighted: connectMode && node.id === connectSourceId,
      },
    }));
  }, [pipeline.nodes, pipeline.settings.fallback_node, selectedNodeId, validation.issues, connectMode, connectSourceId]);

  // React Flow owns node positions while a node is being dragged, so the canvas keeps its
  // own copy of the nodes. Rebuilding that list from the pipeline on every frame dropped the
  // measured sizes and made the whole graph disappear and re-measure in a loop.
  const [flowNodes, setFlowNodes, canvasOnNodesChange] = useNodesState<FlowNodeType>(derivedNodes);

  useEffect(() => {
    setFlowNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n]));
      return derivedNodes.map((next) => {
        const old = prevById.get(next.id);
        return old?.measured ? { ...next, measured: old.measured } : next;
      });
    });
  }, [derivedNodes]);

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
              labelStyle: { fontSize: 11, fill: '#7dd3fc', fontFamily: 'Vazirmatn' },
              labelBgStyle: { fill: '#0f1219', stroke: 'rgba(56,189,248,0.35)' },
              style: { stroke: '#38bdf8', strokeWidth: 1.75 },
              markerEnd: { type: MarkerType.ArrowClosed, color: '#38bdf8', width: 16, height: 16 },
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
                style: { stroke: '#64748b', strokeWidth: 1.25, strokeDasharray: '4 4', opacity: 0.55 },
                markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b', width: 14, height: 14 },
              });
            }
          });
        });
      }
    }
    return edges;
  }, [pipeline.nodes]);

  const commitPositions = useCallback(
    (updates: Map<string, { x: number; y: number }>) => {
      let changed = false;
      const nodes = pipeline.nodes.map((n) => {
        const next = updates.get(n.id);
        if (!next || (n.ui && n.ui.x === next.x && n.ui.y === next.y)) return n;
        changed = true;
        return { ...n, ui: next };
      });
      if (!changed) return;
      onChangePipeline({ ...pipeline, nodes });
    },
    [onChangePipeline, pipeline]
  );

  const handleNodesChange: OnNodesChange<FlowNodeType> = useCallback(
    (changes) => {
      canvasOnNodesChange(changes);

      // Positions go back into the pipeline once a move settles, not on every drag frame:
      // each frame used to re-render the whole editor (validation, autosave, inspector).
      const settled = new Map<string, { x: number; y: number }>();
      for (const ch of changes) {
        if (ch.type === 'position' && ch.position && ch.dragging !== true) {
          settled.set(ch.id, { x: Math.round(ch.position.x), y: Math.round(ch.position.y) });
        }
      }
      if (settled.size > 0) commitPositions(settled);
    },
    [canvasOnNodesChange, commitPositions]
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

    addedNodeIdRef.current = newId;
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
    // On phones/tablets the palette is a bottom sheet covering the canvas; close it so
    // the newly added node is visible immediately. (Desktop has no sheet to close.)
    setShowMobilePalette(false);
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
      <div className="h-auto min-h-12 bg-[#0f1219] border-b border-white/[0.07] px-3 sm:px-5 flex flex-wrap items-center justify-between gap-2 sm:gap-4 shrink-0 py-2 sm:py-0">
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-400 min-w-0">
            <span className="font-semibold text-white truncate min-w-[4.5rem] max-w-[200px]">
              {pipeline.meta.name}
            </span>
            <span aria-hidden="true" className="text-slate-300">
              /
            </span>
            <span className="tabular-nums whitespace-nowrap">{validation.metrics.nodeCount} گره</span>
            <span aria-hidden="true" className="hidden sm:inline text-slate-300">
              ·
            </span>
            <span className="hidden sm:inline font-mono tabular-nums whitespace-nowrap" dir="ltr">
              {(validation.metrics.pipelineBytes / 1024).toFixed(1)} KB
            </span>
          </div>

          <div className="hidden sm:block h-4 w-px bg-white/10" aria-hidden="true" />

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
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/[0.06] rounded-md transition-colors whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">قالب‌های فارسی</span>
            </button>
            {showTemplatesPopover && (
              <div
                id="studio-templates-popover"
                role="group"
                aria-label="قالب‌های آماده"
                className="absolute right-0 mt-1.5 w-80 max-sm:fixed max-sm:inset-x-3 max-sm:w-auto bg-[#12151d] border border-white/10 rounded-xl shadow-2xl shadow-black/50 p-2 z-30 space-y-1"
              >
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-slate-400 border-b border-white/[0.07]">
                  انتخاب قالب آماده (جایگزینی روی بوم)
                </div>
                {PERSIAN_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      refitPendingRef.current = true;
                      onLoadTemplate(tpl.id);
                      setSelectedNodeId(tpl.pipeline.nodes[1]?.id ?? tpl.pipeline.nodes[0]?.id ?? null);
                      setShowTemplatesPopover(false);
                    }}
                    className="w-full text-right p-2.5 rounded-lg hover:bg-white/[0.05] transition-colors block"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-100">{tpl.name}</span>
                      <span className="text-[11px] text-slate-400">{tpl.category}</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">{tpl.summary}</p>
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
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/[0.06] rounded-md transition-colors whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span className="tabular-nums">
                <span className="sr-only sm:not-sr-only">نسخه‌ها </span>({snapshots.length})
              </span>
            </button>
            {showHistoryPopover && (
              <div
                id="studio-history-popover"
                role="group"
                aria-label="تاریخچه نسخه‌ها"
                className="absolute right-0 mt-1.5 w-72 max-sm:fixed max-sm:inset-x-3 max-sm:w-auto bg-[#12151d] border border-white/10 rounded-xl shadow-2xl shadow-black/50 p-2 z-30 space-y-1"
              >
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-slate-400 border-b border-white/[0.07]">
                  تاریخچه نسخه‌های پایپ‌لاین
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-white/[0.06]">
                  {snapshots.map((snap) => (
                    <div key={snap.version} className="p-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-200 truncate">{snap.note}</div>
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
                          refitPendingRef.current = true;
                          onRestoreSnapshot(snap.version);
                          setShowHistoryPopover(false);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-400/10 rounded transition-colors shrink-0"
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

        {/* Right Controls: MiniMap Toggle, Auto-layout, Save Snapshot, Validation Toggle */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <span role="status" className="text-xs text-emerald-300 font-medium">{saveToast}</span>
          <button
            type="button"
            aria-pressed={showMiniMap}
            onClick={() => setShowMiniMap((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 ${
              showMiniMap
                ? 'text-sky-300 bg-sky-400/10 border-sky-400/30 hover:bg-sky-400/20'
                : 'text-slate-400 bg-transparent border-white/10 hover:bg-white/[0.06]'
            }`}
            title="نمایش یا مخفی‌سازی نقشه کوچک بوم (کلید میانبر M)"
          >
            <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">نقشه کوچک</span>
          </button>

          <button
            type="button"
            onClick={handleAutoArrange}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/[0.06] rounded-md transition-colors whitespace-nowrap"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">چیدمان خودکار</span>
          </button>

          <button
            type="button"
            onClick={triggerSaveSnapshot}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 rounded-md transition-colors whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">ذخیره نسخه</span>
          </button>

          <button
            type="button"
            onClick={() => setShowValidationDrawer((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
              validation.metrics.errorCount > 0
                ? 'text-red-300 border-red-500/30 bg-red-500/10 hover:bg-red-500/20'
                : validation.metrics.warningCount > 0
                  ? 'text-amber-300 border-amber-400/30 bg-amber-400/10 hover:bg-amber-400/20'
                  : 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10 hover:bg-emerald-400/20'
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
        <aside
          ref={paletteDrawerRef}
          role={showMobilePalette ? 'dialog' : undefined}
          aria-modal={showMobilePalette ? true : undefined}
          aria-labelledby={showMobilePalette ? 'mobile-palette-title' : undefined}
          onKeyDown={(e) => {
            if (!showMobilePalette) return;
            const container = paletteDrawerRef.current;
            if (!container || e.key !== 'Tab') return;
            const focusables = Array.from(
              container.querySelectorAll<HTMLElement>(
                'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
              ),
            ).filter((el) => !el.hasAttribute('disabled'));
            if (focusables.length === 0) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          }}
          className={`${
            showMobilePalette
              ? 'fixed inset-x-0 bottom-0 z-50 w-full max-h-[85vh] rounded-t-2xl shadow-2xl overflow-y-auto overscroll-contain'
              : 'hidden'
          } lg:static lg:flex lg:w-[248px] lg:max-h-none lg:rounded-none lg:overflow-y-auto lg:min-h-0 bg-[#0f1219] border-l border-white/[0.07] flex-col shrink-0 tf-touch overscroll-contain`}
        >
          {showMobilePalette && (
            <div className="lg:hidden sticky top-0 z-10 bg-[#0f1219] border-b border-white/[0.07] px-4 py-3 flex items-center justify-between">
              <button
                type="button"
                aria-label="بستن پالت"
                onClick={() => setShowMobilePalette(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]"
              >
                ✕
              </button>
              <span id="mobile-palette-title" className="text-sm font-semibold text-white">پالت گره‌ها</span>
              <div className="w-11" aria-hidden="true" />
            </div>
          )}
          {showMobilePalette && (
            <div className="lg:hidden flex justify-center py-2" aria-hidden="true">
              <span className="h-1.5 w-12 rounded-full bg-white/20" />
            </div>
          )}
          <div className="hidden lg:block px-4 py-3 border-b border-white/[0.07]">
            <h2 className="text-xs font-semibold text-white">پالت گره‌های پایپ‌لاین</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">برای افزودن به بوم کلیک کنید</p>
          </div>

          <div className="p-3 space-y-5">
            {CATEGORY_ORDER.map((cat) => {
              const items = NODE_CATALOG.filter((n) => n.category === cat.key);
              return (
                <div key={cat.key} className="space-y-1.5">
                  <div className="px-1 text-[11px] font-semibold text-slate-500">{cat.label}</div>
                  {/* category label unchanged */}
                  <div className="space-y-1">
                    {items.map((item) => (
                      <button
                        key={item.type}
                        type="button"
                        onClick={() => handleAddNode(item.type)}
                        className="w-full text-right p-3 lg:p-2.5 rounded-lg border border-white/[0.08] hover:border-sky-400/50 hover:bg-sky-400/[0.06] transition-colors group min-h-[44px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-200 group-hover:text-sky-300">
                            {item.titleFa}
                          </span>
                          <Plus className="w-3.5 h-3.5 text-slate-500 group-hover:text-sky-400 shrink-0" />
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
        <div className="flex-1 flex flex-col min-w-0 bg-[#0b0d12] relative">
          {connectMode && (
            <div className="shrink-0 px-3 py-2 bg-sky-500/10 border-b border-sky-400/20 text-xs text-sky-200 flex items-center justify-between gap-3" dir="rtl">
              <span>
                {connectSourceId
                  ? 'گره مبدأ انتخاب شد؛ حالا روی گره مقصد بزنید تا اتصال ایجاد شود.'
                  : 'حالت اتصال: ابتدا گره مبدأ را بزنید.'}
              </span>
              <button
                type="button"
                onClick={() => setConnectMode(false)}
                className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-sky-100"
              >
                لغو
              </button>
            </div>
          )}
          <div className="flex-1 min-h-0 relative overflow-hidden" dir="ltr">
            <ReactFlow
              onInit={(instance) => {
                reactFlowInstanceRef.current = instance;
              }}
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              onNodesChange={handleNodesChange}
              onNodeDragStop={(_evt, n) =>
                commitPositions(
                  new Map([[n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]])
                )
              }
              onConnect={handleConnect}
              onNodeClick={(_evt, n) => {
                if (connectMode) {
                  if (!connectSourceId) {
                    setConnectSourceId(n.id);
                    return;
                  }
                  if (connectSourceId === n.id) {
                    setConnectSourceId(null);
                    return;
                  }
                  handleConnect({ source: connectSourceId, target: n.id } as Connection);
                  setConnectSourceId(null);
                  return;
                }
                setSelectedNodeId(n.id);
                // Touch/tablet layout: the inspector is a bottom sheet, so selecting a node
                // is how you reach its settings. Open the sheet directly instead of making
                // the user find the floating "بازرس" button.
                if (usesDrawerPanels()) {
                  setShowMobilePalette(false);
                  setShowMobileInspector(true);
                }
              }}
              onPaneClick={() => {
                if (connectMode) setConnectSourceId(null);
                setSelectedNodeId(null);
              }}
              fitView
              fitViewOptions={initialFitViewOptions}
              minZoom={0.35}
              maxZoom={1.5}
              proOptions={PRO_OPTIONS}
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#262c3a" />
              {!coarsePointer && <Controls position="bottom-left" />}
              {showMiniMap && (
                <MiniMap
                  position="bottom-right"
                  bgColor="#0f1219"
                  nodeStrokeColor="rgba(56, 189, 248, 0.45)"
                  nodeColor="#2a3040"
                  maskColor="rgba(11, 13, 18, 0.7)"
                />
              )}
            </ReactFlow>
          </div>

          {/* Collapsible Pre-Deploy Validation Drawer */}
          {showValidationDrawer && (
            <div className="h-52 bg-[#0f1219] border-t border-white/[0.07] flex flex-col shrink-0">
              <div className="px-4 py-2.5 border-b border-white/[0.07] flex items-center justify-between">
                <div className="text-xs font-semibold text-white">
                  گزارش اعتبارسنجی پیش از استقرار (۱۰ قانون فنی و امنیتی)
                </div>
                <button
                  type="button"
                  onClick={() => setShowValidationDrawer(false)}
                  className="text-xs text-slate-400 hover:text-slate-200"
                >
                  بستن
                </button>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
                {validation.issues.length === 0 ? (
                  <div className="p-6 text-center text-xs text-emerald-300 flex items-center justify-center gap-2">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>تمامی ۱۰ قانون اعتبارسنجی (گراف، چرخه، SSRF، سقف ۴٬۰۹۶ کاراکتر و ۶۴ بایت دکمه) با موفقیت پاس شدند.</span>
                  </div>
                ) : (
                  validation.issues.map((iss) => (
                    <div
                      key={iss.id}
                      className="px-4 py-2.5 flex items-start justify-between gap-4 hover:bg-white/[0.03] text-xs"
                    >
                      <div className="flex items-start gap-2.5">
                        {iss.severity === 'error' ? (
                          <AlertCircle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-300 mt-0.5 shrink-0" />
                        )}
                        <div>
                          <div className="text-slate-100 font-medium">{iss.message}</div>
                          {iss.hint && <div className="text-[11px] text-slate-500 mt-0.5">{iss.hint}</div>}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-[11px] text-slate-500 tabular-nums">قانون {iss.rule}</span>
                        {iss.nodeId && (
                          <button
                            type="button"
                            onClick={() => setSelectedNodeId(iss.nodeId!)}
                            className="text-sky-300 hover:underline font-mono text-[11px]"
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

          {/* Consolidated bottom action bar (phones/tablets). It sits in the column flow
              rather than floating over it, so the canvas and the validation drawer end
              above it and its last rows stay reachable. */}
          <div
            className="lg:hidden shrink-0 flex items-stretch gap-1.5 bg-[#0f1219] border-t border-white/[0.07] px-2 pt-1.5"
            style={{ paddingBottom: 'calc(0.375rem + env(safe-area-inset-bottom, 0px))' }}
          >
            <button
              type="button"
              aria-pressed={showMobilePalette}
              onClick={() => {
                setShowMobilePalette((v) => !v);
                setShowMobileInspector(false);
              }}
              className={`flex-1 min-h-[44px] px-3 rounded-lg text-sm font-medium transition-colors ${
                showMobilePalette
                  ? 'text-sky-300 bg-sky-400/15'
                  : 'text-slate-200 active:bg-white/[0.1]'
              }`}
            >
              <span className="inline-flex items-center justify-center gap-1.5">
                <Shapes className="w-4 h-4" aria-hidden="true" />
                پالت
              </span>
            </button>
            <button
              type="button"
              aria-pressed={showMobileInspector}
              onClick={() => {
                setShowMobileInspector((v) => !v);
                setShowMobilePalette(false);
              }}
              className={`flex-1 min-h-[44px] px-3 rounded-lg text-sm font-medium transition-colors ${
                showMobileInspector
                  ? 'text-sky-300 bg-sky-400/15'
                  : 'text-slate-200 active:bg-white/[0.1]'
              }`}
            >
              <span className="inline-flex items-center justify-center gap-1.5">
                <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
                بازرس
              </span>
            </button>
            <button
              type="button"
              aria-pressed={connectMode}
              onClick={() => setConnectMode((v) => !v)}
              className={`flex-1 min-h-[44px] px-3 rounded-lg text-sm font-medium transition-colors ${
                connectMode
                  ? 'text-sky-300 bg-sky-400/15'
                  : 'text-slate-200 active:bg-white/[0.1]'
              }`}
            >
              <span className="inline-flex items-center justify-center gap-1.5">
                <Link2 className="w-4 h-4" aria-hidden="true" />
                وصل گره‌ها
              </span>
            </button>
          </div>
        </div>

        {/* Left Sidebar (RTL end): Node Inspector */}
        <div
          ref={inspectorDrawerRef}
          role={showMobileInspector ? 'dialog' : undefined}
          aria-modal={showMobileInspector ? true : undefined}
          aria-labelledby={showMobileInspector ? 'mobile-inspector-title' : undefined}
          onKeyDown={(e) => {
            if (!showMobileInspector) return;
            const container = inspectorDrawerRef.current;
            if (!container || e.key !== 'Tab') return;
            const focusables = Array.from(
              container.querySelectorAll<HTMLElement>(
                'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
              ),
            ).filter((el) => !el.hasAttribute('disabled'));
            if (focusables.length === 0) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          }}
          className={`${
            showMobileInspector
              ? 'fixed inset-x-0 bottom-0 z-50 w-full max-h-[85vh] rounded-t-2xl shadow-2xl overflow-y-auto bg-[#0f1219] overscroll-contain'
              : 'hidden'
          } lg:static lg:block lg:w-auto tf-touch overscroll-contain`}
        >
          {showMobileInspector && (
            <div className="lg:hidden sticky top-0 z-10 bg-[#0f1219] border-b border-white/[0.07] px-4 py-3 flex items-center justify-between">
              <button
                type="button"
                aria-label="بستن بازرس"
                onClick={() => setShowMobileInspector(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]"
              >
                ✕
              </button>
              <span id="mobile-inspector-title" className="text-sm font-semibold text-white">بازرس گره</span>
              <div className="w-11" aria-hidden="true" />
            </div>
          )}
          {showMobileInspector && (
            <div className="lg:hidden flex justify-center py-2" aria-hidden="true">
              <span className="h-1.5 w-12 rounded-full bg-white/20" />
            </div>
          )}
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

        {/* Backdrop for mobile drawers */}
        {(showMobilePalette || showMobileInspector) && (
          <div
            className="lg:hidden fixed inset-0 z-40 bg-black/50"
            onClick={() => {
              setShowMobilePalette(false);
              setShowMobileInspector(false);
            }}
            aria-hidden="true"
          />
        )}
      </div>
    </div>
  );
};
