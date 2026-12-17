// Adapted from prior personal architecture-workbench code (pure subsets, zero `pg` / `node:*` runtime deps):
// - conformance compare helpers
// - architecture revision helpers
// - proposed candidate authoring guards
// - element-layer validation rules

// ---------------------------------------------------------------------------
// 1. Conformance compare
// ---------------------------------------------------------------------------

/** What the compare says about one component or connection. */
export type ConformanceStatus = 'matched' | 'unmet-planned' | 'unplanned';

export interface ConformanceEntry {
  readonly id: string;
  readonly status: ConformanceStatus;
  /** component | connection — which graph member the row is about. */
  readonly kind: 'component' | 'connection';
}

export interface ConformanceCompare {
  readonly components: readonly ConformanceEntry[];
  readonly connections: readonly ConformanceEntry[];
  /** Unmet-planned ids (the acceptance blocker) and unplanned ids (drift decision items), convenience lists. */
  readonly unmetPlanned: readonly string[];
  readonly unplanned: readonly string[];
}

interface CandidateGraph {
  readonly components?: unknown;
  readonly connections?: unknown;
}

function idsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const id = (entry as { id?: unknown }).id;
    return typeof id === 'string' ? [id] : [];
  });
}

function graphOf(value: unknown): CandidateGraph {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as CandidateGraph) : {};
}

function compareMemberKind(
  proposedIds: readonly string[],
  observedIds: readonly string[],
  kind: 'component' | 'connection',
): ConformanceEntry[] {
  const proposed = new Set(proposedIds);
  const observed = new Set(observedIds);
  // Globally sorted by id: proposed and unplanned members interleave by id, not by status.
  const entries: ConformanceEntry[] = [];
  for (const id of [...new Set([...proposedIds, ...observedIds])].sort()) {
    const inProposed = proposed.has(id);
    const inObserved = observed.has(id);
    entries.push({
      id,
      kind,
      status: inProposed && inObserved ? 'matched' : inProposed ? 'unmet-planned' : 'unplanned',
    });
  }
  return entries;
}

/**
 * The conformance compare. Pure: same inputs, same output (ids sorted). A member present in both graphs matches
 * regardless of field drift — field-level differences are the delta's job; this compare answers the
 * loop's question: what was planned but not built, and what was built but not planned.
 */
export function conformanceCompare(proposedGraph: unknown, observedGraph: unknown): ConformanceCompare {
  const proposed = graphOf(proposedGraph);
  const observed = graphOf(observedGraph);
  const components = compareMemberKind(idsOf(proposed.components), idsOf(observed.components), 'component');
  const connections = compareMemberKind(idsOf(proposed.connections), idsOf(observed.connections), 'connection');
  const all = [...components, ...connections];
  return {
    components,
    connections,
    unmetPlanned: all.filter((entry) => entry.status === 'unmet-planned').map((entry) => entry.id).sort(),
    unplanned: all.filter((entry) => entry.status === 'unplanned').map((entry) => entry.id).sort(),
  };
}

/** The compare as JSON for the delta row's payload (canonical-friendly: fixed key order, sorted ids). */
export function conformanceCompareJson(compare: ConformanceCompare): Record<string, unknown> {
  return {
    components: compare.components.map((entry) => ({ id: entry.id, status: entry.status })),
    connections: compare.connections.map((entry) => ({ id: entry.id, status: entry.status })),
    unmetPlanned: [...compare.unmetPlanned].sort(),
    unplanned: [...compare.unplanned].sort(),
  };
}

// ---------------------------------------------------------------------------
// 2. Changed-file mapping & observed-dependency provenance
// ---------------------------------------------------------------------------

export interface MappingComponent {
  readonly id: string;
  readonly sources: readonly { readonly path: string }[];
}

export interface ChangedFileMapping {
  /** Files mapped to the components whose sources cite them, only components with at least one file. */
  readonly byComponent: readonly { readonly componentId: string; readonly files: readonly string[] }[];
  /** Files no component's sources cite — always listed, never dropped. */
  readonly unmapped: readonly string[];
}

/** The components of a stored candidate graph (an empty list for graphs without components, e.g. a plan placeholder). */
export function componentsOfGraph(graph: unknown): readonly MappingComponent[] {
  if (graph === null || typeof graph !== 'object' || Array.isArray(graph)) return [];
  const components = (graph as { components?: unknown }).components;
  if (!Array.isArray(components)) return [];
  return components.flatMap((component): MappingComponent[] => {
    if (component === null || typeof component !== 'object') return [];
    const id = (component as { id?: unknown }).id;
    const sources = (component as { sources?: unknown }).sources;
    if (typeof id !== 'string' || !Array.isArray(sources)) return [];
    const paths = sources.flatMap((source): string[] => {
      const sourcePath =
        source === null || typeof source !== 'object' || Array.isArray(source)
          ? undefined
          : (source as { path?: unknown }).path;
      return typeof sourcePath === 'string' ? [sourcePath] : [];
    });
    return paths.length > 0 ? [{ id, sources: paths.map((file) => ({ path: file })) }] : [];
  });
}

/**
 * Map changed files to components by their sources paths (exact match); everything else lands in the unmapped
 * bucket, so a file is never silently attributed.
 */
export function mapChangedFiles(files: readonly string[], components: readonly MappingComponent[]): ChangedFileMapping {
  const byComponent = components
    .map((component) => ({
      componentId: component.id,
      files: files.filter((file) => component.sources.some((source) => source.path === file)),
    }))
    .filter((entry) => entry.files.length > 0);
  const mapped = new Set(byComponent.flatMap((entry) => entry.files));
  return { byComponent, unmapped: files.filter((file) => !mapped.has(file)) };
}

export interface ConnectionLike {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

export interface ConnectionProvenance {
  /** What an observed view may present as a dependency: ONLY connections the observed graph itself carries. */
  readonly observed: readonly ConnectionLike[];
  /** Connections only the proposed graph carries: planned, never observed. */
  readonly proposedOnly: readonly ConnectionLike[];
}

function connectionsOfGraph(graph: unknown): readonly ConnectionLike[] {
  if (graph === null || typeof graph !== 'object' || Array.isArray(graph)) return [];
  const connections = (graph as { connections?: unknown }).connections;
  if (!Array.isArray(connections)) return [];
  return connections.flatMap((connection): ConnectionLike[] => {
    if (connection === null || typeof connection !== 'object') return [];
    const { id, from, to } = connection as { id?: unknown; from?: unknown; to?: unknown };
    return typeof id === 'string' && typeof from === 'string' && typeof to === 'string' ? [{ id, from, to }] : [];
  });
}

/**
 * A proposed connection is never shown as an observed dependency. The observed dependency list
 * is exactly the observed graph's own connections; a connection that exists only in the proposed graph is
 * returned separately as `proposedOnly` and consumers that render observed dependencies read `observed` only.
 */
export function connectionProvenance(proposedGraph: unknown, observedGraph: unknown): ConnectionProvenance {
  const observed = connectionsOfGraph(observedGraph);
  const observedIds = new Set(observed.map((connection) => connection.id));
  return {
    observed,
    proposedOnly: connectionsOfGraph(proposedGraph).filter((connection) => !observedIds.has(connection.id)),
  };
}

// ---------------------------------------------------------------------------
// 3. Proposed-candidate validation
// ---------------------------------------------------------------------------

/** A plan task as the proposed author receives it: a title and the components it says it affects. */
export interface PlanTaskInput {
  readonly title: string;
  readonly componentIds: readonly string[];
}

/** Typed refusal of a proposed candidate whose plan does not name real components. */
export class ProposedPlanError extends Error {
  constructor(
    readonly code: 'task_without_component' | 'unknown_component' | 'planned_must_be_sourceless',
    message: string,
  ) {
    super(message);
    this.name = 'ProposedPlanError';
  }
}

interface ComponentLike {
  readonly id?: unknown;
  readonly tag?: unknown;
  readonly sources?: unknown;
}

function componentsWithId(graph: unknown): Map<string, ComponentLike> {
  const map = new Map<string, ComponentLike>();
  if (graph === null || typeof graph !== 'object' || Array.isArray(graph)) return map;
  const components = (graph as { components?: unknown }).components;
  if (!Array.isArray(components)) return map;
  for (const component of components) {
    if (component !== null && typeof component === 'object' && !Array.isArray(component)) {
      const candidate = component as ComponentLike;
      if (typeof candidate.id === 'string') map.set(candidate.id, candidate);
    }
  }
  return map;
}

/**
 * Validate the proposed candidate against the current one and the plan:
 * - every plan task carries at least one component id, and each id exists in current or proposed;
 * - a component new in proposed is tagged planned and has no sources (a planned item asserts intent, not evidence);
 * - current components keep their sources.
 */
export function validateProposedCandidate(
  proposedGraph: unknown,
  currentGraph: unknown,
  planTasks: readonly PlanTaskInput[],
): void {
  const current = componentsWithId(currentGraph);
  const proposed = componentsWithId(proposedGraph);
  const known = new Set([...current.keys(), ...proposed.keys()]);
  for (const task of planTasks) {
    if (task.componentIds.length === 0) {
      throw new ProposedPlanError(
        'task_without_component',
        `the plan task "${task.title}" names no component; every task must affect at least one current or proposed component.`,
      );
    }
    for (const id of task.componentIds) {
      if (!known.has(id)) {
        throw new ProposedPlanError(
          'unknown_component',
          `the plan task "${task.title}" names component "${id}", which is in neither the current nor the proposed architecture.`,
        );
      }
    }
  }
  for (const [id, component] of proposed) {
    if (current.has(id)) continue;
    const tag = typeof component.tag === 'string' ? component.tag : null;
    const hasSources = Array.isArray(component.sources) && component.sources.length > 0;
    if (tag !== 'planned' || hasSources) {
      throw new ProposedPlanError(
        'planned_must_be_sourceless',
        `the component "${id}" is new in the proposed architecture: it must be tagged planned and carry no sources (got tag ${JSON.stringify(tag)}${hasSources ? ' with sources' : ', no sources'}).`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 4. Element-layer validation rules (modelled on oh-my-mermaid @ 38ccdb6)
// ---------------------------------------------------------------------------

/** The .omm-style fields an element carries; all optional Markdown strings, size-capped. */
export type ElementField = 'description' | 'context' | 'constraint' | 'concern' | 'todo' | 'note';

export const ELEMENT_FIELDS: readonly ElementField[] = ['description', 'context', 'constraint', 'concern', 'todo', 'note'];
export const ELEMENT_FIELD_LIMIT = 4_000;
export const PERSPECTIVES = ['overall', 'data-flow', 'run-lifecycle', 'external-integrations'] as const;
export type Perspective = (typeof PERSPECTIVES)[number];

/** oh-my-mermaid's node-count rule: a group holds 5-15 children (outside the band is a warning, not an error). */
export const GROUP_CHILD_MIN = 5;
export const GROUP_CHILD_MAX = 15;

/** Typed validation refusal (a ref to a missing element is refused with a typed error). */
export class ElementValidationError extends Error {
  constructor(
    readonly code: 'ref_missing' | 'ref_self' | 'duplicate_child' | 'field_limit' | 'unknown_perspective',
    message: string,
  ) {
    super(message);
    this.name = 'ElementValidationError';
  }
}

export interface ElementInput {
  readonly componentId: string;
  readonly parentComponentId?: string | null;
  readonly isGroup?: boolean;
  readonly fields?: Partial<Record<ElementField, string>>;
  /** @ref links to other elements' component ids. */
  readonly refs?: readonly string[];
  readonly perspectives?: readonly Perspective[];
  /** The commit the element's cited sources were read at. */
  readonly commit?: string | null;
}

/**
 * The .omm validation rules, ported as rules: ref-exists and ref-self are hard errors; node-count per group
 * (5-15) is a warning (returned, not thrown); child ids must be unique; field lengths are capped.
 */
export function validateElementSet(elements: readonly ElementInput[]): { readonly warnings: readonly string[] } {
  const ids = new Set(elements.map((element) => element.componentId));
  const childrenByParent = new Map<string, string[]>();
  for (const element of elements) {
    if (element.fields) {
      for (const [field, value] of Object.entries(element.fields)) {
        if (!ELEMENT_FIELDS.includes(field as ElementField)) continue;
        if (typeof value === 'string' && value.length > ELEMENT_FIELD_LIMIT) {
          throw new ElementValidationError(
            'field_limit',
            `the field ${field} is ${value.length} characters; the limit is ${ELEMENT_FIELD_LIMIT}.`,
          );
        }
      }
    }
    for (const ref of element.refs ?? []) {
      if (!ids.has(ref)) {
        throw new ElementValidationError(
          'ref_missing',
          `element "${element.componentId}" references "${ref}", which does not exist in this revision.`,
        );
      }
      if (ref === element.componentId) {
        throw new ElementValidationError('ref_self', `element "${element.componentId}" references itself.`);
      }
    }
    if (element.parentComponentId != null) {
      const list = childrenByParent.get(element.parentComponentId) ?? [];
      if (list.includes(element.componentId)) {
        throw new ElementValidationError(
          'duplicate_child',
          `"${element.componentId}" is a child of "${element.parentComponentId}" twice.`,
        );
      }
      list.push(element.componentId);
      childrenByParent.set(element.parentComponentId, list);
    }
    for (const perspective of element.perspectives ?? []) {
      if (!PERSPECTIVES.includes(perspective)) {
        throw new ElementValidationError(
          'unknown_perspective',
          `perspective "${perspective}" is not one of ${PERSPECTIVES.join(', ')}.`,
        );
      }
    }
  }
  const warnings: string[] = [];
  for (const [parent, children] of childrenByParent) {
    if (children.length < GROUP_CHILD_MIN || children.length > GROUP_CHILD_MAX) {
      warnings.push(`group "${parent}" holds ${children.length} children; the comfortable band is ${GROUP_CHILD_MIN}-${GROUP_CHILD_MAX}.`);
    }
  }
  return { warnings };
}
