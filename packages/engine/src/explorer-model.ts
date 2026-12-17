// Adapted from prior personal architecture explorer modules (Apache-2.0, see NOTICE.md).
// Generalized to project any EvaluationInput + EvaluationReport without fixture dependencies.

import type {
  ArchitectureSnapshot,
  DependencyKind,
  ElementFields,
  ElementType,
  EvaluationInput,
  EvaluationReport,
  ObservationProvenance,
  SnapshotInnerEdge,
  SnapshotInnerMap,
  SnapshotPerspective,
  SourceCitationCheck,
} from './types.js';

export type ViewId = 'current' | 'proposed' | 'observed' | 'delta';
export const viewIds: readonly ViewId[] = ['current', 'proposed', 'observed', 'delta'];
export const viewLabels: Record<ViewId, string> = {
  current: 'Current',
  proposed: 'Proposed',
  observed: 'Observed',
  delta: 'Delta & Conformance',
};

export type NodeKind = 'source' | 'planned' | 'inferred';
export type EdgeLine = 'solid' | 'dashed' | 'dotted';
export type DeltaStatus = 'added' | 'changed' | 'removed' | 'unchanged' | 'unmet-planned';

export interface SourceRef {
  readonly path: string;
  readonly line: number;
  readonly endLine: number;
}

export interface GraphNode {
  readonly id: string;
  readonly type: ElementType;
  readonly tag: string;
  readonly label: string;
  readonly sublabel: string;
  readonly icon?: string;
  readonly hasChildren?: boolean;
  readonly parent?: string;
  readonly pos: readonly [number, number];
  readonly size: readonly [number, number];
  readonly kind: NodeKind;
  readonly sources: readonly SourceRef[];
  readonly fields: ElementFields;
  readonly delta?: DeltaStatus;
  readonly unplanned?: boolean;
  readonly unmetPlanned?: boolean;
  readonly hasInvalidEvidence?: boolean;
  readonly hasPolicyViolation?: boolean;
  readonly changedFields?: readonly string[];
  readonly evidenceChecks?: readonly SourceCitationCheck[];
  readonly provenance?: ObservationProvenance;
}

export interface GraphEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly line: EdgeLine;
  readonly emphasis: boolean;
  readonly delta?: DeltaStatus;
  readonly unplanned?: boolean;
  readonly unmetPlanned?: boolean;
  readonly violation?: boolean;
  readonly changedFields?: readonly string[];
  readonly dependencyKind?: DependencyKind;
  readonly provenance?: ObservationProvenance;
  readonly sources?: readonly SourceRef[];
  readonly evidenceChecks?: readonly SourceCitationCheck[];
}

export interface GraphBoundary {
  readonly label: string;
  readonly wraps: readonly string[];
}

export interface Graph {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly boundaries: readonly GraphBoundary[];
}

export type StateKey =
  | 'source'
  | 'planned'
  | 'inferred'
  | 'added'
  | 'changed'
  | 'removed'
  | 'unplanned'
  | 'unmet-planned'
  | 'violation';

export const stateLabels: Record<StateKey, string> = {
  source: 'Source-backed',
  planned: 'Planned',
  inferred: 'Inferred',
  added: 'Added',
  changed: 'Changed',
  removed: 'Removed',
  unplanned: 'Unplanned',
  'unmet-planned': 'Missing (planned)',
  violation: 'Policy violation',
};

const ELEMENT_TYPES: readonly ElementType[] = [
  'frontend',
  'backend',
  'security',
  'database',
  'cloud',
  'messagebus',
  'external',
];

const typeTags: Record<ElementType, string> = {
  frontend: 'FE',
  backend: 'SVC',
  security: 'SEC',
  database: 'DB',
  cloud: 'CLD',
  messagebus: 'BUS',
  external: 'EXT',
};

function elementTypeOf(value: unknown): ElementType {
  return typeof value === 'string' && (ELEMENT_TYPES as readonly string[]).includes(value)
    ? (value as ElementType)
    : 'backend';
}

function posOf(value: unknown, row: unknown, col: unknown, fallbackIndex: number): readonly [number, number] {
  if (Array.isArray(value) && value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
    return [value[0], value[1]];
  }
  if (typeof col === 'number' && typeof row === 'number') {
    return [40 + col * 260, 40 + row * 140];
  }
  return [40 + (fallbackIndex % 4) * 240, 60 + Math.floor(fallbackIndex / 4) * 140];
}

function sizeOf(value: unknown): readonly [number, number] {
  if (Array.isArray(value) && value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
    return [value[0], value[1]];
  }
  return [200, 64];
}

function sourcesOf(value: unknown): readonly SourceRef[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((source): SourceRef[] => {
    if (source === null || typeof source !== 'object' || Array.isArray(source)) return [];
    const path = (source as { path?: unknown }).path;
    if (typeof path !== 'string') return [];
    const line = (source as { line?: unknown }).line;
    const end = (source as { end_line?: unknown; endLine?: unknown }).end_line ?? (source as { endLine?: unknown }).endLine;
    const startLine = typeof line === 'number' ? line : 0;
    const endLine = typeof end === 'number' ? end : startLine;
    return [{ path, line: startLine, endLine }];
  });
}

function lineOf(value: unknown, fromKind?: NodeKind, toKind?: NodeKind, dependencyKind?: unknown): EdgeLine {
  if (value === 'dashed') return 'dashed';
  if (value === 'dotted') return 'dotted';
  if (fromKind === 'planned' || toKind === 'planned') return 'dashed';
  if (dependencyKind === 'type-only') return 'dotted';
  if (fromKind === 'inferred' || toKind === 'inferred') return 'dotted';
  return 'solid';
}

function provenanceOf(value: unknown): ObservationProvenance | undefined {
  return value === 'extracted' || value === 'authored' || value === 'inferred' ? value : undefined;
}

function dependencyKindOf(value: unknown): DependencyKind | undefined {
  return value === 'value' || value === 'type-only' || value === 'mixed' ? value : undefined;
}

export function graphFromCandidate(
  candidate: ArchitectureSnapshot | unknown,
  evidenceByComponent: Readonly<Record<string, readonly SourceCitationCheck[]>> = {},
  evidenceByConnection: Readonly<Record<string, readonly SourceCitationCheck[]>> = {},
): Graph {
  const raw = (candidate === null || typeof candidate !== 'object' || Array.isArray(candidate)
    ? {}
    : candidate) as {
    components?: unknown;
    connections?: unknown;
    boundaries?: unknown;
    innerMaps?: unknown;
  };
  const components = Array.isArray(raw.components) ? raw.components : [];
  const connections = Array.isArray(raw.connections) ? raw.connections : [];
  const boundaries = Array.isArray(raw.boundaries) ? raw.boundaries : [];
  const innerMaps =
    raw.innerMaps && typeof raw.innerMaps === 'object' && !Array.isArray(raw.innerMaps)
      ? (raw.innerMaps as Record<string, unknown>)
      : null;

  const nodes: GraphNode[] = [];
  for (let index = 0; index < components.length; index += 1) {
    const component = components[index] as Record<string, unknown> | null;
    if (!component || typeof component !== 'object') continue;
    const id = typeof component.id === 'string' ? component.id : null;
    if (id === null) continue;
    const type = elementTypeOf(component.type);
    const sources = sourcesOf(component.sources);
    const tag = typeof component.tag === 'string' && component.tag.length > 0 ? component.tag : typeTags[type];
    const kind: NodeKind = component.tag === 'planned' ? 'planned' : sources.length > 0 ? 'source' : 'inferred';
    const checks = evidenceByComponent[id];
    const provenance = provenanceOf(component.provenance);
    const icon = typeof component.icon === 'string' && component.icon.length > 0 ? component.icon : undefined;
    const innerDef = innerMaps && Object.hasOwn(innerMaps, id) ? (innerMaps[id] as { children?: unknown } | undefined) : undefined;
    const hasChildren = Array.isArray(innerDef?.children) && innerDef.children.length > 0;
    const fields =
      component.fields && typeof component.fields === 'object' && !Array.isArray(component.fields)
        ? (component.fields as ElementFields)
        : {};
    nodes.push({
      id,
      type,
      tag,
      label: typeof component.label === 'string' ? component.label : id,
      sublabel: typeof component.sublabel === 'string' ? component.sublabel : '',
      ...(icon !== undefined ? { icon } : {}),
      ...(hasChildren ? { hasChildren: true } : {}),
      pos: posOf(component.pos, component.row, component.col, index),
      size: sizeOf(component.size),
      kind,
      sources,
      fields,
      ...(checks ? { evidenceChecks: checks } : {}),
      ...(provenance ? { provenance } : {}),
    });
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges: GraphEdge[] = [];
  for (const rawEdge of connections) {
    if (!rawEdge || typeof rawEdge !== 'object') continue;
    const connection = rawEdge as Record<string, unknown>;
    const id = typeof connection.id === 'string' ? connection.id : null;
    const from = typeof connection.from === 'string' ? connection.from : null;
    const to = typeof connection.to === 'string' ? connection.to : null;
    if (id === null || from === null || to === null || !byId.has(from) || !byId.has(to)) continue;
    const dependencyKind = dependencyKindOf(connection.dependencyKind);
    const provenance = provenanceOf(connection.provenance);
    const sources = sourcesOf(connection.sources);
    const checks = evidenceByConnection[id];
    edges.push({
      id,
      from,
      to,
      label: typeof connection.label === 'string' ? connection.label : '',
      line: lineOf(connection.variant, byId.get(from)?.kind, byId.get(to)?.kind, dependencyKind),
      emphasis: connection.variant === 'emphasis',
      ...(dependencyKind ? { dependencyKind } : {}),
      ...(provenance ? { provenance } : {}),
      ...(sources.length > 0 ? { sources } : {}),
      ...(checks ? { evidenceChecks: checks } : {}),
    });
  }

  const regions: GraphBoundary[] = [];
  for (const rawBoundary of boundaries) {
    if (!rawBoundary || typeof rawBoundary !== 'object') continue;
    const boundary = rawBoundary as Record<string, unknown>;
    const label = typeof boundary.label === 'string' ? boundary.label : null;
    const wraps = Array.isArray(boundary.wraps)
      ? boundary.wraps.filter((id): id is string => typeof id === 'string' && byId.has(id))
      : [];
    if (label !== null && wraps.length > 0) {
      regions.push({ label, wraps });
    }
  }

  return { nodes, edges, boundaries: regions };
}

export interface ExplorerGraphs {
  readonly current: Graph;
  readonly proposed: Graph;
  readonly observed: Graph;
  readonly delta: Graph;
}

/**
 * Project current, proposed, observed, and conformance-annotated delta graphs from
 * one EvaluationInput + EvaluationReport (one shared evaluation engine for CLI and UI).
 */
export function buildExplorerGraphs(input: EvaluationInput, report: EvaluationReport): ExplorerGraphs {
  const evidenceMap = report.sourceVerification?.byComponent ?? {};
  const connectionEvidenceMap = report.sourceVerification?.byConnection ?? {};
  const current = graphFromCandidate(input.current, evidenceMap);
  const proposed = graphFromCandidate(input.proposed, evidenceMap);
  const observed = graphFromCandidate(input.observed, evidenceMap, connectionEvidenceMap);

  const unmetSet = new Set(report.conformance.unmetPlanned);
  const unplannedSet = new Set(report.conformance.unplanned);
  const violationEdges = new Set(
    report.findings
      .filter((finding) => finding.kind === 'forbidden-dependency' && finding.targetKind === 'connection')
      .map((finding) => finding.targetId),
  );
  const invalidEvidenceComponents = new Set(
    report.findings
      .filter((finding) => finding.kind === 'invalid-source-evidence' && finding.targetKind === 'component')
      .map((finding) => finding.targetId),
  );
  const policyViolationComponents = new Set(
    report.findings
      .filter((finding) => finding.kind === 'policy-violation' && finding.targetKind === 'component')
      .map((finding) => finding.targetId),
  );

  const currentById = new Map(current.nodes.map((node) => [node.id, node]));
  const currentEdgeById = new Map(current.edges.map((edge) => [edge.id, edge]));
  const observedIds = new Set(observed.nodes.map((node) => node.id));
  const observedEdgeIds = new Set(observed.edges.map((edge) => edge.id));

  const deltaNodes: GraphNode[] = observed.nodes.map((node) => {
    const old = currentById.get(node.id);
    const hasInvalidEvidence = invalidEvidenceComponents.has(node.id);
    const hasPolicyViolation = policyViolationComponents.has(node.id);
    if (!old) {
      const unplanned = unplannedSet.has(node.id);
      return {
        ...node,
        delta: 'added',
        unplanned,
        ...(hasInvalidEvidence ? { hasInvalidEvidence: true } : {}),
        ...(hasPolicyViolation ? { hasPolicyViolation: true } : {}),
      };
    }
    const changedFields = (['label', 'sublabel', 'type', 'kind'] as const).filter(
      (field) => old[field] !== node[field],
    );
    return {
      ...node,
      delta: changedFields.length > 0 ? 'changed' : 'unchanged',
      ...(changedFields.length > 0 ? { changedFields } : {}),
      ...(hasInvalidEvidence ? { hasInvalidEvidence: true } : {}),
      ...(hasPolicyViolation ? { hasPolicyViolation: true } : {}),
    };
  });

  // Removed components (present in current, absent in observed)
  for (const old of current.nodes) {
    if (observedIds.has(old.id)) continue;
    deltaNodes.push({ ...old, delta: 'removed' });
  }

  // Unmet-planned components (present in proposed, absent in observed)
  for (const planned of proposed.nodes) {
    if (observedIds.has(planned.id) || !unmetSet.has(planned.id)) continue;
    if (deltaNodes.some((node) => node.id === planned.id)) continue;
    deltaNodes.push({ ...planned, kind: 'planned', delta: 'unmet-planned', unmetPlanned: true });
  }

  const deltaNodeIds = new Set(deltaNodes.map((node) => node.id));

  const deltaEdges: GraphEdge[] = observed.edges.map((edge) => {
    const old = currentEdgeById.get(edge.id);
    const violation = violationEdges.has(edge.id);
    if (!old) {
      const unplanned = unplannedSet.has(edge.id);
      return {
        ...edge,
        delta: 'added',
        unplanned,
        ...(violation ? { violation: true } : {}),
      };
    }
    const changedFields = (['label', 'line', 'from', 'to'] as const).filter((field) => old[field] !== edge[field]);
    return {
      ...edge,
      delta: changedFields.length > 0 ? 'changed' : 'unchanged',
      ...(changedFields.length > 0 ? { changedFields } : {}),
      ...(violation ? { violation: true } : {}),
    };
  });

  for (const old of current.edges) {
    if (observedEdgeIds.has(old.id)) continue;
    if (!deltaNodeIds.has(old.from) || !deltaNodeIds.has(old.to)) continue;
    deltaEdges.push({ ...old, delta: 'removed' });
  }

  // Unmet-planned connections: shown explicitly as dashed unmet-planned overlays in the Delta view
  for (const plannedEdge of proposed.edges) {
    if (observedEdgeIds.has(plannedEdge.id) || !unmetSet.has(plannedEdge.id)) continue;
    if (!deltaNodeIds.has(plannedEdge.from) || !deltaNodeIds.has(plannedEdge.to)) continue;
    deltaEdges.push({
      ...plannedEdge,
      line: 'dashed',
      delta: 'unmet-planned',
      unmetPlanned: true,
    });
  }

  const unmapped = report.changedFiles.unmapped;
  let boundaries = [...observed.boundaries];
  if (unmapped.length > 0) {
    const baseY = deltaNodes.reduce((max, n) => Math.max(max, n.pos[1] + n.size[1]), 200) + 70;
    const fileNodes: GraphNode[] = unmapped.map((file, index) => ({
      id: `unmapped/${index}`,
      type: 'external',
      tag: 'FILE',
      label: file,
      sublabel: 'changed file not mapped to any component',
      pos: [40 + (index % 4) * 230, baseY + Math.floor(index / 4) * 86],
      size: [210, 56],
      kind: 'inferred',
      sources: [],
      fields: {},
      delta: 'added',
      unplanned: true,
    }));
    deltaNodes.push(...fileNodes);
    boundaries = [...boundaries, { label: 'Unmapped changed files', wraps: fileNodes.map((n) => n.id) }];
  }

  return {
    current,
    proposed,
    observed,
    delta: { nodes: deltaNodes, edges: deltaEdges, boundaries },
  };
}

export function primaryState(
  node: Pick<GraphNode, 'kind' | 'delta' | 'unplanned' | 'unmetPlanned' | 'hasPolicyViolation'>,
  view: ViewId,
): StateKey {
  if (view === 'delta') {
    if (node.unmetPlanned) return 'unmet-planned';
    if (node.unplanned) return 'unplanned';
    if (node.hasPolicyViolation) return 'violation';
    if (node.delta === 'added' || node.delta === 'changed' || node.delta === 'removed') return node.delta;
  }
  return node.kind;
}

export function applyPerspective(graph: Graph, perspective: SnapshotPerspective | undefined): Graph {
  if (!perspective || perspective.elements.length === 0) return graph;
  const keep = new Set(perspective.elements);
  const nodes = graph.nodes.filter((node) => keep.has(node.id));
  const ids = new Set(nodes.map((node) => node.id));
  return {
    nodes,
    edges: graph.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
    boundaries: graph.boundaries
      .map((boundary) => ({ ...boundary, wraps: boundary.wraps.filter((id) => ids.has(id)) }))
      .filter((boundary) => boundary.wraps.length > 0),
  };
}

// ---------------------------------------------------------------- reach and route

export interface ReachItem {
  readonly id: string;
  readonly hops: number;
}

function adjacency(graph: Graph, directed: boolean): { out: Map<string, string[]>; into: Map<string, string[]> } {
  const out = new Map<string, string[]>();
  const into = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const edge of graph.edges) {
    push(out, edge.from, edge.to);
    push(into, edge.to, edge.from);
    if (!directed) {
      push(out, edge.to, edge.from);
      push(into, edge.from, edge.to);
    }
  }
  return { out, into };
}

function bfs(start: string, next: Map<string, string[]>, depth: number): ReachItem[] {
  const seen = new Map<string, number>([[start, 0]]);
  let frontier = [start];
  for (let hop = 1; hop <= depth; hop += 1) {
    const upcoming: string[] = [];
    for (const id of frontier) {
      for (const other of next.get(id) ?? []) {
        if (!seen.has(other)) {
          seen.set(other, hop);
          upcoming.push(other);
        }
      }
    }
    frontier = upcoming;
  }
  return [...seen].filter(([id]) => id !== start).map(([id, hops]) => ({ id, hops }));
}

export function reach(graph: Graph, id: string, depth: number): { upstream: ReachItem[]; downstream: ReachItem[] } {
  const { out, into } = adjacency(graph, true);
  const label = (itemId: string) => graph.nodes.find((node) => node.id === itemId)?.label ?? itemId;
  const sort = (items: ReachItem[]) => items.sort((a, b) => a.hops - b.hops || label(a.id).localeCompare(label(b.id)));
  return { upstream: sort(bfs(id, into, depth)), downstream: sort(bfs(id, out, depth)) };
}

export function neighbourhood(graph: Graph, id: string, depth: number): Map<string, number> {
  const { out } = adjacency(graph, false);
  return new Map([[id, 0], ...bfs(id, out, depth).map((item) => [item.id, item.hops] as const)]);
}

export interface Route {
  readonly nodes: string[];
  readonly edges: string[];
}

export function findRoute(graph: Graph, from: string, to: string): Route | null {
  const ids = new Set(graph.nodes.map((node) => node.id));
  if (!ids.has(from) || !ids.has(to)) return null;
  if (from === to) return { nodes: [from], edges: [] };
  const previous = new Map<string, { id: string; edge: string }>();
  const seen = new Set([from]);
  let frontier = [from];
  while (frontier.length > 0 && !seen.has(to)) {
    const upcoming: string[] = [];
    for (const id of frontier) {
      for (const edge of graph.edges) {
        const other = edge.from === id ? edge.to : edge.to === id ? edge.from : null;
        if (other === null || seen.has(other)) continue;
        seen.add(other);
        previous.set(other, { id, edge: edge.id });
        upcoming.push(other);
      }
    }
    frontier = upcoming;
  }
  if (!seen.has(to)) return null;
  const nodes = [to];
  const edges: string[] = [];
  for (let at = to; at !== from; ) {
    const step = previous.get(at)!;
    edges.unshift(step.edge);
    nodes.unshift(step.id);
    at = step.id;
  }
  return { nodes, edges };
}

// ---------------------------------------------------------------- geometry

export interface Rect {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface EdgePath {
  readonly points: [number, number][];
  readonly mid: [number, number];
  readonly blocked: number;
}

const inside = (rect: Rect, x: number, y: number, pad = 0) =>
  x > rect.x - pad && x < rect.x + rect.w + pad && y > rect.y - pad && y < rect.y + rect.h + pad;

export function nodeRect(node: Pick<GraphNode, 'id' | 'pos' | 'size'>): Rect {
  return { id: node.id, x: node.pos[0], y: node.pos[1], w: node.size[0], h: node.size[1] };
}

const segmentClear = (p: [number, number], q: [number, number], obstacles: readonly Rect[], pad: number): boolean => {
  const steps = Math.max(2, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 6));
  for (let i = 0; i <= steps; i += 1) {
    const x = p[0] + (q[0] - p[0]) * (i / steps);
    const y = p[1] + (q[1] - p[1]) * (i / steps);
    if (obstacles.some((rect) => inside(rect, x, y, pad))) return false;
  }
  return true;
};

function detour(a: [number, number], b: [number, number], obstacles: readonly Rect[]): [number, number][] | null {
  const margin = 16;
  const corners: [number, number][] = obstacles
    .flatMap(
      (r) =>
        [
          [r.x - margin, r.y - margin],
          [r.x + r.w + margin, r.y - margin],
          [r.x - margin, r.y + r.h + margin],
          [r.x + r.w + margin, r.y + r.h + margin],
        ] as [number, number][],
    )
    .filter(([x, y]) => !obstacles.some((rect) => inside(rect, x, y, margin - 2)));
  const points: [number, number][] = [a, b, ...corners];
  const dist = points.map(() => Infinity);
  const prev = points.map(() => -1);
  const done = points.map(() => false);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < points.length; i += 1) {
      if (!done[i] && dist[i]! < Infinity && (u < 0 || dist[i]! < dist[u]!)) u = i;
    }
    if (u < 0 || u === 1) break;
    done[u] = true;
    for (let v = 0; v < points.length; v += 1) {
      if (done[v]) continue;
      const w = Math.hypot(points[u]![0] - points[v]![0], points[u]![1] - points[v]![1]);
      if (dist[u]! + w < dist[v]! && segmentClear(points[u]!, points[v]!, obstacles, 4)) {
        dist[v] = dist[u]! + w;
        prev[v] = u;
      }
    }
  }
  if (dist[1] === Infinity) return null;
  const path: [number, number][] = [];
  for (let at = 1; at >= 0; at = prev[at]!) {
    path.unshift(points[at]!);
    if (at === 0) break;
  }
  return path;
}

export function routeEdges(
  rects: readonly Rect[],
  edges: readonly Pick<GraphEdge, 'id' | 'from' | 'to'>[],
): Map<string, EdgePath> {
  const byId = new Map(rects.map((rect) => [rect.id, rect]));
  const result = new Map<string, EdgePath>();
  for (const edge of edges) {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) continue;
    const c1: [number, number] = [a.x + a.w / 2, a.y + a.h / 2];
    const c2: [number, number] = [b.x + b.w / 2, b.y + b.h / 2];
    const others = rects.filter((rect) => rect.id !== a.id && rect.id !== b.id);
    let route: [number, number][] = [c1, c2];
    let blocked = 0;
    if (!segmentClear(c1, c2, others, 8)) {
      const around = detour(c1, c2, others);
      if (around) route = around;
      else blocked = 1;
    }
    const clip = (from: [number, number], to: [number, number], rect: Rect): [number, number] => {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 16; i += 1) {
        const m = (lo + hi) / 2;
        if (inside(rect, from[0] + (to[0] - from[0]) * m, from[1] + (to[1] - from[1]) * m)) lo = m;
        else hi = m;
      }
      return [from[0] + (to[0] - from[0]) * hi, from[1] + (to[1] - from[1]) * hi];
    };
    const points = route.map((p) => [...p] as [number, number]);
    points[0] = clip(route[0]!, route[1]!, a);
    points[points.length - 1] = clip(route[route.length - 1]!, route[route.length - 2]!, b);
    const rounded = points.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10] as [number, number]);
    const lengths = rounded.slice(1).map((p, i) => Math.hypot(p[0] - rounded[i]![0], p[1] - rounded[i]![1]));
    let remaining = lengths.reduce((sum, value) => sum + value, 0) / 2;
    let mid = rounded[0]!;
    for (let i = 0; i < lengths.length; i += 1) {
      if (remaining <= lengths[i]!) {
        const t = remaining / (lengths[i] || 1);
        mid = [
          rounded[i]![0] + (rounded[i + 1]![0] - rounded[i]![0]) * t,
          rounded[i]![1] + (rounded[i + 1]![1] - rounded[i]![1]) * t,
        ];
        break;
      }
      remaining -= lengths[i]!;
    }
    result.set(edge.id, { points: rounded, mid: [Math.round(mid[0]), Math.round(mid[1])], blocked });
  }
  return result;
}

export function boundsOf(rects: readonly Rect[]): { x: number; y: number; w: number; h: number } {
  if (rects.length === 0) return { x: 0, y: 0, w: 1, h: 1 };
  const x0 = Math.min(...rects.map((rect) => rect.x));
  const y0 = Math.min(...rects.map((rect) => rect.y));
  const x1 = Math.max(...rects.map((rect) => rect.x + rect.w));
  const y1 = Math.max(...rects.map((rect) => rect.y + rect.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const boundaryPadding = 24;
export function boundaryRects(
  boundaries: readonly GraphBoundary[],
  nodes: readonly GraphNode[],
): { label: string; x: number; y: number; w: number; h: number }[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return boundaries.flatMap((boundary) => {
    const rects = boundary.wraps.flatMap((id) => {
      const node = byId.get(id);
      return node ? [nodeRect(node)] : [];
    });
    if (rects.length === 0) return [];
    const box = boundsOf(rects);
    return [
      {
        label: boundary.label,
        x: box.x - boundaryPadding,
        y: box.y - boundaryPadding,
        w: box.w + boundaryPadding * 2,
        h: box.h + boundaryPadding * 2,
      },
    ];
  });
}

export type Detail = 'labels' | 'normal' | 'sources';
export const zoomThresholds = { labelsBelow: 0.6, sourcesAbove: 1.35 } as const;
export function detailAt(scale: number): Detail {
  return scale < zoomThresholds.labelsBelow ? 'labels' : scale > zoomThresholds.sourcesAbove ? 'sources' : 'normal';
}

export function formatSource(source: SourceRef): string {
  return source.endLine > source.line ? `${source.path}:${source.line}-${source.endLine}` : `${source.path}:${source.line}`;
}

export interface LabelPlacement {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly fs: number;
}

export function placeLabels(
  rects: readonly Rect[],
  paths: ReadonlyMap<string, EdgePath>,
  edges: readonly Pick<GraphEdge, 'id' | 'label'>[],
  scale: number,
): Map<string, LabelPlacement | null> {
  const result = new Map<string, LabelPlacement | null>();
  const taken: Rect[] = [];
  const want = Math.min(20, Math.max(11, 9 / scale));
  const hits = (box: Rect) =>
    [...rects, ...taken].some(
      (r) => box.x < r.x + r.w + 2 && box.x + box.w > r.x - 2 && box.y < r.y + r.h + 2 && box.y + box.h > r.y - 2,
    );
  for (const edge of edges) {
    const path = paths.get(edge.id);
    if (!path || edge.label.trim() === '') continue;
    const lengths = path.points.slice(1).map((p, i) => Math.hypot(p[0] - path.points[i]![0], p[1] - path.points[i]![1]));
    const total = lengths.reduce((sum, value) => sum + value, 0);
    let placed: LabelPlacement | null = null;
    for (const factor of [1, 0.85, 0.72, 0.6]) {
      const fs = want * factor;
      if (fs * scale < 6.5) break;
      const w = edge.label.length * fs * 0.58 + 12;
      const h = fs * 1.64;
      for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
        let remaining = total * t;
        let x = path.points[0]![0];
        let y = path.points[0]![1];
        for (let i = 0; i < lengths.length; i += 1) {
          if (remaining <= lengths[i]! || i === lengths.length - 1) {
            const u = remaining / (lengths[i] || 1);
            x = path.points[i]![0] + (path.points[i + 1]![0] - path.points[i]![0]) * u;
            y = path.points[i]![1] + (path.points[i + 1]![1] - path.points[i]![1]) * u;
            break;
          }
          remaining -= lengths[i]!;
        }
        const box: Rect = { id: edge.id, x: x - w / 2, y: y - h / 2, w, h };
        if (!hits(box)) {
          placed = { x, y, w, h, fs };
          taken.push(box);
          break;
        }
      }
      if (placed) break;
    }
    result.set(edge.id, placed);
  }
  return result;
}

// ---------------------------------------------------------------- inner maps & finder

export interface Ghost {
  readonly id: string;
  readonly node: GraphNode;
  readonly side: 'upstream' | 'downstream';
}

export interface InnerMapGraph {
  readonly parent: GraphNode;
  readonly nodes: readonly GraphNode[];
  readonly ghosts: readonly Ghost[];
  readonly edges: readonly GraphEdge[];
  readonly boundaries: readonly GraphBoundary[];
}

export interface FinderMatch {
  readonly id: string;
  readonly label: string;
  readonly sublabel: string;
  readonly inside?: string;
  readonly parentId?: string;
  readonly node: GraphNode;
}

function childNodeId(parentId: string, childId: string): string {
  return `${parentId}/${childId}`;
}

function innerNodesFromDef(parent: GraphNode, def: SnapshotInnerMap): GraphNode[] {
  return def.children.map((child, index) => {
    const sources = sourcesOf(child.sources);
    const icon = typeof child.icon === 'string' && child.icon.length > 0 ? child.icon : parent.icon;
    return {
      id: childNodeId(parent.id, child.id),
      type: parent.type,
      tag: parent.tag,
      label: child.label,
      sublabel: child.sublabel ?? '',
      ...(icon !== undefined ? { icon } : {}),
      hasChildren: false,
      parent: parent.id,
      pos: posOf(child.pos, undefined, undefined, index),
      size: sizeOf(child.size ?? [190, 60]),
      kind: sources.length === 0 ? 'inferred' : 'source',
      sources,
      fields: child.fields ?? {},
    };
  });
}

/**
 * Project nested children of `parentId` at their local positions along with external
 * upstream (left) and downstream (right) neighbour components as ghost nodes.
 */
export function buildInnerMap(
  graph: Graph,
  innerMaps: Readonly<Record<string, SnapshotInnerMap>> | undefined,
  parentId: string,
): InnerMapGraph | null {
  if (!innerMaps || !Object.hasOwn(innerMaps, parentId)) return null;
  const def = innerMaps[parentId];
  const parent = graph.nodes.find((node) => node.id === parentId);
  if (!def || !parent || def.children.length === 0) return null;

  const nodes = innerNodesFromDef(parent, def);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges: GraphEdge[] = def.edges
    .filter((edge) => byId.has(childNodeId(parentId, edge.from)) && byId.has(childNodeId(parentId, edge.to)))
    .map((edge) => {
      const fromKey = childNodeId(parentId, edge.from);
      const toKey = childNodeId(parentId, edge.to);
      const fromNode = byId.get(fromKey);
      const toNode = byId.get(toKey);
      const line: EdgeLine =
        fromNode?.kind === 'inferred' || toNode?.kind === 'inferred' ? 'dotted' : 'solid';
      return {
        id: childNodeId(parentId, edge.id),
        from: fromKey,
        to: toKey,
        label: edge.label ?? '',
        line,
        emphasis: false,
      };
    });

  const minX = Math.min(...nodes.map((node) => node.pos[0]));
  const maxX = Math.max(...nodes.map((node) => node.pos[0] + node.size[0]));
  const topById = new Map(graph.nodes.map((node) => [node.id, node]));
  const sides = new Map<string, { side: 'upstream' | 'downstream'; ys: number[] }>();
  const ghostEdges: { edge: SnapshotInnerEdge; ghostId: string; childKey: string; side: 'upstream' | 'downstream' }[] = [];

  for (const edge of def.external ?? []) {
    const childIsTo = byId.has(childNodeId(parentId, edge.to));
    const ghostId = childIsTo ? edge.from : edge.to;
    const childKey = childNodeId(parentId, childIsTo ? edge.to : edge.from);
    const child = byId.get(childKey);
    if (!child || !topById.has(ghostId)) continue;
    const side = childIsTo ? 'upstream' : 'downstream';
    const slot = `${side}:${ghostId}`;
    const entry = sides.get(slot) ?? { side, ys: [] };
    entry.ys.push(child.pos[1] + child.size[1] / 2);
    sides.set(slot, entry);
    ghostEdges.push({ edge, ghostId, childKey, side });
  }

  const ghosts: Ghost[] = [];
  for (const side of ['upstream', 'downstream'] as const) {
    const column = [...sides]
      .filter(([, value]) => value.side === side)
      .map(([slot, value]) => ({
        id: slot.slice(side.length + 1),
        y: value.ys.reduce((sum, y) => sum + y, 0) / value.ys.length,
      }))
      .sort((a, b) => a.y - b.y);
    let floor = -Infinity;
    for (const item of column) {
      const y = Math.max(item.y - 28, floor);
      floor = y + 76;
      const source = topById.get(item.id)!;
      const x = side === 'upstream' ? minX - 250 : maxX + 80;
      const ghost: GraphNode = {
        ...source,
        id: `ghost:${item.id}`,
        pos: [x, y],
        size: [170, 56],
        hasChildren: false,
      };
      ghosts.push({ id: item.id, node: ghost, side });
    }
  }

  for (const item of ghostEdges) {
    const ghostKey = `ghost:${item.ghostId}`;
    const childIsTo = item.side === 'upstream';
    edges.push({
      id: childNodeId(parentId, item.edge.id),
      from: childIsTo ? ghostKey : item.childKey,
      to: childIsTo ? item.childKey : ghostKey,
      label: item.edge.label ?? '',
      line: 'solid',
      emphasis: false,
    });
  }

  return { parent, nodes, ghosts, edges, boundaries: [] };
}

/** Rank top-level components and optional nested inner-map children matching `query`. */
export function findElements(
  graph: Graph,
  query: string,
  innerMaps?: Readonly<Record<string, SnapshotInnerMap>>,
): FinderMatch[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [];
  const pool: FinderMatch[] = [];
  for (const node of graph.nodes) {
    pool.push({ id: node.id, label: node.label, sublabel: node.sublabel, node });
    if (innerMaps && Object.hasOwn(innerMaps, node.id)) {
      const def = innerMaps[node.id];
      if (def && def.children.length > 0) {
        for (const child of innerNodesFromDef(node, def)) {
          pool.push({
            id: child.id,
            label: child.label,
            sublabel: child.sublabel,
            inside: node.label,
            parentId: node.id,
            node: child,
          });
        }
      }
    }
  }
  const rank = (match: FinderMatch): number => {
    const label = match.label.toLowerCase();
    if (label === needle) return 0;
    if (label.startsWith(needle)) return 1;
    if (label.includes(needle) || match.id.toLowerCase().includes(needle)) return 2;
    if (match.sublabel.toLowerCase().includes(needle)) return 3;
    return 9;
  };
  return pool
    .map((match) => ({ match, score: rank(match) }))
    .filter((item) => item.score < 9)
    .sort((a, b) => a.score - b.score || a.match.label.localeCompare(b.match.label))
    .map((item) => item.match);
}
