import type { ArchifyCompareResult } from '../vendor/archify/architecture-delta.js';
import type { ChangedFileMapping, ConformanceCompare, ConnectionProvenance, PlanTaskInput } from './conformance.js';

export type ElementType =
  | 'frontend'
  | 'backend'
  | 'security'
  | 'database'
  | 'cloud'
  | 'messagebus'
  | 'external';

export interface ElementFields {
  readonly description?: string;
  readonly context?: string;
  readonly constraint?: string;
  readonly concern?: string;
  readonly todo?: string;
  readonly note?: string;
}

export interface SnapshotSourceRef {
  readonly path: string;
  readonly line?: number;
  readonly end_line?: number;
}

export type DependencyKind = 'value' | 'type-only' | 'mixed';
export type ObservationProvenance = 'extracted' | 'authored' | 'inferred';

export interface UnresolvedImport {
  readonly sourceFile: string;
  readonly line: number;
  readonly endLine: number;
  readonly specifier: string;
  readonly kind: 'value' | 'type-only';
  readonly reason: string;
}

export interface ExtractionMetadata {
  readonly tool: string;
  readonly method: 'typescript-compiler-api' | string;
  readonly status: 'complete' | 'incomplete' | 'failed';
  readonly revision?: string;
  readonly analyzedFiles: number;
  readonly mappedFiles: number;
  readonly unmappedFiles: readonly string[];
  readonly unresolvedImports: readonly UnresolvedImport[];
  readonly diagnostics: readonly string[];
  readonly limitations: readonly string[];
}

export interface SnapshotComponent {
  readonly id: string;
  readonly type: ElementType | string;
  readonly label: string;
  readonly sublabel?: string;
  readonly tag?: string;
  readonly icon?: string;
  readonly pos?: readonly [number, number];
  readonly size?: readonly [number, number];
  readonly row?: number;
  readonly col?: number;
  readonly sources?: readonly SnapshotSourceRef[];
  readonly fields?: ElementFields;
  readonly refs?: readonly string[];
  readonly provenance?: ObservationProvenance;
}

export interface SnapshotConnection {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly variant?: 'solid' | 'dashed' | 'dotted' | 'emphasis' | string;
  readonly sources?: readonly SnapshotSourceRef[];
  readonly dependencyKind?: DependencyKind;
  readonly provenance?: ObservationProvenance;
}

export interface SnapshotBoundary {
  readonly kind: string;
  readonly label: string;
  readonly wraps: readonly string[];
}

export interface SnapshotPerspective {
  readonly id: string;
  readonly label: string;
  readonly elements: readonly string[];
}

export interface SnapshotInnerComponent {
  readonly id: string;
  readonly label: string;
  readonly sublabel?: string;
  readonly icon?: string;
  readonly pos: readonly [number, number];
  readonly size?: readonly [number, number];
  readonly sources?: readonly SnapshotSourceRef[];
  readonly fields?: ElementFields;
}

export interface SnapshotInnerEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label?: string;
}

export interface SnapshotInnerMap {
  readonly children: readonly SnapshotInnerComponent[];
  readonly edges: readonly SnapshotInnerEdge[];
  readonly external?: readonly SnapshotInnerEdge[];
}

export interface ArchitectureSnapshot {
  readonly schema_version: 1;
  readonly diagram_type: 'architecture';
  readonly meta?: {
    readonly title?: string;
    readonly subtitle?: string;
    readonly quality_profile?: string;
    readonly repository?: {
      readonly url: string;
      readonly revision?: string;
      readonly link_mode?: 'local-only' | 'remote';
    };
    readonly extraction?: ExtractionMetadata;
    readonly [key: string]: unknown;
  };
  readonly components: readonly SnapshotComponent[];
  readonly connections: readonly SnapshotConnection[];
  readonly boundaries?: readonly SnapshotBoundary[];
  readonly perspectives?: readonly SnapshotPerspective[];
  readonly innerMaps?: Readonly<Record<string, SnapshotInnerMap>>;
}

export interface ComponentMatcher {
  readonly id?: string;
  readonly ids?: readonly string[];
  readonly type?: ElementType | string;
  readonly types?: readonly string[];
  readonly tag?: string;
  readonly tags?: readonly string[];
  readonly labelPattern?: string;
}

export type PolicyRule =
  | {
      readonly id: string;
      readonly kind: 'forbid-connection';
      readonly description: string;
      readonly severity?: 'error' | 'warning';
      readonly from: ComponentMatcher;
      readonly to: ComponentMatcher;
      readonly ignoreTypeOnly?: boolean;
    }
  | {
      readonly id: string;
      readonly kind: 'require-sources';
      readonly description: string;
      readonly severity?: 'error' | 'warning';
      readonly excludeTypes?: readonly string[];
      readonly excludeTags?: readonly string[];
    }
  | {
      readonly id: string;
      readonly kind: 'max-outgoing-connections';
      readonly description: string;
      readonly severity?: 'error' | 'warning';
      readonly max: number;
      readonly target?: ComponentMatcher;
    }
  | {
      readonly id: string;
      readonly kind: 'require-boundary';
      readonly description: string;
      readonly severity?: 'error' | 'warning';
      readonly target: ComponentMatcher;
    };

export type SourceCheckStatus =
  | 'verified'
  | 'missing-file'
  | 'line-out-of-range'
  | 'invalid-path'
  | 'unverified';

export interface SourceExcerpt {
  readonly startLine: number;
  readonly lines: readonly string[];
}

export interface SourceCitationCheck {
  readonly componentId?: string;
  readonly connectionId?: string;
  readonly path: string;
  readonly line?: number;
  readonly endLine?: number;
  readonly status: SourceCheckStatus;
  readonly reason?: string;
  readonly excerpt?: SourceExcerpt;
}

export interface SourceVerificationResult {
  readonly checkedAtRevision?: string;
  readonly checks: readonly SourceCitationCheck[];
  readonly byComponent: Readonly<Record<string, readonly SourceCitationCheck[]>>;
  readonly byConnection?: Readonly<Record<string, readonly SourceCitationCheck[]>>;
}

export type FindingKind =
  | 'unmet-planned'
  | 'unplanned'
  | 'forbidden-dependency'
  | 'invalid-source-evidence'
  | 'missing-source-evidence'
  | 'extraction-incomplete'
  | 'planned-must-be-sourceless'
  | 'proposed-only-connection'
  | 'unmapped-changed-file'
  | 'policy-violation'
  | 'changed';

export type FindingSeverity = 'error' | 'warning' | 'info';

export interface FindingFieldChange {
  readonly field: string;
  readonly before: string;
  readonly after: string;
}

export interface Finding {
  readonly id: string;
  readonly ruleId: string;
  readonly kind: FindingKind;
  readonly severity: FindingSeverity;
  readonly targetKind: 'component' | 'connection' | 'boundary' | 'file' | 'snapshot';
  readonly targetId: string;
  readonly title: string;
  readonly detail: string;
  readonly changes?: readonly FindingFieldChange[];
  readonly evidence?: readonly SourceCitationCheck[];
  readonly suggestedAction: string;
}

export type AdvisoryVerdict = 'pass' | 'needs-review' | 'fail';

export interface EvaluationInput {
  readonly title?: string;
  readonly current: ArchitectureSnapshot;
  readonly proposed: ArchitectureSnapshot;
  readonly observed: ArchitectureSnapshot;
  readonly policy?: readonly PolicyRule[];
  readonly changedFiles?: readonly string[];
  readonly planTasks?: readonly PlanTaskInput[];
  readonly sourceVerification?: SourceVerificationResult;
  readonly unplannedSeverity?: 'error' | 'warning';
}

export interface EvaluationReport {
  readonly schemaVersion: 1;
  readonly title: string;
  readonly advisoryStatus: AdvisoryVerdict;
  readonly advisoryNotice: string;
  readonly humanReviewRequired: boolean;
  readonly summary: {
    readonly errors: number;
    readonly warnings: number;
    readonly info: number;
    readonly unmetPlanned: number;
    readonly unplanned: number;
    readonly violations: number;
    readonly invalidEvidence: number;
    readonly unmappedFiles: number;
  };
  readonly receipts: {
    readonly currentToProposed: ArchifyCompareResult | null;
    readonly currentToObserved: ArchifyCompareResult | null;
    readonly proposedToObserved: ArchifyCompareResult | null;
  };
  readonly conformance: ConformanceCompare;
  readonly provenance: ConnectionProvenance;
  readonly changedFiles: ChangedFileMapping;
  readonly findings: readonly Finding[];
  readonly sourceVerification?: SourceVerificationResult;
  readonly canonicalDigest: string;
  readonly limitations: readonly string[];
}
