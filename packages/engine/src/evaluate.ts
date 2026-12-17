// Deterministic architecture change evaluation.
// Pure, synchronous, isomorphic (browser + Node): zero node:* imports.

import type { ArchifyCompareResult } from '../vendor/archify/architecture-delta.js';
import { compareArchitecture } from '../vendor/archify/architecture-delta.js';
import { canonicalHash } from './canonical.js';
import {
  componentsOfGraph,
  conformanceCompare,
  connectionProvenance,
  mapChangedFiles,
  ProposedPlanError,
  validateProposedCandidate,
} from './conformance.js';
import { evaluatePolicy } from './policy.js';
import type {
  AdvisoryVerdict,
  ArchitectureSnapshot,
  EvaluationInput,
  EvaluationReport,
  Finding,
  FindingFieldChange,
  FindingSeverity,
  SnapshotComponent,
  SnapshotConnection,
  SourceCitationCheck,
  SourceVerificationResult,
} from './types.js';

export const ADVISORY_NOTICE =
  'Advisory evaluation only. Human engineering review and explicit sign-off are required.';

export const EVALUATION_LIMITATIONS: readonly string[] = [
  'Deterministic structural architecture IR comparison only; no runtime causality or risk score is inferred.',
  'Source evidence checks cover static repository citations (repo-relative paths and line ranges) at the checked revision; they do not prove runtime behavior.',
];

function snapshotComponents(snapshot: unknown): readonly SnapshotComponent[] {
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return [];
  const components = (snapshot as { components?: unknown }).components;
  if (!Array.isArray(components)) return [];
  return components.filter(
    (component): component is SnapshotComponent =>
      component !== null
      && typeof component === 'object'
      && !Array.isArray(component)
      && typeof (component as { id?: unknown }).id === 'string',
  );
}

function snapshotConnections(snapshot: unknown): readonly SnapshotConnection[] {
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return [];
  const connections = (snapshot as { connections?: unknown }).connections;
  if (!Array.isArray(connections)) return [];
  return connections.filter(
    (connection): connection is SnapshotConnection =>
      connection !== null
      && typeof connection === 'object'
      && !Array.isArray(connection)
      && typeof (connection as { id?: unknown }).id === 'string',
  );
}

function sortByKey(items: readonly unknown[], keyOf: (item: unknown) => string): unknown[] {
  return items
    .map((item, index) => ({ item, index, key: keyOf(item) }))
    .sort((a, b) => {
      if (a.key < b.key) return -1;
      if (a.key > b.key) return 1;
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

function componentKey(item: unknown): string {
  if (item === null || typeof item !== 'object') return '';
  const id = (item as { id?: unknown }).id;
  return typeof id === 'string' ? id : '';
}

function connectionKey(item: unknown): string {
  if (item === null || typeof item !== 'object') return '';
  const id = (item as { id?: unknown }).id;
  return typeof id === 'string' ? id : '';
}

function boundaryKey(item: unknown): string {
  if (item === null || typeof item !== 'object') return '';
  const { kind, label } = item as { kind?: unknown; label?: unknown };
  return `${typeof kind === 'string' ? kind : ''}\u001f${typeof label === 'string' ? label : ''}`;
}

/**
 * Normalize snapshot collection order so equivalent snapshots always yield the same
 * receipts, provenance, changed-file mapping, and canonical digest.
 */
function normalizeSnapshot(snapshot: ArchitectureSnapshot): ArchitectureSnapshot {
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot;
  const raw = snapshot as unknown as Record<string, unknown>;
  const normalized: Record<string, unknown> = { ...raw };
  const components = raw['components'];
  if (Array.isArray(components)) {
    normalized['components'] = sortByKey(components, componentKey);
  }
  const connections = raw['connections'];
  if (Array.isArray(connections)) {
    normalized['connections'] = sortByKey(connections, connectionKey);
  }
  const boundaries = raw['boundaries'];
  if (Array.isArray(boundaries)) {
    normalized['boundaries'] = sortByKey(boundaries, boundaryKey);
  }
  return normalized as unknown as ArchitectureSnapshot;
}

function snapshotTitle(snapshot: unknown): string | undefined {
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return undefined;
  const meta = (snapshot as { meta?: unknown }).meta;
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return undefined;
  const title = (meta as { title?: unknown }).title;
  return typeof title === 'string' && title.length > 0 ? title : undefined;
}

function stringField(record: unknown, field: string): string {
  if (record === null || typeof record !== 'object') return '';
  const value = (record as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : '';
}

function runCompare(
  base: ArchitectureSnapshot,
  head: ArchitectureSnapshot,
  label: string,
): { readonly receipt: ArchifyCompareResult | null; readonly finding: Finding | null } {
  try {
    return { receipt: compareArchitecture(base, head), finding: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      receipt: null,
      finding: {
        id: `archify/compare:${label}`,
        ruleId: 'archify/compare',
        kind: 'policy-violation',
        severity: 'error',
        targetKind: 'snapshot',
        targetId: label,
        title: `Archify comparison failed: ${label}`,
        detail: `Archify could not compare ${label}: ${message}`,
        suggestedAction:
          'Repair the snapshot inputs so Archify can compare them (schema_version 1, diagram_type architecture, unique stable ids).',
      },
    };
  }
}

function componentChecks(
  verification: SourceVerificationResult,
  componentId: string,
): readonly SourceCitationCheck[] {
  const byComponent = verification.byComponent;
  if (byComponent && typeof byComponent === 'object') {
    const direct = byComponent[componentId];
    if (Array.isArray(direct) && direct.length > 0) return direct;
  }
  const checks = Array.isArray(verification.checks) ? verification.checks : [];
  return checks.filter(
    (check): check is SourceCitationCheck =>
      check !== null
      && typeof check === 'object'
      && check.componentId === componentId,
  );
}

function connectionChecks(
  verification: SourceVerificationResult,
  connectionId: string,
): readonly SourceCitationCheck[] {
  const byConnection = verification.byConnection;
  if (byConnection && typeof byConnection === 'object') {
    const direct = byConnection[connectionId];
    if (Array.isArray(direct) && direct.length > 0) return direct;
  }
  const checks = Array.isArray(verification.checks) ? verification.checks : [];
  return checks.filter(
    (check): check is SourceCitationCheck =>
      check !== null
      && typeof check === 'object'
      && check.connectionId === connectionId,
  );
}

const FAILING_SOURCE_STATUSES: readonly string[] = ['missing-file', 'line-out-of-range', 'invalid-path'];

function emitSourceVerificationFindings(
  verification: SourceVerificationResult,
  findings: Finding[],
): void {
  const checks = Array.isArray(verification.checks) ? verification.checks : [];
  for (const check of checks) {
    if (check === null || typeof check !== 'object') continue;
    if (!FAILING_SOURCE_STATUSES.includes(check.status)) continue;
    const line = check.line ?? 0;
    const endSuffix = check.endLine !== undefined ? `-${check.endLine}` : '';
    const reasonSuffix = check.reason ? ` (${check.reason})` : '';
    const isConnection = typeof check.connectionId === 'string' && check.connectionId.length > 0;
    const targetId = isConnection
      ? check.connectionId!
      : typeof check.componentId === 'string' && check.componentId.length > 0
        ? check.componentId
        : 'unknown';
    findings.push({
      id: isConnection
        ? `invalid-source-evidence:connection:${targetId}:${check.path}:${line}`
        : `invalid-source-evidence:${targetId}:${check.path}:${line}`,
      ruleId: 'source-evidence/verify',
      kind: 'invalid-source-evidence',
      severity: 'error',
      targetKind: isConnection ? 'connection' : 'component',
      targetId,
      title: `Invalid source evidence for ${targetId}`,
      detail: `Citation "${check.path}${check.line !== undefined ? `:${check.line}${endSuffix}` : ''}" for ${isConnection ? 'connection' : 'component'} "${targetId}" is ${check.status}${reasonSuffix}.`,
      evidence: [check],
      suggestedAction:
        'Update the citation to a repository-relative file and valid line range at the checked revision.',
    });
  }
}

function revisionsMatch(left: string, right: string): boolean {
  const a = left.trim().toLowerCase();
  const b = right.trim().toLowerCase();
  if (a === b) return true;
  if (a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a))) return true;
  return false;
}

function emitExtractionFindings(
  observed: ArchitectureSnapshot,
  verification: SourceVerificationResult | undefined,
  findings: Finding[],
): void {
  const extraction = observed !== null && typeof observed === 'object' ? observed.meta?.extraction : undefined;
  if (!extraction || typeof extraction !== 'object') return;

  if (extraction.status === 'failed') {
    const diagText = extraction.diagnostics.length > 0 ? ` Diagnostics: ${extraction.diagnostics.join('; ')}` : '';
    findings.push({
      id: 'extraction:failed:observed',
      ruleId: 'extraction/failed',
      kind: 'extraction-incomplete',
      severity: 'error',
      targetKind: 'snapshot',
      targetId: 'observed',
      title: 'Automated source extraction failed',
      detail: `Extraction (${extraction.tool}) reported status "failed" across ${extraction.analyzedFiles} analyzed files.${diagText}`,
      suggestedAction: 'Fix the repository or extraction configuration errors and re-run extraction before trusting conformance.',
    });
  } else if (
    extraction.status === 'incomplete'
    || extraction.unresolvedImports.length > 0
    || extraction.diagnostics.length > 0
  ) {
    const parts: string[] = [];
    if (extraction.unresolvedImports.length > 0) {
      const sample = extraction.unresolvedImports
        .slice(0, 5)
        .map((item) => `${item.sourceFile}:${item.line} (${item.specifier}: ${item.reason})`)
        .join('; ');
      const extra = extraction.unresolvedImports.length > 5
        ? ` (+${extraction.unresolvedImports.length - 5} more)`
        : '';
      parts.push(`${extraction.unresolvedImports.length} unresolved/unmapped import(s): ${sample}${extra}`);
    }
    if (extraction.diagnostics.length > 0) {
      parts.push(`diagnostics: ${extraction.diagnostics.slice(0, 3).join('; ')}`);
    }
    findings.push({
      id: 'extraction:incomplete:observed',
      ruleId: 'extraction/incomplete',
      kind: 'extraction-incomplete',
      severity: 'warning',
      targetKind: 'snapshot',
      targetId: 'observed',
      title: 'Automated source extraction is incomplete',
      detail: `Static extraction (${extraction.tool}) left gaps that may hide architectural dependencies (${parts.join(' | ') || 'status marked incomplete'}).`,
      suggestedAction: 'Resolve unmapped modules, syntax errors, or dynamic imports and re-extract before final sign-off.',
    });
  }

  if (
    typeof extraction.revision === 'string'
    && extraction.revision.length > 0
    && typeof verification?.checkedAtRevision === 'string'
    && verification.checkedAtRevision.length > 0
    && !revisionsMatch(extraction.revision, verification.checkedAtRevision)
  ) {
    findings.push({
      id: 'source-evidence:revision-mismatch:observed',
      ruleId: 'source-evidence/revision-mismatch',
      kind: 'invalid-source-evidence',
      severity: 'error',
      targetKind: 'snapshot',
      targetId: 'observed',
      title: 'Extraction and source verification revisions do not match',
      detail: `Observed architecture was extracted at revision "${extraction.revision}", but source evidence was verified at "${verification.checkedAtRevision}".`,
      suggestedAction: 'Re-run extraction and source verification against the exact same Git revision.',
    });
  }
}

function emitChangedFindings(
  current: ArchitectureSnapshot,
  observed: ArchitectureSnapshot,
  findings: Finding[],
): void {
  const currentComponents = new Map(snapshotComponents(current).map((component) => [component.id, component]));
  const observedComponents = new Map(snapshotComponents(observed).map((component) => [component.id, component]));
  const componentIds = [...currentComponents.keys()]
    .filter((id) => observedComponents.has(id))
    .sort();
  for (const id of componentIds) {
    const before = currentComponents.get(id)!;
    const after = observedComponents.get(id)!;
    const changes: FindingFieldChange[] = [];
    for (const field of ['label', 'sublabel', 'type', 'tag'] as const) {
      const beforeValue = stringField(before, field);
      const afterValue = stringField(after, field);
      if (beforeValue !== afterValue) {
        changes.push({ field, before: beforeValue, after: afterValue });
      }
    }
    if (changes.length === 0) continue;
    const label = after.label || id;
    findings.push({
      id: `changed:component:${id}`,
      ruleId: 'delta/changed',
      kind: 'changed',
      severity: 'info',
      targetKind: 'component',
      targetId: id,
      title: `Component "${label}" changed`,
      detail: `Component "${id}" changed between current and observed: ${changes.map((change) => change.field).join(', ')}.`,
      changes,
      suggestedAction: 'Review the semantic change between the current and observed architecture.',
    });
  }

  const currentConnections = new Map(snapshotConnections(current).map((connection) => [connection.id, connection]));
  const observedConnections = new Map(snapshotConnections(observed).map((connection) => [connection.id, connection]));
  const connectionIds = [...currentConnections.keys()]
    .filter((id) => observedConnections.has(id))
    .sort();
  for (const id of connectionIds) {
    const before = currentConnections.get(id)!;
    const after = observedConnections.get(id)!;
    const changes: FindingFieldChange[] = [];
    for (const field of ['from', 'to', 'label', 'variant'] as const) {
      const beforeValue = stringField(before, field);
      const afterValue = stringField(after, field);
      if (beforeValue !== afterValue) {
        changes.push({ field, before: beforeValue, after: afterValue });
      }
    }
    if (changes.length === 0) continue;
    findings.push({
      id: `changed:connection:${id}`,
      ruleId: 'delta/changed',
      kind: 'changed',
      severity: 'info',
      targetKind: 'connection',
      targetId: id,
      title: `Connection "${id}" changed`,
      detail: `Connection "${id}" changed between current and observed: ${changes.map((change) => change.field).join(', ')}.`,
      changes,
      suggestedAction: 'Review the topology change between the current and observed architecture.',
    });
  }
}

const SEVERITY_RANK: Record<FindingSeverity, number> = { error: 0, warning: 1, info: 2 };

function compareCodepoint(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function compareFindings(a: Finding, b: Finding): number {
  return (
    (SEVERITY_RANK[a.severity] ?? 0) - (SEVERITY_RANK[b.severity] ?? 0)
    || compareCodepoint(a.kind, b.kind)
    || compareCodepoint(a.targetId, b.targetId)
    || compareCodepoint(a.id, b.id)
    || compareCodepoint(a.ruleId, b.ruleId)
    || compareCodepoint(a.detail, b.detail)
  );
}

export function evaluateArchitectureChange(input: EvaluationInput): EvaluationReport {
  const current = normalizeSnapshot(input.current);
  const proposed = normalizeSnapshot(input.proposed);
  const observed = normalizeSnapshot(input.observed);
  const sourceVerification = input.sourceVerification;

  const findings: Finding[] = [];

  const currentToProposedOutcome = runCompare(current, proposed, 'current->proposed');
  const currentToObservedOutcome = runCompare(current, observed, 'current->observed');
  const proposedToObservedOutcome = runCompare(proposed, observed, 'proposed->observed');

  for (const outcome of [currentToProposedOutcome, currentToObservedOutcome, proposedToObservedOutcome]) {
    if (outcome.finding) findings.push(outcome.finding);
  }

  const conformance = conformanceCompare(proposed, observed);
  for (const entry of [...conformance.components, ...conformance.connections]) {
    if (entry.status === 'unmet-planned') {
      findings.push({
        id: `conformance/unmet-planned:${entry.kind}:${entry.id}`,
        ruleId: 'conformance/unmet-planned',
        kind: 'unmet-planned',
        severity: 'error',
        targetKind: entry.kind,
        targetId: entry.id,
        title: `Planned ${entry.kind} "${entry.id}" is missing from observed`,
        detail: `${entry.kind === 'component' ? 'Component' : 'Connection'} "${entry.id}" is in the proposed architecture but not observed.`,
        suggestedAction: 'Implement the planned element or update and re-approve the architecture plan.',
      });
    } else if (entry.status === 'unplanned') {
      findings.push({
        id: `conformance/unplanned:${entry.kind}:${entry.id}`,
        ruleId: 'conformance/unplanned',
        kind: 'unplanned',
        severity: input.unplannedSeverity ?? 'error',
        targetKind: entry.kind,
        targetId: entry.id,
        title: `Unplanned ${entry.kind} "${entry.id}" observed`,
        detail: `${entry.kind === 'component' ? 'Component' : 'Connection'} "${entry.id}" is observed but absent from the proposed architecture.`,
        suggestedAction: 'Approve this drift into the plan, defer it, or remove the unplanned element.',
      });
    }
  }

  const provenance = connectionProvenance(proposed, observed);

  const planTasks = Array.isArray(input.planTasks) ? input.planTasks : [];
  try {
    validateProposedCandidate(proposed, current, planTasks);
  } catch (error) {
    if (error instanceof ProposedPlanError) {
      const kind = error.code === 'planned_must_be_sourceless' ? 'planned-must-be-sourceless' : 'policy-violation';
      findings.push({
        id: `proposed-candidate:${error.code}`,
        ruleId: `proposed-candidate/${error.code}`,
        kind,
        severity: 'error',
        targetKind: 'snapshot',
        targetId: 'proposed',
        title: `Proposed candidate is invalid (${error.code})`,
        detail: error.message,
        suggestedAction:
          error.code === 'planned_must_be_sourceless'
            ? 'Tag every new proposed component as planned with no sources, or remove it from the proposed architecture.'
            : 'Correct the plan tasks so each names at least one current or proposed component.',
      });
    } else {
      throw error;
    }
  }

  const changedFileInput = Array.isArray(input.changedFiles) ? input.changedFiles : [];
  const changedFiles = mapChangedFiles(changedFileInput, componentsOfGraph(observed));
  for (const file of changedFiles.unmapped) {
    findings.push({
      id: `unmapped-changed-file:${file}`,
      ruleId: 'changed-files/unmapped',
      kind: 'unmapped-changed-file',
      severity: 'warning',
      targetKind: 'file',
      targetId: file,
      title: `Changed file is not mapped to any component: ${file}`,
      detail: `Changed file "${file}" is not cited as a source by any observed component.`,
      suggestedAction: 'Map the changed file to a cited component or add the supporting component and sources.',
    });
  }

  const policyRules = Array.isArray(input.policy) ? input.policy : [];
  for (const finding of evaluatePolicy(observed, policyRules)) findings.push(finding);

  if (sourceVerification) {
    emitSourceVerificationFindings(sourceVerification, findings);
  }
  emitExtractionFindings(observed, sourceVerification, findings);

  emitChangedFindings(current, observed, findings);

  let finalFindings: Finding[] = findings;
  if (sourceVerification) {
    finalFindings = findings.map((finding) => {
      if (finding.kind === 'invalid-source-evidence' || finding.evidence !== undefined) return finding;
      if (finding.targetKind === 'component') {
        const evidence = componentChecks(sourceVerification, finding.targetId);
        return evidence.length > 0 ? { ...finding, evidence } : finding;
      }
      if (finding.targetKind === 'connection') {
        const evidence = connectionChecks(sourceVerification, finding.targetId);
        return evidence.length > 0 ? { ...finding, evidence } : finding;
      }
      return finding;
    });
  }

  finalFindings.sort(compareFindings);

  const summary = {
    errors: finalFindings.filter((finding) => finding.severity === 'error').length,
    warnings: finalFindings.filter((finding) => finding.severity === 'warning').length,
    info: finalFindings.filter((finding) => finding.severity === 'info').length,
    unmetPlanned: finalFindings.filter((finding) => finding.kind === 'unmet-planned').length,
    unplanned: finalFindings.filter((finding) => finding.kind === 'unplanned').length,
    violations: finalFindings.filter(
      (finding) => finding.kind === 'forbidden-dependency' || finding.kind === 'policy-violation',
    ).length,
    invalidEvidence: finalFindings.filter(
      (finding) =>
        finding.kind === 'invalid-source-evidence'
        || finding.kind === 'missing-source-evidence'
        || finding.kind === 'extraction-incomplete',
    ).length,
    unmappedFiles: finalFindings.filter((finding) => finding.kind === 'unmapped-changed-file').length,
  };

  const advisoryStatus: AdvisoryVerdict =
    summary.errors > 0 ? 'fail' : summary.warnings > 0 ? 'needs-review' : 'pass';
  const humanReviewRequired = advisoryStatus !== 'pass' || finalFindings.length > 0;

  const title =
    typeof input.title === 'string' && input.title.length > 0
      ? input.title
      : snapshotTitle(proposed)
        ?? snapshotTitle(current)
        ?? snapshotTitle(observed)
        ?? 'Architecture Change Evaluation';

  const extraLimitations =
    observed !== null && typeof observed === 'object' && Array.isArray(observed.meta?.extraction?.limitations)
      ? observed.meta.extraction.limitations
      : [];
  const limitations = [...new Set([...EVALUATION_LIMITATIONS, ...extraLimitations])];

  const body = {
    schemaVersion: 1 as const,
    title,
    advisoryStatus,
    advisoryNotice: ADVISORY_NOTICE,
    humanReviewRequired,
    summary,
    receipts: {
      currentToProposed: currentToProposedOutcome.receipt,
      currentToObserved: currentToObservedOutcome.receipt,
      proposedToObserved: proposedToObservedOutcome.receipt,
    },
    conformance,
    provenance,
    changedFiles,
    findings: finalFindings,
    ...(sourceVerification ? { sourceVerification } : {}),
    limitations,
  };

  const canonicalDigest = canonicalHash(body);
  return { ...body, canonicalDigest };
}
