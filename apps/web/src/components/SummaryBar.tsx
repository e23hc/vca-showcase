// Workbench top bar: scenario selection, view tabs, perspective, advisory verdict,
// focus/fit controls, and deterministic report export.

import { useState } from 'react';
import { formatReportMarkdown, viewIds, viewLabels } from '@vca/engine';
import type { EvaluationReport, FinderMatch, SnapshotPerspective, ViewId } from '@vca/engine';
import type { ScenarioBundle } from '../scenarios/builtin';

export interface SummaryBarProps {
  readonly scenarios: readonly ScenarioBundle[];
  readonly scenarioId: string;
  readonly onScenarioChange: (id: string) => void;
  readonly view: ViewId;
  readonly onViewChange: (view: ViewId) => void;
  readonly perspectives: readonly SnapshotPerspective[];
  readonly perspectiveId: string | null;
  readonly onPerspectiveChange: (id: string | null) => void;
  readonly report: EvaluationReport;
  readonly focusActive: boolean;
  readonly canFocus: boolean;
  readonly onFocusSelected: () => void;
  readonly onClearFocus: () => void;
  readonly onResetFit: () => void;
  readonly onOpenCustom: () => void;
  readonly finderQuery?: string;
  readonly finderMatches?: readonly FinderMatch[];
  readonly onFinderQueryChange?: (query: string) => void;
  readonly onSelectFinderMatch?: (match: FinderMatch) => void;
  readonly onPrevFinding?: () => void;
  readonly onNextFinding?: () => void;
}

type ExportKind = 'markdown' | 'json';

interface ExportPreview {
  readonly kind: ExportKind;
  readonly filename: string;
  readonly content: string;
  readonly downloaded: boolean;
}

const VERDICT_LABEL: Record<EvaluationReport['advisoryStatus'], string> = {
  pass: 'Pass',
  'needs-review': 'Needs Review',
  fail: 'Fail',
};

const VERDICT_CLASS: Record<EvaluationReport['advisoryStatus'], string> = {
  pass: 'border-pass-line bg-pass-tint text-pass',
  'needs-review': 'border-unknown-line bg-unknown-tint text-unknown',
  fail: 'border-fail-line bg-fail-tint text-fail',
};

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug.slice(0, 60) : 'architecture-report';
}

function tryDownload(content: string, filename: string, mime: string): boolean {
  if (
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }
  try {
    const blob = new Blob([content], { type: mime });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    if (typeof URL.revokeObjectURL === 'function') {
      window.setTimeout(() => URL.revokeObjectURL(href), 0);
    }
    return true;
  } catch {
    return false;
  }
}

export function SummaryBar({
  scenarios,
  scenarioId,
  onScenarioChange,
  view,
  onViewChange,
  perspectives,
  perspectiveId,
  onPerspectiveChange,
  report,
  focusActive,
  canFocus,
  onFocusSelected,
  onClearFocus,
  onResetFit,
  onOpenCustom,
  finderQuery = '',
  finderMatches = [],
  onFinderQueryChange,
  onSelectFinderMatch,
  onPrevFinding,
  onNextFinding,
}: SummaryBarProps) {
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  const verdictLabel = VERDICT_LABEL[report.advisoryStatus];
  const verdictClass = VERDICT_CLASS[report.advisoryStatus];

  const handleExport = (kind: ExportKind) => {
    const base = slugify(report.title);
    const filename = kind === 'markdown' ? `${base}.md` : `${base}.json`;
    const content =
      kind === 'markdown'
        ? formatReportMarkdown(report)
        : `${JSON.stringify(report, null, 2)}\n`;
    const mime = kind === 'markdown' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8';
    const downloaded = tryDownload(content, filename, mime);
    setCopyStatus(null);
    setPreview({ kind, filename, content, downloaded });
  };

  const handleCopy = () => {
    if (!preview) return;
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clipboard && typeof clipboard.writeText === 'function') {
      void clipboard
        .writeText(preview.content)
        .then(() => setCopyStatus('Copied to clipboard.'))
        .catch(() => setCopyStatus('Clipboard unavailable — select the preview text to copy.'));
    } else {
      setCopyStatus('Clipboard unavailable — select the preview text to copy.');
    }
  };

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2.5">
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="text-title font-semibold text-ink">Visual Change Assurance</span>
          <span className="text-caption text-ink-muted">Deterministic architecture workbench</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-caption text-ink-muted">
            <span>Scenario</span>
            <select
              aria-label="Scenario"
              value={scenarioId}
              onChange={(event) => onScenarioChange(event.target.value)}
              className="h-8 max-w-[260px] truncate rounded-sm border border-control bg-surface px-2 text-small text-ink"
            >
              {scenarios.map((scenario) => (
                <option key={scenario.id} value={scenario.id}>
                  {scenario.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={onOpenCustom}
            className="h-8 rounded-sm border border-control bg-surface px-2.5 text-small font-medium text-ink hover:bg-hover"
          >
            Custom JSON...
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Architecture view"
          className="flex items-center gap-0.5 rounded-md border border-line bg-sunken p-0.5"
        >
          {viewIds.map((viewId) => {
            const active = viewId === view;
            return (
              <button
                key={viewId}
                type="button"
                role="tab"
                aria-selected={active}
                data-view-tab={viewId}
                onClick={() => onViewChange(viewId)}
                className={`rounded-sm px-2.5 py-1 text-small font-medium transition-colors ${
                  active ? 'bg-inverse text-ink-inverse' : 'text-ink-2 hover:bg-hover'
                }`}
              >
                {viewLabels[viewId]}
              </button>
            );
          })}
        </div>

        {perspectives.length > 0 ? (
          <label className="flex items-center gap-1.5 text-caption text-ink-muted">
            <span>Perspective</span>
            <select
              aria-label="Perspective"
              value={perspectiveId ?? ''}
              onChange={(event) =>
                onPerspectiveChange(event.target.value === '' ? null : event.target.value)
              }
              className="h-8 max-w-[220px] rounded-sm border border-control bg-surface px-2 text-small text-ink"
            >
              <option value="">All elements</option>
              {perspectives.map((perspective) => (
                <option key={perspective.id} value={perspective.id}>
                  {perspective.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {onFinderQueryChange && onSelectFinderMatch ? (
          <div className="relative">
            <input
              type="search"
              aria-label="Find component"
              placeholder="Find component..."
              value={finderQuery}
              onChange={(event) => onFinderQueryChange(event.target.value)}
              className="h-8 w-40 rounded-sm border border-control bg-surface px-2 text-small text-ink placeholder:text-ink-muted focus:outline-none focus:ring-1 focus:ring-line-strong"
            />
            {finderQuery.trim().length > 0 ? (
              <div
                role="listbox"
                aria-label="Component search results"
                className="absolute left-0 top-9 z-30 max-h-60 w-64 overflow-y-auto rounded-sm border border-line-strong bg-surface py-1 shadow-overlay"
              >
                {finderMatches.length === 0 ? (
                  <div className="px-2.5 py-1.5 text-caption text-ink-muted">No matching components</div>
                ) : (
                  finderMatches.slice(0, 8).map((match) => (
                    <button
                      key={match.id}
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => onSelectFinderMatch(match)}
                      className="block w-full px-2.5 py-1.5 text-left hover:bg-hover"
                    >
                      <div className="truncate text-small font-medium text-ink">{match.label}</div>
                      <div className="truncate font-mono text-caption text-ink-muted">
                        {match.inside ? `inside ${match.inside}` : match.sublabel || match.id}
                      </div>
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div
            className="flex flex-col items-end leading-tight"
            data-testid="advisory-verdict-group"
          >
            <div className="flex items-center gap-1.5">
              <span
                data-testid="advisory-verdict"
                className={`inline-flex items-center rounded-sm border px-2 py-0.5 text-caption font-semibold ${verdictClass}`}
              >
                {verdictLabel}
              </span>
              <span className="text-caption font-medium text-ink-muted">Advisory</span>
            </div>
            <span className="mt-0.5 text-caption text-ink-muted">
              Advisory — human sign-off required
            </span>
          </div>

          <div className="flex items-center gap-1">
            {onPrevFinding && onNextFinding ? (
              <>
                <button
                  type="button"
                  onClick={onPrevFinding}
                  disabled={report.findings.length === 0}
                  title="Previous finding"
                  aria-label="Previous finding"
                  className="h-8 rounded-sm border border-control bg-surface px-2 text-small font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:border-line disabled:text-ink-disabled"
                >
                  Prev finding
                </button>
                <button
                  type="button"
                  onClick={onNextFinding}
                  disabled={report.findings.length === 0}
                  title="Next finding"
                  aria-label="Next finding"
                  className="h-8 rounded-sm border border-control bg-surface px-2 text-small font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:border-line disabled:text-ink-disabled"
                >
                  Next finding
                </button>
              </>
            ) : null}
            {focusActive ? (
              <button
                type="button"
                onClick={onClearFocus}
                className="h-8 rounded-sm border border-control bg-surface px-2.5 text-small font-medium text-ink hover:bg-hover"
              >
                Clear focus
              </button>
            ) : (
              <button
                type="button"
                onClick={onFocusSelected}
                disabled={!canFocus}
                title={
                  canFocus
                    ? 'Dim everything outside the selected neighbourhood'
                    : 'Select a node or connection first'
                }
                className="h-8 rounded-sm border border-control bg-surface px-2.5 text-small font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:border-line disabled:text-ink-disabled"
              >
                Focus
              </button>
            )}
            <button
              type="button"
              onClick={onResetFit}
              className="h-8 rounded-sm border border-control bg-surface px-2.5 text-small font-medium text-ink hover:bg-hover"
            >
              Reset Fit
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleExport('markdown')}
              className="h-8 rounded-sm border border-control bg-surface px-2.5 text-small font-medium text-ink hover:bg-hover"
            >
              Export Markdown
            </button>
            <button
              type="button"
              onClick={() => handleExport('json')}
              className="h-8 rounded-sm border border-control bg-surface px-2.5 text-small font-medium text-ink hover:bg-hover"
            >
              Export JSON
            </button>
          </div>
        </div>
      </header>

      {preview ? (
        <div
          className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-[var(--sv-overlay-scrim)] p-4"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setPreview(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Export preview"
            className="my-10 w-full max-w-3xl rounded-md border border-line-strong bg-surface p-4 shadow-overlay"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-title font-semibold text-ink">
                  {preview.kind === 'markdown' ? 'Markdown export' : 'JSON export'}
                </h2>
                <p className="mt-0.5 text-small text-ink-muted">
                  {preview.filename}
                  {preview.downloaded
                    ? ' — download started; preview shown below.'
                    : ' — browser download is unavailable here; copy the preview below.'}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="h-8 rounded-sm border border-control bg-surface px-2.5 text-small font-medium text-ink hover:bg-hover"
                >
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="h-8 rounded-sm border border-control bg-surface px-2.5 text-small font-medium text-ink hover:bg-hover"
                >
                  Close
                </button>
              </div>
            </div>
            {copyStatus ? (
              <p className="mt-2 text-caption text-ink-muted" role="status">
                {copyStatus}
              </p>
            ) : null}
            <textarea
              readOnly
              value={preview.content}
              aria-label="Export preview content"
              rows={18}
              className="mt-3 w-full resize-y rounded-sm border border-line bg-sunken p-2 font-mono text-caption text-ink"
            />
          </div>
        </div>
      ) : null}
    </>
  );
}

export default SummaryBar;
