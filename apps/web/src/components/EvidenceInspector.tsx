// Evidence inspector: status explanation, suggested human action, field diffs,
// source-backed evidence with code excerpts, reach, and route finding.

import { useEffect, useMemo, useState } from 'react';
import { findRoute, primaryState, reach, stateLabels } from '@vca/engine';
import type {
  ElementFields,
  EvaluationReport,
  Finding,
  Graph,
  GraphEdge,
  GraphNode,
  ReachItem,
  Route,
  SourceCheckStatus,
  SourceCitationCheck,
  StateKey,
  ViewId,
} from '@vca/engine';
import type { Selection } from './ExplorerCanvas';
import { TypeGlyph } from './TypeGlyph';

export interface EvidenceInspectorProps {
  readonly selection: Selection | null;
  readonly activeFindingId?: string | null;
  readonly graph: Graph;
  readonly report: EvaluationReport;
  readonly view: ViewId;
  readonly onRouteChange?: ((route: Route | null) => void) | undefined;
  readonly onEnterComponent?: ((id: string) => void) | undefined;
}

const FIELD_KEYS: readonly (keyof ElementFields)[] = [
  'description',
  'context',
  'constraint',
  'concern',
  'todo',
  'note',
];

const FIELD_LABELS: Record<keyof ElementFields, string> = {
  description: 'Description',
  context: 'Context',
  constraint: 'Constraint',
  concern: 'Concern',
  todo: 'Todo',
  note: 'Note',
};

const SOURCE_STATUS_META: Record<SourceCheckStatus, { readonly label: string; readonly className: string }> = {
  verified: { label: 'Verified', className: 'border-pass-line bg-pass-tint text-pass' },
  'missing-file': { label: 'Missing file', className: 'border-fail-line bg-fail-tint text-fail' },
  'line-out-of-range': { label: 'Line out of range', className: 'border-fail-line bg-fail-tint text-fail' },
  'invalid-path': { label: 'Invalid path', className: 'border-fail-line bg-fail-tint text-fail' },
  unverified: { label: 'Not verified locally', className: 'border-neutral-line bg-neutral-tint text-neutral' },
};

const SEVERITY_META: Record<Finding['severity'], { readonly label: string; readonly className: string }> = {
  error: { label: 'Error', className: 'border-fail-line bg-fail-tint text-fail' },
  warning: { label: 'Warning', className: 'border-unknown-line bg-unknown-tint text-unknown' },
  info: { label: 'Info', className: 'border-neutral-line bg-neutral-tint text-neutral' },
};

function citationLabel(check: Pick<SourceCitationCheck, 'path' | 'line' | 'endLine'>): string {
  if (check.line === undefined) return check.path;
  const range =
    check.endLine !== undefined && check.endLine !== check.line
      ? `${check.line}-${check.endLine}`
      : `${check.line}`;
  return `${check.path}:${range}`;
}

function checksFromNode(node: GraphNode): SourceCitationCheck[] {
  if (node.evidenceChecks && node.evidenceChecks.length > 0) return [...node.evidenceChecks];
  return node.sources.map((source) => ({
    path: source.path,
    ...(source.line > 0 ? { line: source.line } : {}),
    ...(source.endLine > source.line ? { endLine: source.endLine } : {}),
    status: 'unverified' as const,
  }));
}

function checksFromEdge(edge: GraphEdge): SourceCitationCheck[] {
  if (edge.evidenceChecks && edge.evidenceChecks.length > 0) return [...edge.evidenceChecks];
  return (edge.sources ?? []).map((source) => ({
    connectionId: edge.id,
    path: source.path,
    ...(source.line > 0 ? { line: source.line } : {}),
    ...(source.endLine > source.line ? { endLine: source.endLine } : {}),
    status: 'unverified' as const,
  }));
}

function dedupeChecks(checks: readonly SourceCitationCheck[]): SourceCitationCheck[] {
  const seen = new Set<string>();
  const result: SourceCitationCheck[] = [];
  for (const check of checks) {
    const key = [
      check.componentId ?? '',
      check.connectionId ?? '',
      check.path,
      check.line ?? '',
      check.endLine ?? '',
      check.status,
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(check);
  }
  return result;
}

function stateBadgeClass(state: string | null): string {
  switch (state) {
    case 'added':
      return 'border-pass-line bg-pass-tint text-pass';
    case 'changed':
      return 'border-stale-line bg-stale-tint text-stale';
    case 'removed':
    case 'unplanned':
    case 'unmet-planned':
    case 'violation':
      return 'border-fail-line bg-fail-tint text-fail';
    case 'inferred':
      return 'border-unknown-line bg-unknown-tint text-unknown';
    case 'planned':
      return 'border-line-strong bg-surface text-ink-2';
    default:
      return 'border-neutral-line bg-neutral-tint text-neutral';
  }
}

function explainNodeState(state: StateKey, node: GraphNode): string {
  let text = '';
  switch (state) {
    case 'source':
      text = 'Present in this view and backed by at least one source citation.';
      break;
    case 'planned':
      text = 'Planned in the proposed architecture but not yet implemented or observed.';
      break;
    case 'inferred':
      text = 'Inferred from the diagram without any source citation; treat as unverified context.';
      break;
    case 'added':
      text = 'Added between the current baseline and the observed architecture.';
      break;
    case 'changed':
      text = 'Present in both current and observed, with changed fields listed below.';
      break;
    case 'removed':
      text = 'Present in current but absent from observed.';
      break;
    case 'unplanned':
      text = 'Observed in the implementation but absent from the proposed plan (unplanned drift).';
      break;
    case 'unmet-planned':
      text = 'Planned in the proposed architecture but missing from the observed implementation.';
      break;
    case 'violation':
      text = 'Observed element violates an active architecture policy rule.';
      break;
  }
  if (node.hasInvalidEvidence) {
    text += ' One or more source citations failed verification.';
  }
  return text;
}

function defaultNodeAction(state: StateKey): string {
  switch (state) {
    case 'source':
      return 'Confirm the cited sources still support the element; no structural drift was detected for this node.';
    case 'planned':
      return 'Approve the plan update or implement the planned element before merge.';
    case 'inferred':
      return 'Add source citations or mark the element as planned; inferred elements are unverified.';
    case 'added':
      return 'Review the added element and confirm it matches the approved plan, or update the plan.';
    case 'changed':
      return 'Review the field-level changes and confirm the updated element is intended.';
    case 'removed':
      return 'Confirm the removal is intentional or restore the element.';
    case 'unplanned':
      return 'Approve plan update, defer the change, or remove the unplanned element.';
    case 'unmet-planned':
      return 'Implement the planned element or update and re-approve the architecture plan.';
    case 'violation':
      return 'Remove the violating dependency or update the policy with explicit human sign-off.';
    default:
      return 'Review this element with a human owner.';
  }
}

function edgeStateInfo(edge: GraphEdge, view: ViewId): { key: string; label: string; explanation: string } {
  if (view === 'delta') {
    if (edge.violation) {
      return {
        key: 'violation',
        label: stateLabels.violation,
        explanation: 'This observed connection violates an active architecture policy rule.',
      };
    }
    if (edge.unmetPlanned) {
      return {
        key: 'unmet-planned',
        label: stateLabels['unmet-planned'],
        explanation: 'This connection is planned in the proposed architecture but missing from the observed implementation.',
      };
    }
    if (edge.unplanned) {
      return {
        key: 'unplanned',
        label: stateLabels.unplanned,
        explanation: 'This connection is observed but absent from the proposed plan (unplanned drift).',
      };
    }
    if (edge.delta === 'added') {
      return {
        key: 'added',
        label: stateLabels.added,
        explanation: 'This connection was added between the current baseline and the observed architecture.',
      };
    }
    if (edge.delta === 'changed') {
      return {
        key: 'changed',
        label: stateLabels.changed,
        explanation: 'This connection changed between the current and observed architecture.',
      };
    }
    if (edge.delta === 'removed') {
      return {
        key: 'removed',
        label: stateLabels.removed,
        explanation: 'This connection was present in current but is absent from observed.',
      };
    }
  }
  if (edge.line === 'dashed') {
    return {
      key: 'planned',
      label: stateLabels.planned,
      explanation: 'Planned connection; its style marks it as planned rather than observed.',
    };
  }
  if (edge.line === 'dotted') {
    return {
      key: 'inferred',
      label: stateLabels.inferred,
      explanation: 'Inferred connection without direct source evidence.',
    };
  }
  return {
    key: 'source',
    label: stateLabels.source,
    explanation: 'Connection present in this view with source-backed provenance.',
  };
}

function actionOptionsForFinding(finding: Finding): readonly string[] {
  switch (finding.kind) {
    case 'unmet-planned':
      return ['Approve plan update', 'Implement planned element', 'Defer'];
    case 'unplanned':
      return ['Approve plan update', 'Defer', 'Remove unplanned element'];
    case 'forbidden-dependency':
    case 'policy-violation':
      return ['Remove violating element', 'Update policy with sign-off'];
    case 'invalid-source-evidence':
    case 'missing-source-evidence':
      return ['Repair source citation'];
    case 'extraction-incomplete':
      return ['Resolve unmapped/unresolved imports', 'Re-run vca extract'];
    case 'unmapped-changed-file':
      return ['Map changed file to a component', 'Defer'];
    case 'changed':
      return ['Review change', 'Defer'];
    case 'planned-must-be-sourceless':
      return ['Remove sources or planned tag', 'Defer'];
    case 'proposed-only-connection':
      return ['Review proposed connection', 'Approve plan update'];
    default:
      return ['Review as human owner', 'Defer'];
  }
}

function SourceCheckCard({ check }: { readonly check: SourceCitationCheck }) {
  const meta = SOURCE_STATUS_META[check.status];
  const excerptLines = check.excerpt?.lines;
  const excerptStart = check.excerpt?.startLine ?? 0;
  return (
    <div className="rounded-md border border-line bg-surface p-2.5" data-source-check={check.status}>
      <div className="flex flex-wrap items-center gap-2">
        <code className="break-all font-mono text-caption text-ink">{citationLabel(check)}</code>
        <span
          className={`inline-flex rounded-sm border px-1.5 py-0.5 text-caption font-semibold ${meta.className}`}
        >
          {meta.label}
        </span>
      </div>
      {check.reason ? <p className="mt-1 text-caption text-ink-muted">{check.reason}</p> : null}
      {excerptLines && excerptLines.length > 0 ? (
        <div
          className="mt-2 overflow-x-auto rounded-sm border border-line bg-sunken p-2 font-mono text-caption leading-5"
          data-testid="source-excerpt"
        >
          {excerptLines.map((lineText, index) => {
            const lineNumber = excerptStart + index;
            return (
              <div key={lineNumber} className="flex gap-3 whitespace-pre">
                <span className="w-8 shrink-0 select-none text-right text-ink-muted" data-line-number>
                  {lineNumber}
                </span>
                <span className="text-ink">{lineText}</span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function ReachList({
  label,
  items,
  graph,
}: {
  readonly label: string;
  readonly items: readonly ReachItem[];
  readonly graph: Graph;
}) {
  return (
    <div>
      <div className="text-caption font-medium text-ink-muted">
        {label} ({items.length})
      </div>
      {items.length === 0 ? (
        <p className="text-caption text-ink-muted">None within reach.</p>
      ) : (
        <ul className="mt-1 space-y-0.5">
          {items.map((item) => {
            const target = graph.nodes.find((node) => node.id === item.id);
            return (
              <li key={item.id} className="flex items-center justify-between gap-2 text-caption">
                <span className="min-w-0 truncate text-ink-2">
                  {target?.label ?? item.id}{' '}
                  <span className="font-mono text-ink-muted">{item.id}</span>
                </span>
                <span className="shrink-0 font-mono text-ink-muted">
                  {item.hops} hop{item.hops === 1 ? '' : 's'}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function EvidenceInspector({
  selection,
  activeFindingId = null,
  graph,
  report,
  view,
  onRouteChange,
  onEnterComponent,
}: EvidenceInspectorProps) {
  const [reachDepth, setReachDepth] = useState<1 | 2>(1);
  const [routeTarget, setRouteTarget] = useState('');
  const [routeResult, setRouteResult] = useState<Route | null>(null);
  const [routeMessage, setRouteMessage] = useState<string | null>(null);

  const selectionKey = selection ? `${selection.kind}:${selection.id}` : 'none';
  const hintedFinding = activeFindingId
    ? report.findings.find((finding) => finding.id === activeFindingId) ?? null
    : null;
  const byIdFinding =
    selection?.kind === 'finding'
      ? report.findings.find((finding) => finding.id === selection.id) ?? null
      : null;

  const node = useMemo<GraphNode | null>(() => {
    if (!selection) return null;
    if (selection.kind === 'node') {
      return graph.nodes.find((candidate) => candidate.id === selection.id) ?? null;
    }
    if (selection.kind === 'finding') {
      const finding = report.findings.find((candidate) => candidate.id === selection.id);
      if (!finding) return null;
      if (finding.targetKind === 'component') {
        return graph.nodes.find((candidate) => candidate.id === finding.targetId) ?? null;
      }
      if (finding.targetKind === 'file') {
        return (
          graph.nodes.find(
            (candidate) => candidate.id === finding.targetId || candidate.label === finding.targetId,
          ) ?? null
        );
      }
    }
    return null;
  }, [graph.nodes, report.findings, selection]);

  const edge = useMemo<GraphEdge | null>(() => {
    if (!selection) return null;
    if (selection.kind === 'edge') {
      return graph.edges.find((candidate) => candidate.id === selection.id) ?? null;
    }
    if (selection.kind === 'finding') {
      const finding = report.findings.find((candidate) => candidate.id === selection.id);
      if (finding && finding.targetKind === 'connection') {
        return graph.edges.find((candidate) => candidate.id === finding.targetId) ?? null;
      }
    }
    return null;
  }, [graph.edges, report.findings, selection]);

  const targetFindings = useMemo<readonly Finding[]>(() => {
    if (node) {
      return report.findings.filter(
        (finding) => finding.targetKind === 'component' && finding.targetId === node.id,
      );
    }
    if (edge) {
      return report.findings.filter(
        (finding) => finding.targetKind === 'connection' && finding.targetId === edge.id,
      );
    }
    return [];
  }, [edge, node, report.findings]);

  const activeFinding: Finding | null = byIdFinding ?? hintedFinding ?? targetFindings[0] ?? null;

  const sourceChecks = useMemo<SourceCitationCheck[]>(() => {
    const collected: SourceCitationCheck[] = [];
    if (node) collected.push(...checksFromNode(node));
    if (edge) collected.push(...checksFromEdge(edge));
    if (activeFinding?.evidence) collected.push(...activeFinding.evidence);
    for (const finding of targetFindings) {
      if (finding.evidence) collected.push(...finding.evidence);
    }
    return dedupeChecks(collected);
  }, [activeFinding, edge, node, targetFindings]);

  const pointChanges = useMemo(() => {
    if (activeFinding?.changes && activeFinding.changes.length > 0) return activeFinding.changes;
    const seen = new Set<string>();
    const collected: { readonly field: string; readonly before: string; readonly after: string }[] = [];
    for (const finding of targetFindings) {
      for (const change of finding.changes ?? []) {
        const key = `${change.field}|${change.before}|${change.after}`;
        if (seen.has(key)) continue;
        seen.add(key);
        collected.push(change);
      }
    }
    return collected;
  }, [activeFinding, targetFindings]);

  const reachResult = useMemo(
    () => (node ? reach(graph, node.id, reachDepth) : null),
    [graph, node, reachDepth],
  );

  const routeCandidates = useMemo(
    () => (node ? graph.nodes.filter((candidate) => candidate.id !== node.id) : []),
    [graph.nodes, node],
  );

  // Reset local inspector interactions whenever the selection, graph, or route callback changes.
  useEffect(() => {
    setRouteTarget('');
    setRouteResult(null);
    setRouteMessage(null);
    setReachDepth(1);
    onRouteChange?.(null);
  }, [selectionKey, graph, onRouteChange]);

  const handleRouteSelect = (value: string) => {
    setRouteTarget(value);
    if (!node || value === '') {
      setRouteResult(null);
      setRouteMessage(null);
      onRouteChange?.(null);
      return;
    }
    const found = findRoute(graph, node.id, value);
    setRouteResult(found);
    onRouteChange?.(found);
    if (!found) {
      const targetLabel = graph.nodes.find((candidate) => candidate.id === value)?.label ?? value;
      setRouteMessage(`No path from ${node.label} to ${targetLabel} in this view.`);
    } else {
      setRouteMessage(null);
    }
  };

  const fields: { readonly key: keyof ElementFields; readonly label: string; readonly value: string }[] = [];
  if (node) {
    for (const key of FIELD_KEYS) {
      const value = node.fields[key];
      if (typeof value === 'string' && value.trim() !== '') {
        fields.push({ key, label: FIELD_LABELS[key], value });
      }
    }
  }

  const nodeState = node ? primaryState(node, view) : null;
  const edgeInfo = edge ? edgeStateInfo(edge, view) : null;
  const stateLabel = nodeState ? stateLabels[nodeState] : edgeInfo?.label ?? null;
  const stateKey = nodeState ?? edgeInfo?.key ?? null;

  const emptyState = !selection || (!node && !edge && !activeFinding);

  if (emptyState) {
    return (
      <aside
        className="flex max-h-[70vh] min-h-0 flex-col overflow-y-auto lg:h-full lg:max-h-none"
        aria-label="Evidence inspector"
      >
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-title font-semibold text-ink">Evidence Inspector</h2>
          <p className="mt-0.5 text-caption text-ink-muted">
            Source-backed details, diffs, reach, and routes
          </p>
        </div>
        <div className="flex flex-col gap-3 p-4">
          {!selection ? (
            <p className="text-small leading-5 text-ink-2">
              Select a node, connection, or finding to inspect its evidence, field diffs,
              upstream/downstream reach, and routes.
            </p>
          ) : (
            <p className="text-small leading-5 text-ink-muted">
              The selected item is not present in this view. Switch to “Delta &amp; Conformance” to
              inspect the evaluated change set.
            </p>
          )}
          <div className="rounded-md border border-line bg-sunken p-3">
            <div className="text-caption font-semibold uppercase tracking-wide text-ink-muted">
              Report
            </div>
            <div className="mt-1 text-small font-medium text-ink">{report.title}</div>
            <p className="mt-1 text-caption leading-4 text-ink-muted">{report.advisoryNotice}</p>
            <div
              className="mt-2 break-all font-mono text-caption text-ink-muted"
              data-testid="inspector-digest"
            >
              {report.canonicalDigest}
            </div>
          </div>
          <div>
            <div className="text-caption font-semibold uppercase tracking-wide text-ink-muted">
              Limitations
            </div>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-caption leading-4 text-ink-muted">
              {report.limitations.map((limitation) => (
                <li key={limitation}>{limitation}</li>
              ))}
            </ul>
          </div>
        </div>
      </aside>
    );
  }

  const otherFindings = targetFindings.filter((finding) => finding.id !== activeFinding?.id);

  return (
    <aside
      className="flex max-h-[70vh] min-h-0 flex-col overflow-y-auto lg:h-full lg:max-h-none"
      aria-label="Evidence inspector"
    >
      <div className="border-b border-line px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            {node ? (
              <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-line bg-sunken text-ink-2">
                <TypeGlyph type={node.type} brand={node.icon} size={16} title={`${node.type} element`} />
              </span>
            ) : null}
            <div className="min-w-0">
              <h3 className="break-words text-heading font-semibold text-ink">
                {node
                  ? node.label
                  : edge
                    ? `Connection ${edge.label || edge.id}`
                    : activeFinding
                      ? activeFinding.title
                      : 'Selected item'}
              </h3>
              <div className="mt-0.5 break-words font-mono text-caption text-ink-muted">
                {node
                  ? `${node.id} · ${node.tag} · ${node.type}`
                  : edge
                    ? `${edge.id} · ${edge.from} → ${edge.to}`
                    : activeFinding
                      ? `${activeFinding.targetKind}:${activeFinding.targetId}`
                      : ''}
              </div>
              {node && node.sublabel.length > 0 ? (
                <p className="mt-1 text-small text-ink-2">{node.sublabel}</p>
              ) : null}
              {node && node.hasChildren && onEnterComponent ? (
                <button
                  type="button"
                  onClick={() => onEnterComponent(node.id)}
                  className="mt-2 inline-flex items-center gap-1 rounded-sm border border-control bg-surface px-2 py-1 text-caption font-medium text-ink hover:bg-hover"
                >
                  Inspect internals →
                </button>
              ) : null}
            </div>
          </div>
          {stateLabel && stateKey ? (
            <span
              data-testid="inspector-state"
              className={`inline-flex shrink-0 rounded-sm border px-2 py-0.5 text-caption font-semibold ${stateBadgeClass(stateKey)}`}
            >
              {stateLabel}
            </span>
          ) : null}
        </div>
      </div>

      {node && nodeState ? (
        <section className="border-b border-line px-4 py-3" data-testid="inspector-status">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex rounded-sm border px-2 py-0.5 text-caption font-semibold ${stateBadgeClass(nodeState)}`}
            >
              {stateLabels[nodeState]}
            </span>
            {node.provenance === 'extracted' ? (
              <span className="inline-flex rounded-sm border border-info-line bg-info-tint px-2 py-0.5 text-caption font-semibold text-info">
                Extracted
              </span>
            ) : null}
            {node.hasInvalidEvidence ? (
              <span className="inline-flex rounded-sm border border-fail-line bg-fail-tint px-2 py-0.5 text-caption font-semibold text-fail">
                Bad citation
              </span>
            ) : null}
            {node.hasPolicyViolation && nodeState !== 'violation' ? (
              <span className="inline-flex rounded-sm border border-fail-line bg-fail-tint px-2 py-0.5 text-caption font-semibold text-fail">
                Violation
              </span>
            ) : null}
          </div>
          <p className="mt-2 text-small leading-5 text-ink-2">{explainNodeState(nodeState, node)}</p>
          {!activeFinding ? (
            <div className="mt-2 rounded-sm border border-line bg-sunken p-2">
              <div className="text-caption font-semibold text-ink-muted">Suggested human action</div>
              <p className="mt-0.5 text-small leading-5 text-ink">{defaultNodeAction(nodeState)}</p>
            </div>
          ) : null}
        </section>
      ) : edge && edgeInfo ? (
        <section className="border-b border-line px-4 py-3" data-testid="inspector-status">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex rounded-sm border px-2 py-0.5 text-caption font-semibold ${stateBadgeClass(edgeInfo.key)}`}
            >
              {edgeInfo.label}
            </span>
            {edge.provenance ? (
              <span
                data-testid="edge-provenance"
                className={`inline-flex rounded-sm border px-2 py-0.5 text-caption font-semibold ${
                  edge.provenance === 'extracted'
                    ? 'border-info-line bg-info-tint text-info'
                    : 'border-neutral-line bg-neutral-tint text-neutral'
                }`}
              >
                {edge.provenance === 'extracted'
                  ? 'Extracted static import'
                  : edge.provenance === 'authored'
                    ? 'Authored'
                    : 'Inferred'}
              </span>
            ) : null}
            {edge.dependencyKind ? (
              <span
                data-testid="edge-dependency-kind"
                className="inline-flex rounded-sm border border-line bg-sunken px-2 py-0.5 text-caption font-medium text-ink-2"
              >
                {edge.dependencyKind === 'type-only'
                  ? 'Type-only import'
                  : edge.dependencyKind === 'mixed'
                    ? 'Value + type import'
                    : 'Value import'}
              </span>
            ) : null}
          </div>
          <p className="mt-2 text-small leading-5 text-ink-2">{edgeInfo.explanation}</p>
          {!activeFinding ? (
            <div className="mt-2 rounded-sm border border-line bg-sunken p-2">
              <div className="text-caption font-semibold text-ink-muted">Suggested human action</div>
              <p className="mt-0.5 text-small leading-5 text-ink">
                {edgeInfo.key === 'planned' || edgeInfo.key === 'unmet-planned'
                  ? 'Implement the planned connection or update and re-approve the architecture plan.'
                  : edgeInfo.key === 'unplanned' || edgeInfo.key === 'violation'
                    ? 'Approve plan update, defer the change, or remove the unplanned connection.'
                    : 'Review the connection and confirm it matches the approved architecture.'}
              </p>
            </div>
          ) : null}
        </section>
      ) : null}

      {activeFinding ? (
        <section className="border-b border-line px-4 py-3" aria-label="Finding details">
          <div className="rounded-md border border-line bg-surface p-3" data-testid="active-finding">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex rounded-sm border px-1.5 py-0.5 text-caption font-semibold ${SEVERITY_META[activeFinding.severity].className}`}
              >
                {SEVERITY_META[activeFinding.severity].label}
              </span>
              <span className="font-mono text-caption text-ink-muted">{activeFinding.kind}</span>
              <span
                className="ml-auto max-w-full truncate font-mono text-caption text-ink-muted"
                title={activeFinding.ruleId}
              >
                {activeFinding.ruleId}
              </span>
            </div>
            <h4 className="mt-2 text-small font-semibold text-ink">{activeFinding.title}</h4>
            <p className="mt-1 text-small leading-5 text-ink-2">{activeFinding.detail}</p>
            <div className="mt-2 rounded-sm border border-line bg-sunken p-2">
              <div className="text-caption font-semibold text-ink-muted">
                Suggested human action
              </div>
              <p className="mt-0.5 text-small leading-5 text-ink">
                {activeFinding.suggestedAction}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {actionOptionsForFinding(activeFinding).map((option) => (
                  <span
                    key={option}
                    className="inline-flex rounded-sm border border-line bg-surface px-1.5 py-0.5 text-caption text-ink-2"
                    title="Advisory option — this workbench never auto-approves"
                  >
                    {option}
                  </span>
                ))}
              </div>
            </div>
            {otherFindings.length > 0 ? (
              <div className="mt-2">
                <div className="text-caption font-semibold text-ink-muted">
                  Other findings for this element
                </div>
                <ul className="mt-1 space-y-1">
                  {otherFindings.map((finding) => (
                    <li key={finding.id} className="text-caption text-ink-2">
                      <span className="font-medium text-ink">{finding.title}</span>
                      <span className="block text-ink-muted">{finding.suggestedAction}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {fields.length > 0 ? (
        <section className="border-b border-line px-4 py-3" data-testid="element-fields">
          <h4 className="text-caption font-semibold uppercase tracking-wide text-ink-muted">
            Element fields
          </h4>
          <dl className="mt-2 space-y-2">
            {fields.map((field) => (
              <div key={field.key}>
                <dt className="text-caption font-medium text-ink-muted">{field.label}</dt>
                <dd className="mt-0.5 text-small leading-5 text-ink-2">{field.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {pointChanges.length > 0 ? (
        <section className="border-b border-line px-4 py-3" data-testid="field-diffs">
          <h4 className="text-caption font-semibold uppercase tracking-wide text-ink-muted">
            Field-level diffs
          </h4>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full border-collapse text-caption">
              <thead>
                <tr className="border-b border-line text-left text-ink-muted">
                  <th className="py-1 pr-2 font-medium">Field</th>
                  <th className="py-1 pr-2 font-medium">Before</th>
                  <th className="py-1 font-medium">After</th>
                </tr>
              </thead>
              <tbody>
                {pointChanges.map((change) => (
                  <tr
                    key={`${change.field}-${change.before}-${change.after}`}
                    className="border-b border-line align-top"
                  >
                    <td className="py-1.5 pr-2 font-mono text-ink">{change.field}</td>
                    <td className="break-words py-1.5 pr-2 text-ink-muted">
                      {change.before || '—'}
                    </td>
                    <td className="break-words py-1.5 text-ink">{change.after || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="border-b border-line px-4 py-3" data-testid="evidence-section">
        <h4 className="text-caption font-semibold uppercase tracking-wide text-ink-muted">
          Source-backed evidence
        </h4>
        {sourceChecks.length === 0 ? (
          <p className="mt-1.5 text-small text-ink-muted">
            {node
              ? 'No source citations are recorded on this element.'
              : 'No source citations are attached to this selection.'}
          </p>
        ) : (
          <div className="mt-2 space-y-2">
            {sourceChecks.map((check, index) => (
              <SourceCheckCard
                key={`${check.componentId ?? ''}-${check.connectionId ?? ''}-${check.path}-${check.line ?? 0}-${check.endLine ?? 0}-${check.status}-${index}`}
                check={check}
              />
            ))}
          </div>
        )}
        {report.sourceVerification === undefined && node ? (
          <p className="mt-2 text-caption leading-4 text-ink-muted">
            Local repository verification has not been run for this scenario; citations are shown
            as “Not verified locally”.
          </p>
        ) : null}
      </section>

      {node ? (
        <>
          <section className="border-b border-line px-4 py-3" data-testid="reach-section">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-caption font-semibold uppercase tracking-wide text-ink-muted">
                Upstream &amp; downstream reach
              </h4>
              <div className="inline-flex items-center gap-0.5 rounded-sm border border-line bg-sunken p-0.5">
                {([1, 2] as const).map((hop) => (
                  <button
                    key={hop}
                    type="button"
                    aria-pressed={reachDepth === hop}
                    onClick={() => setReachDepth(hop)}
                    className={`rounded-sm px-1.5 py-0.5 text-caption font-medium ${
                      reachDepth === hop
                        ? 'bg-inverse text-ink-inverse'
                        : 'text-ink-2 hover:bg-hover'
                    }`}
                  >
                    {hop} hop{hop === 2 ? 's' : ''}
                  </button>
                ))}
              </div>
            </div>
            {reachResult ? (
              <div className="mt-2 space-y-2">
                <ReachList label="Upstream" items={reachResult.upstream} graph={graph} />
                <ReachList label="Downstream" items={reachResult.downstream} graph={graph} />
              </div>
            ) : null}
          </section>

          <section className="px-4 py-3" data-testid="route-section">
            <h4 className="text-caption font-semibold uppercase tracking-wide text-ink-muted">
              Find route to…
            </h4>
            <label htmlFor="route-target" className="sr-only">
              Find route to
            </label>
            <select
              id="route-target"
              aria-label="Find route to"
              value={routeTarget}
              onChange={(event) => handleRouteSelect(event.target.value)}
              className="mt-1.5 w-full rounded-sm border border-control bg-surface px-2 py-1.5 text-small text-ink"
            >
              <option value="">Choose a target element…</option>
              {routeCandidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.label} ({candidate.id})
                </option>
              ))}
            </select>
            {routeMessage ? (
              <p className="mt-1.5 text-caption text-fail" role="status">
                {routeMessage}
              </p>
            ) : null}
            {routeResult ? (
              <div
                className="mt-2 rounded-sm border border-info-line bg-info-tint p-2"
                data-testid="route-result"
              >
                <div className="text-caption font-semibold text-info">
                  Highlighted route on canvas
                </div>
                <p className="mt-1 text-small leading-5 text-ink-2">
                  {routeResult.nodes
                    .map((id) => graph.nodes.find((candidate) => candidate.id === id)?.label ?? id)
                    .join(' → ')}
                </p>
                {routeResult.edges.length > 0 ? (
                  <p className="mt-0.5 break-all font-mono text-caption text-ink-muted">
                    {routeResult.edges.join(' · ')}
                  </p>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleRouteSelect('')}
                  className="mt-1.5 rounded-sm border border-line bg-surface px-2 py-0.5 text-caption font-medium text-ink-2 hover:bg-hover"
                >
                  Clear route
                </button>
              </div>
            ) : null}
          </section>
        </>
      ) : null}
    </aside>
  );
}

export default EvidenceInspector;
