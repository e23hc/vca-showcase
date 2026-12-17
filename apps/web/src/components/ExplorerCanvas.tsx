// Interactive SVG architecture explorer canvas.
// Pan, pointer-centred zoom/pinch, keyboard navigation, focus dimming, route highlighting,
// state-driven visual encoding, obstacle-aware edge routing, and collision-free edge labels.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from 'react';
import {
  boundaryRects,
  boundsOf,
  detailAt,
  formatSource,
  nodeRect,
  placeLabels,
  primaryState,
  routeEdges,
  stateLabels,
} from '@vca/engine';
import type {
  Graph,
  GraphEdge,
  GraphNode,
  InnerMapGraph,
  Rect,
  SourceRef,
  StateKey,
  ViewId,
} from '@vca/engine';
import { TypeGlyph } from './TypeGlyph';

export type Selection =
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'edge'; readonly id: string }
  | { readonly kind: 'finding'; readonly id: string };

export interface ExplorerCanvasProps {
  readonly graph: Graph;
  readonly view: ViewId;
  readonly innerMap?: InnerMapGraph | null;
  readonly onEnterComponent?: (id: string) => void;
  readonly onExitInnerMap?: () => void;
  readonly onSelectGhost?: (targetId: string) => void;
  readonly selected?: Selection | null;
  readonly onSelect?: (selection: Selection | null) => void;
  readonly onFocus?: (id: string | null) => void;
  readonly focusId?: string | null;
  readonly bright?: ReadonlySet<string> | null;
  readonly hotNodes?: ReadonlySet<string> | null;
  readonly hotEdges?: ReadonlySet<string> | null;
  readonly fitSignal?: number;
  readonly heading?: string | undefined;
}

interface Transform {
  readonly k: number;
  readonly x: number;
  readonly y: number;
}

const MIN_SCALE = 0.25;
const MAX_SCALE = 3;
const ZOOM_STEP = 1.2;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function truncate(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

function pathData(points: readonly (readonly [number, number])[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point[0]} ${point[1]}`).join(' ');
}

type Tone = 'ink' | 'pass' | 'stale' | 'fail' | 'info' | 'hot';

const TONE_COLOR: Record<Tone, string> = {
  ink: 'var(--sv-text-2)',
  pass: 'var(--sv-pass-fg)',
  stale: 'var(--sv-stale-fg)',
  fail: 'var(--sv-fail-fg)',
  info: 'var(--sv-info-fg)',
  hot: 'var(--sv-info-fg)',
};

interface RectStyle {
  readonly fill: string;
  readonly stroke: string;
  readonly dash: string | undefined;
  readonly width: number;
}

function nodeStyle(state: StateKey): RectStyle {
  switch (state) {
    case 'source':
      return { fill: 'var(--sv-surface)', stroke: 'var(--sv-text)', dash: undefined, width: 1.4 };
    case 'planned':
      return { fill: 'var(--sv-surface)', stroke: 'var(--sv-text)', dash: '7 5', width: 1.4 };
    case 'inferred':
      return { fill: 'var(--sv-surface)', stroke: 'var(--sv-text-2)', dash: '2 4', width: 1.4 };
    case 'added':
      return { fill: 'var(--sv-pass-bg)', stroke: 'var(--sv-pass-fg)', dash: undefined, width: 1.8 };
    case 'changed':
      return { fill: 'var(--sv-stale-bg)', stroke: 'var(--sv-stale-fg)', dash: undefined, width: 1.8 };
    case 'removed':
      return { fill: 'var(--sv-fail-bg)', stroke: 'var(--sv-fail-fg)', dash: undefined, width: 1.8 };
    case 'unplanned':
      return { fill: 'var(--sv-fail-bg)', stroke: 'var(--sv-fail-fg)', dash: undefined, width: 2 };
    case 'unmet-planned':
      return { fill: 'var(--sv-fail-bg)', stroke: 'var(--sv-fail-fg)', dash: '7 5', width: 2 };
    case 'violation':
      return { fill: 'var(--sv-fail-bg)', stroke: 'var(--sv-fail-fg)', dash: undefined, width: 3 };
  }
}

interface ChipSpec {
  readonly label: string;
  readonly bg: string;
  readonly border: string;
  readonly fg: string;
}

const FAIL_CHIP = {
  bg: 'var(--sv-fail-bg)',
  border: 'var(--sv-fail-border)',
  fg: 'var(--sv-fail-fg)',
} as const;

function stateChip(state: StateKey): ChipSpec | null {
  switch (state) {
    case 'inferred':
      return {
        label: stateLabels.inferred,
        bg: 'var(--sv-unknown-bg)',
        border: 'var(--sv-unknown-border)',
        fg: 'var(--sv-unknown-fg)',
      };
    case 'added':
      return {
        label: stateLabels.added,
        bg: 'var(--sv-pass-bg)',
        border: 'var(--sv-pass-border)',
        fg: 'var(--sv-pass-fg)',
      };
    case 'changed':
      return {
        label: stateLabels.changed,
        bg: 'var(--sv-stale-bg)',
        border: 'var(--sv-stale-border)',
        fg: 'var(--sv-stale-fg)',
      };
    case 'removed':
      return { label: stateLabels.removed, ...FAIL_CHIP };
    case 'unplanned':
      return { label: stateLabels.unplanned, ...FAIL_CHIP };
    case 'unmet-planned':
      return { label: stateLabels['unmet-planned'], ...FAIL_CHIP };
    case 'violation':
      return { label: 'Violation', ...FAIL_CHIP };
    default:
      return null;
  }
}

function chipsForNode(node: GraphNode, state: StateKey): ChipSpec[] {
  const chips: ChipSpec[] = [];
  const primary = stateChip(state);
  if (primary) chips.push(primary);
  if (node.hasPolicyViolation && state !== 'violation') {
    const violationChip = stateChip('violation');
    if (violationChip) chips.push(violationChip);
  }
  if (node.hasInvalidEvidence) {
    chips.push({ label: 'Bad citation', ...FAIL_CHIP });
  }
  return chips;
}

function chipWidth(label: string): number {
  return Math.max(34, label.length * 5.6 + 12);
}

interface EdgeAppearance {
  readonly state: string;
  readonly tone: Tone;
  readonly width: number;
  readonly dash: string | undefined;
  readonly chip: ChipSpec | null;
}

function edgeAppearance(edge: GraphEdge, view: ViewId): EdgeAppearance {
  if (view === 'delta') {
    if (edge.violation) {
      return { state: 'violation', tone: 'fail', width: 3, dash: undefined, chip: stateChip('violation') };
    }
    if (edge.unmetPlanned) {
      return { state: 'unmet-planned', tone: 'fail', width: 2, dash: '7 5', chip: stateChip('unmet-planned') };
    }
    if (edge.unplanned) {
      return { state: 'unplanned', tone: 'fail', width: 2, dash: undefined, chip: stateChip('unplanned') };
    }
    if (edge.delta === 'added') {
      return {
        state: 'added',
        tone: 'pass',
        width: 1.9,
        dash: edge.line === 'dashed' ? '7 5' : edge.line === 'dotted' ? '2 4' : undefined,
        chip: stateChip('added'),
      };
    }
    if (edge.delta === 'changed') {
      return {
        state: 'changed',
        tone: 'stale',
        width: 2,
        dash: edge.line === 'dashed' ? '7 5' : edge.line === 'dotted' ? '2 4' : undefined,
        chip: stateChip('changed'),
      };
    }
    if (edge.delta === 'removed') {
      return { state: 'removed', tone: 'fail', width: 2, dash: '5 4', chip: stateChip('removed') };
    }
  }
  if (edge.line === 'dashed') {
    return { state: 'planned', tone: 'ink', width: 1.5, dash: '7 5', chip: null };
  }
  if (edge.line === 'dotted') {
    return { state: 'inferred', tone: 'ink', width: 1.5, dash: '2 4', chip: stateChip('inferred') };
  }
  return {
    state: 'source',
    tone: 'ink',
    width: edge.emphasis ? 2.2 : 1.5,
    dash: undefined,
    chip: null,
  };
}

export function ExplorerCanvas({
  graph,
  view,
  innerMap = null,
  onEnterComponent,
  onExitInnerMap,
  onSelectGhost,
  selected = null,
  onSelect,
  onFocus,
  focusId = null,
  bright = null,
  hotNodes = null,
  hotEdges = null,
  fitSignal = 0,
  heading,
}: ExplorerCanvasProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const markerId = `vca-arrow-${uid}`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const initialTransform: Transform = { k: 1, x: 0, y: 0 };
  const [tf, setTf] = useState<Transform>(initialTransform);
  const tfRef = useRef<Transform>(initialTransform);
  const sizeRef = useRef({ w: 960, h: 620 });

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);
  const pinchRef = useRef<{
    dist: number;
    k: number;
    worldX: number;
    worldY: number;
    midX: number;
    midY: number;
  } | null>(null);
  const movedRef = useRef(false);

  const applyTf = useCallback((next: Transform | ((prev: Transform) => Transform)) => {
    const value = typeof next === 'function' ? next(tfRef.current) : next;
    tfRef.current = value;
    setTf(value);
  }, []);

  const ghostTargetById = useMemo(() => {
    const map = new Map<string, string>();
    if (innerMap) {
      for (const ghost of innerMap.ghosts) map.set(ghost.node.id, ghost.id);
    }
    return map;
  }, [innerMap]);

  const activeGraph = useMemo<Graph>(() => {
    if (!innerMap) return graph;
    return {
      nodes: [...innerMap.nodes, ...innerMap.ghosts.map((ghost) => ghost.node)],
      edges: innerMap.edges,
      boundaries: innerMap.boundaries,
    };
  }, [graph, innerMap]);

  const rects = useMemo<Rect[]>(
    () => activeGraph.nodes.map((node) => nodeRect(node)),
    [activeGraph.nodes],
  );
  const paths = useMemo(
    () => routeEdges(rects, activeGraph.edges),
    [rects, activeGraph.edges],
  );
  const placements = useMemo(
    () => placeLabels(rects, paths, activeGraph.edges, tf.k),
    [rects, paths, activeGraph.edges, tf.k],
  );
  const regionBoxes = useMemo(
    () => boundaryRects(activeGraph.boundaries, activeGraph.nodes),
    [activeGraph.boundaries, activeGraph.nodes],
  );

  const fit = useCallback(() => {
    const { w, h } = sizeRef.current;
    if (activeGraph.nodes.length === 0) {
      applyTf({ k: 1, x: 0, y: 0 });
      return;
    }
    const boxes: Rect[] = [
      ...activeGraph.nodes.map((node) => nodeRect(node)),
      ...boundaryRects(activeGraph.boundaries, activeGraph.nodes).map((box) => ({
        id: box.label,
        x: box.x,
        y: box.y,
        w: box.w,
        h: box.h,
      })),
    ];
    const bounds = boundsOf(boxes);
    const pad = 48;
    const k = clamp(
      Math.min((w - pad * 2) / Math.max(bounds.w, 1), (h - pad * 2) / Math.max(bounds.h, 1)),
      MIN_SCALE,
      1.45,
    );
    const x = (w - bounds.w * k) / 2 - bounds.x * k;
    const y = (h - bounds.h * k) / 2 - bounds.y * k;
    applyTf({ k, x, y });
  }, [activeGraph, applyTf]);

  const zoomAt = useCallback(
    (px: number, py: number, factor: number) => {
      const current = tfRef.current;
      const newK = clamp(current.k * factor, MIN_SCALE, MAX_SCALE);
      if (newK === current.k) return;
      const worldX = (px - current.x) / current.k;
      const worldY = (py - current.y) / current.k;
      applyTf({ k: newK, x: px - worldX * newK, y: py - worldY * newK });
    },
    [applyTf],
  );

  const zoomAtCenter = useCallback(
    (factor: number) => {
      const { w, h } = sizeRef.current;
      zoomAt(w / 2, h / 2, factor);
    },
    [zoomAt],
  );

  // Measure the canvas container (resilient in jsdom where dimensions are zero).
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => {
      const box = element.getBoundingClientRect();
      const w = box.width > 0 ? box.width : 960;
      const h = box.height > 0 ? box.height : 620;
      if (w !== sizeRef.current.w || h !== sizeRef.current.h) {
        sizeRef.current = { w, h };
        // force a fit recomputation with the new measured viewport
        if (activeGraph.nodes.length > 0) {
          const boxes: Rect[] = [
            ...activeGraph.nodes.map((node) => nodeRect(node)),
            ...boundaryRects(activeGraph.boundaries, activeGraph.nodes).map((b) => ({
              id: b.label,
              x: b.x,
              y: b.y,
              w: b.w,
              h: b.h,
            })),
          ];
          const bounds = boundsOf(boxes);
          const pad = 48;
          const k = clamp(
            Math.min((w - pad * 2) / Math.max(bounds.w, 1), (h - pad * 2) / Math.max(bounds.h, 1)),
            MIN_SCALE,
            1.45,
          );
          applyTf({ k, x: (w - bounds.w * k) / 2 - bounds.x * k, y: (h - bounds.h * k) / 2 - bounds.y * k });
        }
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => measure());
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [activeGraph, applyTf]);

  // Fit automatically when the graph (view / scenario / perspective) changes.
  useEffect(() => {
    fit();
  }, [fit]);

  // Fit when the SummaryBar "Reset Fit" control requests it.
  const lastFitSignal = useRef(fitSignal);
  useEffect(() => {
    if (fitSignal !== lastFitSignal.current) {
      lastFitSignal.current = fitSignal;
      fit();
    }
  }, [fit, fitSignal]);

  const detail = detailAt(tf.k);

  // ------------------------------------------------------------------ pointer & keyboard

  const pointToSvg = (clientX: number, clientY: number): [number, number] => {
    const box = svgRef.current?.getBoundingClientRect();
    return [clientX - (box?.left ?? 0), clientY - (box?.top ?? 0)];
  };

  const startPinchIfNeeded = () => {
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
      return;
    }
    const points = [...pointersRef.current.values()];
    const a = points[0];
    const b = points[1];
    if (!a || !b) {
      pinchRef.current = null;
      return;
    }
    const [midX, midY] = pointToSvg((a.x + b.x) / 2, (a.y + b.y) / 2);
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const current = tfRef.current;
    pinchRef.current = {
      dist,
      k: current.k,
      worldX: (midX - current.x) / current.k,
      worldY: (midY - current.y) / current.k,
      midX,
      midY,
    };
    panRef.current = null;
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 1) {
      movedRef.current = false;
      panRef.current = { pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY };
    } else {
      startPinchIfNeeded();
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // jsdom does not implement pointer capture; dragging still works while inside the canvas.
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointersRef.current.size >= 2 && pinchRef.current) {
      const points = [...pointersRef.current.values()];
      const a = points[0];
      const b = points[1];
      if (!a || !b) return;
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const pinch = pinchRef.current;
      if (dist <= 0 || pinch.dist <= 0) return;
      const nextK = clamp(pinch.k * (dist / pinch.dist), MIN_SCALE, MAX_SCALE);
      movedRef.current = true;
      applyTf({
        k: nextK,
        x: pinch.midX - pinch.worldX * nextK,
        y: pinch.midY - pinch.worldY * nextK,
      });
      return;
    }

    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.lastX;
    const dy = event.clientY - pan.lastY;
    if (dx === 0 && dy === 0) return;
    panRef.current = { pointerId: pan.pointerId, lastX: event.clientX, lastY: event.clientY };
    if (Math.abs(dx) + Math.abs(dy) > 1) movedRef.current = true;
    applyTf((previous) => ({ ...previous, x: previous.x + dx, y: previous.y + dy }));
  };

  const handlePointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    pointersRef.current.delete(event.pointerId);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore unsupported pointer capture
    }
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 1) {
      const remaining = [...pointersRef.current.entries()][0];
      if (remaining) {
        panRef.current = {
          pointerId: remaining[0],
          lastX: remaining[1].x,
          lastY: remaining[1].y,
        };
      }
    } else if (pointersRef.current.size === 0) {
      panRef.current = null;
    }
  };

  const handleWheel = (event: ReactWheelEvent<SVGSVGElement>) => {
    event.preventDefault();
    const [px, py] = pointToSvg(event.clientX, event.clientY);
    const factor = Math.exp(-event.deltaY * 0.0015);
    zoomAt(px, py, factor);
  };

  const handleBackgroundClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (event.target !== event.currentTarget) return;
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }
    onSelect?.(null);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }
    const step = 48;
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoomAtCenter(ZOOM_STEP);
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      zoomAtCenter(1 / ZOOM_STEP);
    } else if (event.key === '0') {
      event.preventDefault();
      fit();
    } else if (event.key === 'Escape' && innerMap && onExitInnerMap) {
      event.preventDefault();
      onExitInnerMap();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      applyTf((previous) => ({ ...previous, x: previous.x + step }));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      applyTf((previous) => ({ ...previous, x: previous.x - step }));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      applyTf((previous) => ({ ...previous, y: previous.y + step }));
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      applyTf((previous) => ({ ...previous, y: previous.y - step }));
    }
  };

  const zoomPercent = Math.round(tf.k * 100);
  const detailLabel = detail === 'labels' ? 'Labels only' : detail === 'sources' ? 'Source citations' : 'Normal';
  const focusedLabel = focusId
    ? activeGraph.nodes.find((node) => node.id === focusId)?.label ?? focusId
    : null;
  const placedPills: { x: number; y: number; w: number; h: number }[] = [];

  return (
    <div
      ref={containerRef}
      className="relative h-full min-h-[380px] w-full overflow-hidden bg-app outline-none"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onPointerDownCapture={() => {
        containerRef.current?.focus({ preventScroll: true });
      }}
      role="group"
      aria-label={heading ? `Architecture explorer canvas — ${heading}` : 'Architecture explorer canvas'}
      data-testid="explorer-canvas"
      data-detail={detail}
    >
      <svg
        ref={svgRef}
        className="absolute inset-0 h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
        width="100%"
        height="100%"
        role="group"
        aria-label="Architecture diagram"
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClick={handleBackgroundClick}
      >
        <defs>
          {(Object.keys(TONE_COLOR) as Tone[]).map((tone) => (
            <marker
              key={tone}
              id={`${markerId}-${tone}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="8"
              markerHeight="8"
              orient="auto"
              markerUnits="userSpaceOnUse"
            >
              <path d="M1 1.5 9 5 1 8.5 Z" fill={TONE_COLOR[tone]} />
            </marker>
          ))}
        </defs>

        <g transform={`translate(${tf.x} ${tf.y}) scale(${tf.k})`}>
          {/* Boundaries / regions */}
          {regionBoxes.map((box) => {
            const isUnmapped = box.label === 'Unmapped changed files';
            const dashProps = isUnmapped ? { strokeDasharray: '8 5' } : {};
            return (
              <g key={box.label} data-boundary={box.label} data-boundary-kind={isUnmapped ? 'unmapped' : 'region'}>
                <rect
                  x={box.x}
                  y={box.y}
                  width={box.w}
                  height={box.h}
                  rx={10}
                  fill={isUnmapped ? 'var(--sv-fail-bg)' : 'var(--sv-surface-sunken)'}
                  fillOpacity={isUnmapped ? 0.55 : 0.45}
                  stroke={isUnmapped ? 'var(--sv-fail-fg)' : 'var(--sv-border-strong)'}
                  strokeWidth={isUnmapped ? 1.6 : 1.2}
                  {...dashProps}
                />
                <text
                  x={box.x + 12}
                  y={box.y + 18}
                  fontSize={11}
                  fontWeight={600}
                  fill={isUnmapped ? 'var(--sv-fail-fg)' : 'var(--sv-text-muted)'}
                >
                  {box.label}
                </text>
              </g>
            );
          })}

          {/* Edges */}
          {activeGraph.edges.map((edge) => {
            const path = paths.get(edge.id);
            if (!path) return null;
            const appearance = edgeAppearance(edge, view);
            const d = pathData(path.points);
            const isSelected = selected?.kind === 'edge' && selected.id === edge.id;
            const isHot = hotEdges?.has(edge.id) ?? false;
            const dimmed = bright !== null && !(bright.has(edge.id) || (bright.has(edge.from) && bright.has(edge.to)));
            const tone: Tone = isHot ? 'hot' : appearance.tone;
            const dashProps = appearance.dash !== undefined ? { strokeDasharray: appearance.dash } : {};
            return (
              <g
                key={edge.id}
                data-edge-id={edge.id}
                data-edge-from={edge.from}
                data-edge-to={edge.to}
                data-state={appearance.state}
                data-delta={edge.delta ?? ''}
                data-view={view}
                data-selected={isSelected ? 'true' : 'false'}
                data-hot={isHot ? 'true' : 'false'}
                opacity={dimmed ? 0.12 : 1}
                className="cursor-pointer"
                role="button"
                aria-label={`Connection ${edge.label || edge.id} — ${appearance.state}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect?.({ kind: 'edge', id: edge.id });
                }}
                onPointerDown={(event) => {
                  event.stopPropagation();
                }}
              >
                {isHot ? (
                  <path d={d} fill="none" stroke="var(--sv-info-fg)" strokeWidth={6} opacity={0.25} pointerEvents="none" />
                ) : null}
                {isSelected ? (
                  <path d={d} fill="none" stroke="var(--sv-focus)" strokeWidth={6} opacity={0.18} pointerEvents="none" />
                ) : null}
                <path d={d} fill="none" stroke="transparent" strokeWidth={14} pointerEvents="stroke" />
                <path
                  d={d}
                  fill="none"
                  stroke={TONE_COLOR[tone]}
                  strokeWidth={isHot ? 3.2 : appearance.width}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  markerEnd={`url(#${markerId}-${tone})`}
                  pointerEvents="none"
                  {...dashProps}
                />
              </g>
            );
          })}

          {/* Edge labels & delta status pills */}
          {detail !== 'labels'
            ? activeGraph.edges.map((edge) => {
                const path = paths.get(edge.id);
                if (!path) return null;
                const placement = placements.get(edge.id) ?? null;
                const labelText = edge.label.trim();
                const appearance = edgeAppearance(edge, view);
                const chip = appearance.chip;
                const nodes: ReactNode[] = [];
                if (labelText.length > 0 && placement) {
                  nodes.push(
                    <g key={`${edge.id}-label`} data-edge-label={edge.id} pointerEvents="none">
                      <rect
                        x={placement.x - placement.w / 2}
                        y={placement.y - placement.h / 2}
                        width={placement.w}
                        height={placement.h}
                        rx={3}
                        fill="var(--sv-surface)"
                        stroke="var(--sv-border)"
                        strokeWidth={1}
                      />
                      <text
                        x={placement.x}
                        y={placement.y}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={placement.fs}
                        fill="var(--sv-text-2)"
                      >
                        {labelText}
                      </text>
                    </g>,
                  );
                }
                if (chip) {
                  const cw = chipWidth(chip.label);
                  const ch = 16;
                  const cx = placement ? placement.x : path.mid[0];
                  const hitsNode = (yCenter: number) =>
                    rects.some(
                      (r) =>
                        cx - cw / 2 < r.x + r.w + 4 &&
                        cx + cw / 2 > r.x - 4 &&
                        yCenter - 8 < r.y + r.h + 4 &&
                        yCenter + 8 > r.y - 24,
                    );
                  const hitsPill = (yCenter: number) =>
                    placedPills.some(
                      (pill) =>
                        cx - cw / 2 < pill.x + pill.w / 2 + 4 &&
                        cx + cw / 2 > pill.x - pill.w / 2 - 4 &&
                        yCenter - ch / 2 < pill.y + pill.h / 2 + 3 &&
                        yCenter + ch / 2 > pill.y - pill.h / 2 - 3,
                    );
                  const belowY = placement ? placement.y + placement.h / 2 + 11 : path.mid[1];
                  const aboveY = placement ? placement.y - placement.h / 2 - 11 : path.mid[1];
                  let cy = placement && hitsNode(belowY) && !hitsNode(aboveY) ? aboveY : belowY;
                  for (let step = 0; step < 4 && hitsPill(cy); step += 1) {
                    const altBelow = belowY + (step + 1) * 18;
                    const altAbove = aboveY - step * 18;
                    if (!hitsNode(altBelow) && !hitsPill(altBelow)) {
                      cy = altBelow;
                      break;
                    }
                    if (!hitsNode(altAbove) && !hitsPill(altAbove)) {
                      cy = altAbove;
                      break;
                    }
                    cy = altBelow;
                  }
                  placedPills.push({ x: cx, y: cy, w: cw, h: ch });
                  nodes.push(
                    <g key={`${edge.id}-chip`} data-edge-pill={edge.id} pointerEvents="none">
                      <rect
                        x={Math.round(cx - cw / 2)}
                        y={Math.round(cy - 8)}
                        width={cw}
                        height={16}
                        rx={3}
                        fill={chip.bg}
                        stroke={chip.border}
                        strokeWidth={1}
                      />
                      <text
                        x={Math.round(cx)}
                        y={Math.round(cy + 0.5)}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={9.5}
                        fontWeight={500}
                        fill={chip.fg}
                      >
                        {chip.label}
                      </text>
                    </g>,
                  );
                }
                return nodes.length > 0 ? (
                  <g key={`${edge.id}-decor`} data-edge-decor={edge.id}>
                    {nodes}
                  </g>
                ) : null;
              })
            : null}

          {/* Nodes */}
          {activeGraph.nodes.map((node) => {
            const ghostTargetId = ghostTargetById.get(node.id);
            const isGhost = ghostTargetId !== undefined;
            const state = primaryState(node, view);
            const style = isGhost
              ? { fill: 'var(--sv-surface-sunken)', stroke: 'var(--sv-text-muted)', dash: '5 4', width: 1.2 }
              : node.hasPolicyViolation
                ? nodeStyle('violation')
                : nodeStyle(state);
            const chips = isGhost ? [] : chipsForNode(node, state);
            const isSelected = selected?.kind === 'node' && selected.id === node.id;
            const isHot = hotNodes?.has(node.id) ?? false;
            const dimmed = bright !== null && !bright.has(node.id);
            const w = node.size[0];
            const h = node.size[1];
            const dashProps = style.dash !== undefined ? { strokeDasharray: style.dash } : {};
            const firstSource: SourceRef | undefined = node.sources[0];
            const sourceText = firstSource ? formatSource(firstSource) : 'No source citation';
            const sourceFont = Math.max(6.5, Math.min(9, (w - 48) / Math.max(sourceText.length * 0.58, 1)));

            let cursor = w - 4;
            const chipElements = chips.map((chip, index) => {
              const cw = chipWidth(chip.label);
              const x = cursor - cw;
              cursor = x - 4;
              return (
                <g key={`${chip.label}-${index}`} data-chip={chip.label}>
                  <rect
                    x={x}
                    y={-21}
                    width={cw}
                    height={16}
                    rx={3}
                    fill={chip.bg}
                    stroke={chip.border}
                    strokeWidth={1}
                  />
                  <text
                    x={x + cw / 2}
                    y={-9.5}
                    textAnchor="middle"
                    fontSize={9.5}
                    fontWeight={500}
                    fill={chip.fg}
                  >
                    {chip.label}
                  </text>
                </g>
              );
            });

            const displayTag = isGhost ? `EXT · ${node.tag}` : node.hasChildren ? `${node.tag} ↳` : node.tag;
            const tagWidth = detail === 'labels' ? 0 : displayTag.length * 5.6 + 14;
            const maxLabelChars =
              detail === 'labels'
                ? Math.max(6, Math.floor((w - 52) / 7))
                : Math.max(5, Math.floor((w - 48 - tagWidth) / 6.6));
            const labelText = truncate(node.label, maxLabelChars);

            return (
              <g
                key={node.id}
                data-node-id={node.id}
                data-node-kind={node.kind}
                data-delta={node.delta ?? ''}
                data-state={state}
                data-view={view}
                data-selected={isSelected ? 'true' : 'false'}
                data-hot={isHot ? 'true' : 'false'}
                data-has-invalid-evidence={node.hasInvalidEvidence ? 'true' : 'false'}
                data-has-children={node.hasChildren ? 'true' : 'false'}
                data-ghost-id={ghostTargetId ?? undefined}
                transform={`translate(${node.pos[0]} ${node.pos[1]})`}
                opacity={dimmed ? 0.18 : isGhost ? 0.85 : 1}
                className="cursor-pointer"
                role="button"
                aria-label={
                  isGhost
                    ? `External neighbour ${node.label} — return to overview`
                    : `${node.label} — ${stateLabels[state]}`
                }
                onClick={(event) => {
                  event.stopPropagation();
                  if (isGhost) {
                    onSelectGhost?.(ghostTargetId);
                  } else {
                    onSelect?.({ kind: 'node', id: node.id });
                  }
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  if (isGhost) {
                    onSelectGhost?.(ghostTargetId);
                  } else if (node.hasChildren && onEnterComponent) {
                    onEnterComponent(node.id);
                  } else {
                    onFocus?.(node.id);
                  }
                }}
                onPointerDown={(event) => {
                  event.stopPropagation();
                }}
              >
                {detail !== 'labels' ? chipElements : null}
                {isHot ? (
                  <rect
                    x={-7}
                    y={-7}
                    width={w + 14}
                    height={h + 14}
                    rx={11}
                    fill="none"
                    stroke="var(--sv-info-fg)"
                    strokeWidth={2.4}
                    strokeDasharray="5 3"
                  />
                ) : null}
                {isSelected ? (
                  <rect
                    x={-4}
                    y={-4}
                    width={w + 8}
                    height={h + 8}
                    rx={9}
                    fill="none"
                    stroke="var(--sv-focus)"
                    strokeWidth={2}
                  />
                ) : null}
                <rect
                  x={0}
                  y={0}
                  width={w}
                  height={h}
                  rx={6}
                  fill={style.fill}
                  stroke={style.stroke}
                  strokeWidth={style.width}
                  {...dashProps}
                />
                <g transform="translate(12 14)" style={{ color: 'var(--sv-text-2)' }}>
                  <TypeGlyph type={node.type} brand={node.icon} size={16} />
                </g>
                {detail === 'labels' ? (
                  <text x={38} y={37} fontSize={13} fontWeight={600} fill="var(--sv-text)">
                    {labelText}
                  </text>
                ) : (
                  <>
                    <text x={38} y={23} fontSize={12.5} fontWeight={600} fill="var(--sv-text)">
                      {labelText}
                    </text>
                    <text
                      x={w - 9}
                      y={17}
                      textAnchor="end"
                      fontSize={9}
                      fontFamily="var(--sv-font-mono)"
                      fill="var(--sv-text-muted)"
                    >
                      {displayTag}
                    </text>
                    {node.sublabel.length > 0 ? (
                      <text
                        x={38}
                        y={39}
                        fontSize={10}
                        fill="var(--sv-text-muted)"
                      >
                        {truncate(node.sublabel, Math.max(6, Math.floor((w - 48) / 5.3)))}
                      </text>
                    ) : null}
                    {detail === 'sources' ? (
                      <text
                        x={38}
                        y={h - 9}
                        fontSize={sourceFont}
                        fontFamily="var(--sv-font-mono)"
                        fill={firstSource ? 'var(--sv-info-fg)' : 'var(--sv-text-muted)'}
                        data-node-source={node.id}
                      >
                        {sourceText}
                      </text>
                    ) : null}
                  </>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {activeGraph.nodes.length === 0 ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-small text-ink-muted">
          No elements to display in this view.
        </div>
      ) : null}

      {innerMap || focusedLabel ? (
        <div className="pointer-events-auto absolute left-3 top-3 flex flex-wrap items-center gap-2">
          {innerMap ? (
            <nav
              aria-label="Component drill-down breadcrumb"
              data-testid="inner-map-breadcrumb"
              className="flex items-center gap-1.5 rounded-sm border border-line bg-surface px-2.5 py-1 text-caption text-ink-2 shadow-overlay"
            >
              <button
                type="button"
                onClick={() => onExitInnerMap?.()}
                className="font-medium text-ink underline-offset-2 hover:underline"
              >
                Overview
              </button>
              <span aria-hidden="true" className="text-ink-muted">/</span>
              <span className="font-semibold text-ink">{innerMap.parent.label}</span>
              <span className="ml-1 text-ink-muted">(Esc to exit)</span>
            </nav>
          ) : null}
          {focusedLabel ? (
            <div className="flex items-center gap-2 rounded-sm border border-line bg-surface px-2 py-1 text-caption text-ink-2 shadow-overlay">
              <span>
                Focus: <span className="font-medium text-ink">{focusedLabel}</span>
              </span>
              <button
                type="button"
                onClick={() => onFocus?.(null)}
                className="rounded-sm border border-line px-1.5 py-0.5 text-caption text-ink-2 hover:bg-hover"
              >
                Clear focus
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-md border border-line bg-surface p-1 shadow-overlay">
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out (−)"
          onClick={() => zoomAtCenter(1 / ZOOM_STEP)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-body text-ink-2 hover:bg-hover"
        >
          −
        </button>
        <span
          data-testid="zoom-readout"
          className="min-w-[46px] text-center font-mono text-caption tabular-nums text-ink-2"
          aria-live="polite"
        >
          {zoomPercent}%
        </span>
        <button
          type="button"
          aria-label="Zoom in"
          title="Zoom in (+)"
          onClick={() => zoomAtCenter(ZOOM_STEP)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-body text-ink-2 hover:bg-hover"
        >
          +
        </button>
        <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
        <button
          type="button"
          onClick={fit}
          title="Fit to screen (0)"
          className="rounded-sm px-2 py-1 text-caption font-medium text-ink-2 hover:bg-hover"
        >
          Fit
        </button>
        <span
          data-testid="zoom-detail"
          className="ml-1 hidden rounded-sm bg-sunken px-1.5 py-0.5 text-caption text-ink-muted sm:inline"
          title="Current zoom-based reading depth"
        >
          {detailLabel}
        </span>
      </div>

      {detail === 'sources' && graph.nodes.length > 0 ? (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-sm border border-info-line bg-info-tint px-2 py-1 text-caption text-info">
          Source citations are shown inside nodes at this zoom depth.
        </div>
      ) : null}
    </div>
  );
}

export default ExplorerCanvas;
