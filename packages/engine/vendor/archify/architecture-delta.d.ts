// Type declarations for the vendored Archify v3.0.1 (MIT) delta comparator.

export class ArchitectureDeltaError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;
  constructor(code: string, message: string, details?: Record<string, unknown>);
}

export interface ArchifyCompareEvidence {
  readonly baseVerified?: boolean;
  readonly headVerified?: boolean;
  readonly baseRawSha256?: string;
  readonly headRawSha256?: string;
  readonly baseSemanticSha256?: string;
  readonly headSemanticSha256?: string;
  readonly baseBytes?: number;
  readonly headBytes?: number;
}

export interface ArchifyDeltaSide {
  readonly title: string;
  readonly rawSha256?: string;
  readonly semanticSha256?: string;
  readonly bytes?: number;
  readonly revision?: string;
}

export interface ArchifyComponentChange {
  readonly id: string;
  readonly baseLabel?: string;
  readonly headLabel?: string;
  readonly status: 'added' | 'changed' | 'evidence-changed' | 'removed' | 'moved';
  readonly classifications: string[];
  readonly changedFields: string[];
}

export interface ArchifyConnectionChange {
  readonly id: string;
  readonly base?: { readonly from: string; readonly to: string; readonly label: string };
  readonly head?: { readonly from: string; readonly to: string; readonly label: string };
  readonly status: 'added' | 'changed' | 'removed' | 'rerouted';
  readonly classifications: string[];
  readonly changedFields: string[];
}

export interface ArchifyBoundaryChange {
  readonly key: string;
  readonly kind: string;
  readonly label: string;
  readonly status: 'added' | 'changed' | 'removed' | 'geometry-changed';
  readonly classifications: string[];
  readonly changedFields: string[];
}

export interface ArchifyCompareResult {
  readonly schemaVersion: 1;
  readonly ok: true;
  readonly command: 'compare';
  readonly type: 'architecture';
  readonly comparatorVersion: number;
  readonly canonicalVersion: number;
  readonly completeness: 'complete';
  readonly proofLevel: 'revision-pinned' | 'authored';
  readonly base: ArchifyDeltaSide;
  readonly head: ArchifyDeltaSide;
  readonly summary: {
    readonly components: {
      readonly added: number;
      readonly changed: number;
      readonly evidenceChanged: number;
      readonly removed: number;
      readonly moved: number;
    };
    readonly connections: {
      readonly added: number;
      readonly changed: number;
      readonly removed: number;
      readonly rerouted: number;
    };
    readonly boundaries: {
      readonly added: number;
      readonly changed: number;
      readonly removed: number;
      readonly geometryChanged: number;
    };
    readonly presentationChanged: boolean;
    readonly provenanceChanged: boolean;
  };
  readonly changes: {
    readonly components: ArchifyComponentChange[];
    readonly connections: ArchifyConnectionChange[];
    readonly boundaries: ArchifyBoundaryChange[];
  };
  readonly provenance?: {
    readonly changedFields: string[];
    readonly base: Record<string, unknown> | null;
    readonly head: Record<string, unknown> | null;
  };
  readonly identity: Record<string, string>;
  readonly view: Record<string, string>;
  readonly limitations: string[];
}

export function canonicalArchitecture(diagram: unknown): Record<string, unknown>;
export function canonicalArchitectureJson(diagram: unknown): string;
export function compareArchitecture(base: unknown, head: unknown, evidence?: ArchifyCompareEvidence): ArchifyCompareResult;
