// Filterable findings panel with report counts, canonical digest prefix, and state legend.

import { useMemo, useState } from 'react';
import type { EvaluationReport, Finding, FindingSeverity } from '@vca/engine';

export interface FindingsPanelProps {
  readonly report: EvaluationReport;
  readonly activeFindingId?: string | null;
  readonly onSelectFinding: (finding: Finding) => void;
}

type FindingFilter = 'all' | 'error' | 'warning' | 'info';

const SEVERITY_META: Record<FindingSeverity, { readonly label: string; readonly className: string }> = {
  error: { label: 'Error', className: 'border-fail-line bg-fail-tint text-fail' },
  warning: { label: 'Warning', className: 'border-unknown-line bg-unknown-tint text-unknown' },
  info: { label: 'Info', className: 'border-neutral-line bg-neutral-tint text-neutral' },
};

const SUMMARY_METRICS: readonly {
  readonly key: keyof EvaluationReport['summary'];
  readonly label: string;
  readonly tone: string;
}[] = [
  { key: 'errors', label: 'Errors', tone: 'text-fail' },
  { key: 'warnings', label: 'Warnings', tone: 'text-unknown' },
  { key: 'unmetPlanned', label: 'Unmet planned', tone: 'text-fail' },
  { key: 'unplanned', label: 'Unplanned', tone: 'text-fail' },
  { key: 'violations', label: 'Violations', tone: 'text-fail' },
  { key: 'invalidEvidence', label: 'Invalid evidence', tone: 'text-fail' },
  { key: 'unmappedFiles', label: 'Unmapped files', tone: 'text-unknown' },
];

export function FindingsPanel({ report, activeFindingId = null, onSelectFinding }: FindingsPanelProps) {
  const [filter, setFilter] = useState<FindingFilter>('all');

  const filters: readonly { readonly key: FindingFilter; readonly label: string; readonly count: number }[] = [
    { key: 'all', label: 'All', count: report.findings.length },
    { key: 'error', label: 'Blockers (Error)', count: report.summary.errors },
    { key: 'warning', label: 'Warnings', count: report.summary.warnings },
    { key: 'info', label: 'Changes (Info)', count: report.summary.info },
  ];

  const filtered = useMemo(
    () =>
      filter === 'all'
        ? report.findings
        : report.findings.filter((finding) => finding.severity === filter),
    [filter, report.findings],
  );

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label="Findings">
      <div className="shrink-0 border-b border-line px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-title font-semibold text-ink">Findings</h2>
          <span className="font-mono text-caption tabular-nums text-ink-muted" data-testid="findings-count">
            {report.findings.length}
          </span>
        </div>

        <div className="mt-2 flex items-center justify-between gap-2 text-caption text-ink-muted">
          <span>Canonical digest</span>
          <code
            data-testid="canonical-digest"
            title={report.canonicalDigest}
            className="font-mono text-ink-2"
          >
            {report.canonicalDigest.slice(0, 12)}
          </code>
        </div>

        <div className="mt-2 grid grid-cols-2 gap-1" aria-label="Report counts">
          {SUMMARY_METRICS.map((metric) => (
            <div
              key={metric.key}
              className="flex items-center justify-between gap-2 rounded-sm border border-line bg-surface px-2 py-1"
            >
              <span className="text-caption text-ink-muted">{metric.label}</span>
              <span
                data-testid={`summary-${metric.key}`}
                className={`font-mono text-caption font-semibold tabular-nums ${metric.tone}`}
              >
                {report.summary[metric.key]}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Filter findings">
          {filters.map((item) => {
            const active = filter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-label={item.label}
                aria-pressed={active}
                data-finding-filter={item.key}
                onClick={() => setFilter(item.key)}
                className={`inline-flex items-center gap-1 rounded-sm border px-2 py-1 text-caption font-medium transition-colors ${
                  active
                    ? 'border-inverse bg-inverse text-ink-inverse'
                    : 'border-line bg-surface text-ink-2 hover:bg-hover'
                }`}
              >
                <span>{item.label}</span>
                <span className="font-mono tabular-nums opacity-80">{item.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="max-h-64 min-h-40 flex-1 overflow-y-auto lg:max-h-none lg:min-h-0">
        {filtered.length === 0 ? (
          <p className="px-3 py-4 text-small text-ink-muted">No findings in this filter.</p>
        ) : (
          filtered.map((finding) => {
            const active = activeFindingId === finding.id;
            const meta = SEVERITY_META[finding.severity];
            return (
              <button
                key={finding.id}
                type="button"
                data-finding-id={finding.id}
                data-severity={finding.severity}
                aria-pressed={active}
                onClick={() => onSelectFinding(finding)}
                className={`block w-full border-b border-line px-3 py-2.5 text-left transition-colors ${
                  active ? 'bg-selection' : 'hover:bg-hover'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span
                    className={`inline-flex rounded-sm border px-1.5 py-0.5 text-caption font-semibold ${meta.className}`}
                  >
                    {meta.label}
                  </span>
                  <span className="font-mono text-caption text-ink-muted">{finding.kind}</span>
                </span>
                <span className="mt-1 block text-small font-medium leading-5 text-ink">
                  {finding.title}
                </span>
                <span
                  className="mt-0.5 block truncate font-mono text-caption text-ink-muted"
                  title={`${finding.ruleId} · ${finding.targetKind}:${finding.targetId}`}
                >
                  {finding.targetKind}:{finding.targetId}
                </span>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}

interface LegendEntry {
  readonly label: string;
  readonly fill: string;
  readonly stroke: string;
  readonly dash?: string | undefined;
  readonly width?: number | undefined;
  readonly badge?: boolean | undefined;
}

const LEGEND_ENTRIES: readonly LegendEntry[] = [
  { label: 'Source-backed', fill: 'var(--sv-surface)', stroke: 'var(--sv-text)', width: 1.4 },
  { label: 'Planned', fill: 'var(--sv-surface)', stroke: 'var(--sv-text)', dash: '7 5', width: 1.4 },
  { label: 'Inferred', fill: 'var(--sv-surface)', stroke: 'var(--sv-text-2)', dash: '2 4', width: 1.4 },
  { label: 'Added', fill: 'var(--sv-pass-bg)', stroke: 'var(--sv-pass-fg)', width: 1.6 },
  { label: 'Changed', fill: 'var(--sv-stale-bg)', stroke: 'var(--sv-stale-fg)', width: 1.6 },
  { label: 'Removed', fill: 'var(--sv-fail-bg)', stroke: 'var(--sv-fail-fg)', width: 1.6 },
  { label: 'Unplanned', fill: 'var(--sv-fail-bg)', stroke: 'var(--sv-fail-fg)', width: 2 },
  { label: 'Missing (planned)', fill: 'var(--sv-fail-bg)', stroke: 'var(--sv-fail-fg)', dash: '7 5', width: 2 },
  { label: 'Violation', fill: 'var(--sv-fail-bg)', stroke: 'var(--sv-fail-fg)', width: 3 },
  { label: 'Bad citation', fill: 'var(--sv-fail-bg)', stroke: 'var(--sv-fail-border)', badge: true },
  { label: 'Unmapped changed files', fill: 'var(--sv-fail-bg)', stroke: 'var(--sv-fail-fg)', dash: '8 5', width: 1.6 },
];

export function StateLegend() {
  return (
    <section
      aria-label="State legend"
      className="shrink-0 border-t border-line bg-surface px-3 py-2.5"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-caption font-semibold uppercase tracking-wide text-ink-muted">
          Legend
        </h3>
        <span className="text-caption text-ink-muted">Colour means state</span>
      </div>
      <ul className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1">
        {LEGEND_ENTRIES.map((entry) => (
          <li key={entry.label} className="flex items-center gap-1.5 text-caption text-ink-2">
            {entry.badge ? (
              <span
                className="inline-flex w-7 shrink-0 items-center justify-center rounded-sm border border-fail-line bg-fail-tint py-px text-[8px] font-semibold leading-none text-fail"
                aria-hidden="true"
              >
                !
              </span>
            ) : (
              <svg width="28" height="16" viewBox="0 0 28 16" aria-hidden="true" className="shrink-0">
                <rect
                  x="2"
                  y="2.5"
                  width="24"
                  height="11"
                  rx="2.5"
                  fill={entry.fill}
                  stroke={entry.stroke}
                  strokeWidth={entry.width ?? 1.4}
                  {...(entry.dash ? { strokeDasharray: entry.dash } : {})}
                />
              </svg>
            )}
            <span className="leading-tight">{entry.label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default FindingsPanel;
