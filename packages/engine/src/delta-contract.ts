// Adapted from prior personal architecture-workbench code (Apache-2.0, see NOTICE.md).
/** Architecture delta contract. Shapes copied from the archify 3.0.1 receipt (archify/delta/architecture-delta.mjs). */
import { bool, ContractError, integer, list, oneOf, optional, record, text, textOrNull } from './contract-guards.js';

export const COMPONENT_CHANGE_STATUSES = ['added', 'changed', 'evidence-changed', 'removed', 'moved'] as const;
export const CONNECTION_CHANGE_STATUSES = ['added', 'changed', 'removed', 'rerouted'] as const;
export const BOUNDARY_CHANGE_STATUSES = ['added', 'changed', 'removed', 'geometry-changed'] as const;

export type ComponentChangeStatus = (typeof COMPONENT_CHANGE_STATUSES)[number];
export type ConnectionChangeStatus = (typeof CONNECTION_CHANGE_STATUSES)[number];
export type BoundaryChangeStatus = (typeof BOUNDARY_CHANGE_STATUSES)[number];

export interface DeltaSide {
  title: string;
  revision: string | null;
  semanticSha256: string | null;
}

export interface ComponentChange {
  id: string;
  baseLabel: string | null;
  headLabel: string | null;
  status: ComponentChangeStatus;
  changedFields: string[];
}

export interface ConnectionChange {
  id: string;
  base: { from: string; to: string; label: string } | null;
  head: { from: string; to: string; label: string } | null;
  status: ConnectionChangeStatus;
  changedFields: string[];
}

export interface BoundaryChange {
  key: string;
  kind: string;
  label: string;
  status: BoundaryChangeStatus;
  changedFields: string[];
}

export interface ArchitectureDeltaReceipt {
  command: 'compare';
  completeness: 'complete';
  proofLevel: 'revision-pinned' | 'authored';
  base: DeltaSide;
  head: DeltaSide;
  summary: {
    components: { added: number; changed: number; evidenceChanged: number; removed: number; moved: number };
    connections: { added: number; changed: number; removed: number; rerouted: number };
    boundaries: { added: number; changed: number; removed: number; geometryChanged: number };
    presentationChanged: boolean;
    provenanceChanged: boolean;
  };
  changes: {
    components: ComponentChange[];
    connections: ConnectionChange[];
    boundaries: BoundaryChange[];
  };
  limitations: string[];
  artifact?: { sha256: string; bytes: number };
}

function parseSide(value: unknown, path: string): DeltaSide {
  const side = record(value, path);
  return {
    title: text(side.title, `${path}.title`),
    revision: optional(side.revision, `${path}.revision`, textOrNull) ?? null,
    semanticSha256: optional(side.semanticSha256, `${path}.semanticSha256`, textOrNull) ?? null,
  };
}

function parseChangeFields(value: unknown, path: string): string[] {
  return optional(value, path, (entry, entryPath) => list(entry, entryPath, text)) ?? [];
}

function parseComponentChange(value: unknown, path: string): ComponentChange {
  const change = record(value, path);
  return {
    id: text(change.id, `${path}.id`),
    baseLabel: optional(change.baseLabel, `${path}.baseLabel`, textOrNull) ?? null,
    headLabel: optional(change.headLabel, `${path}.headLabel`, textOrNull) ?? null,
    status: oneOf(change.status, `${path}.status`, COMPONENT_CHANGE_STATUSES),
    changedFields: parseChangeFields(change.changedFields, `${path}.changedFields`),
  };
}

function parseConnectionSide(value: unknown, path: string): { from: string; to: string; label: string } {
  const side = record(value, path);
  return {
    from: text(side.from, `${path}.from`),
    to: text(side.to, `${path}.to`),
    label: text(side.label, `${path}.label`),
  };
}

function parseConnectionChange(value: unknown, path: string): ConnectionChange {
  const change = record(value, path);
  return {
    id: text(change.id, `${path}.id`),
    base: change.base === undefined || change.base === null ? null : parseConnectionSide(change.base, `${path}.base`),
    head: change.head === undefined || change.head === null ? null : parseConnectionSide(change.head, `${path}.head`),
    status: oneOf(change.status, `${path}.status`, CONNECTION_CHANGE_STATUSES),
    changedFields: parseChangeFields(change.changedFields, `${path}.changedFields`),
  };
}

function parseBoundaryChange(value: unknown, path: string): BoundaryChange {
  const change = record(value, path);
  return {
    key: text(change.key, `${path}.key`),
    kind: text(change.kind, `${path}.kind`),
    label: text(change.label, `${path}.label`),
    status: oneOf(change.status, `${path}.status`, BOUNDARY_CHANGE_STATUSES),
    changedFields: parseChangeFields(change.changedFields, `${path}.changedFields`),
  };
}

export function parseDeltaReceipt(value: unknown, options: { requireArtifact?: boolean } = {}): ArchitectureDeltaReceipt {
  const receipt = record(value, 'receipt');
  const summary = record(receipt.summary, 'summary');
  const components = record(summary.components, 'summary.components');
  const connections = record(summary.connections, 'summary.connections');
  const boundaries = record(summary.boundaries, 'summary.boundaries');
  const changes = record(receipt.changes, 'changes');

  let parsedArtifact: { sha256: string; bytes: number } | undefined;
  if (receipt.artifact !== undefined || options.requireArtifact === true) {
    const artifact = record(receipt.artifact, 'artifact');
    const sha256 = text(artifact.sha256, 'artifact.sha256');
    if (!/^[a-f0-9]{64}$/.test(sha256)) {
      throw new ContractError('artifact.sha256', 'a 64-character lowercase hexadecimal sha256');
    }
    parsedArtifact = { sha256, bytes: integer(artifact.bytes, 'artifact.bytes') };
  }

  return {
    command: oneOf(receipt.command, 'command', ['compare'] as const),
    completeness: oneOf(receipt.completeness, 'completeness', ['complete'] as const),
    proofLevel: oneOf(receipt.proofLevel, 'proofLevel', ['revision-pinned', 'authored'] as const),
    base: parseSide(receipt.base, 'base'),
    head: parseSide(receipt.head, 'head'),
    summary: {
      components: {
        added: integer(components.added, 'summary.components.added'),
        changed: integer(components.changed, 'summary.components.changed'),
        evidenceChanged: integer(components.evidenceChanged, 'summary.components.evidenceChanged'),
        removed: integer(components.removed, 'summary.components.removed'),
        moved: integer(components.moved, 'summary.components.moved'),
      },
      connections: {
        added: integer(connections.added, 'summary.connections.added'),
        changed: integer(connections.changed, 'summary.connections.changed'),
        removed: integer(connections.removed, 'summary.connections.removed'),
        rerouted: integer(connections.rerouted, 'summary.connections.rerouted'),
      },
      boundaries: {
        added: integer(boundaries.added, 'summary.boundaries.added'),
        changed: integer(boundaries.changed, 'summary.boundaries.changed'),
        removed: integer(boundaries.removed, 'summary.boundaries.removed'),
        geometryChanged: integer(boundaries.geometryChanged, 'summary.boundaries.geometryChanged'),
      },
      presentationChanged: bool(summary.presentationChanged, 'summary.presentationChanged'),
      provenanceChanged: bool(summary.provenanceChanged, 'summary.provenanceChanged'),
    },
    changes: {
      components: list(changes.components, 'changes.components', parseComponentChange),
      connections: list(changes.connections, 'changes.connections', parseConnectionChange),
      boundaries: list(changes.boundaries, 'changes.boundaries', parseBoundaryChange),
    },
    limitations: list(receipt.limitations, 'limitations', text),
    ...(parsedArtifact ? { artifact: parsedArtifact } : {}),
  };
}
