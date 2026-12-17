// Human-readable report rendering: concise CLI text and PR-ready Markdown.
// Pure, browser-safe (zero node:* imports).

import type { ArchifyCompareResult } from '../vendor/archify/architecture-delta.js';
import type {
  EvaluationReport,
  Finding,
  FindingSeverity,
  SourceCitationCheck,
  SourceExcerpt,
} from './types.js';

const SEVERITY_ORDER: readonly FindingSeverity[] = ['error', 'warning', 'info'];

function citationRange(check: Pick<SourceCitationCheck, 'line' | 'endLine'>): string {
  if (check.line === undefined) return '';
  if (check.endLine !== undefined && check.endLine !== check.line) {
    return `:${check.line}-${check.endLine}`;
  }
  return `:${check.line}`;
}

function citationLabel(check: SourceCitationCheck): string {
  return `${check.path}${citationRange(check)}`;
}

function excerptLineCount(excerpt: SourceExcerpt | undefined): number {
  return excerpt ? excerpt.lines.length : 0;
}

function receiptSummary(receipt: ArchifyCompareResult | null): string {
  if (!receipt) return 'unavailable';
  const c = receipt.summary.components;
  const e = receipt.summary.connections;
  const b = receipt.summary.boundaries;
  return (
    `components +${c.added} ~${c.changed} -${c.removed}`
    + ` | connections +${e.added} ~${e.changed} -${e.removed}`
    + ` | boundaries +${b.added} ~${b.changed} -${b.removed}`
  );
}

function receiptCells(receipt: ArchifyCompareResult | null): readonly string[] {
  if (!receipt) return ['unavailable', '—', '—', '—'];
  const c = receipt.summary.components;
  const e = receipt.summary.connections;
  const b = receipt.summary.boundaries;
  return [
    'ok',
    `+${c.added} ~${c.changed} -${c.removed}`,
    `+${e.added} ~${e.changed} -${e.removed}`,
    `+${b.added} ~${b.changed} -${b.removed}`,
  ];
}

function renderTextEvidence(check: SourceCitationCheck, lines: string[]): void {
  const reason = check.reason ? ` (${check.reason})` : '';
  lines.push(`    evidence: ${citationLabel(check)} [${check.status}]${reason}`);
  if (check.excerpt) {
    lines.push(`    excerpt (line ${check.excerpt.startLine}):`);
    check.excerpt.lines.forEach((sourceLine, index) => {
      lines.push(`      ${check.excerpt!.startLine + index} | ${sourceLine}`);
    });
  }
}

function renderTextFinding(finding: Finding, lines: string[]): void {
  lines.push(`  [${finding.severity.toUpperCase()}] ${finding.title}`);
  lines.push(`    id: ${finding.id}`);
  lines.push(`    kind: ${finding.kind} | rule: ${finding.ruleId} | target: ${finding.targetKind}:${finding.targetId}`);
  lines.push(`    detail: ${finding.detail}`);
  for (const change of finding.changes ?? []) {
    lines.push(`    change: ${change.field}: ${JSON.stringify(change.before)} -> ${JSON.stringify(change.after)}`);
  }
  for (const check of finding.evidence ?? []) {
    renderTextEvidence(check, lines);
  }
  lines.push(`    action: ${finding.suggestedAction}`);
}

export function formatReportText(report: EvaluationReport): string {
  const lines: string[] = [];
  lines.push(`Visual Change Assurance — ${report.title}`);
  lines.push(`Advisory status: ${report.advisoryStatus}`);
  lines.push(`Human review required: ${report.humanReviewRequired ? 'yes' : 'no'}`);
  lines.push(`Canonical digest: ${report.canonicalDigest}`);
  lines.push('');
  lines.push(report.advisoryNotice);
  lines.push('');
  lines.push('Summary:');
  lines.push(`  Errors: ${report.summary.errors}`);
  lines.push(`  Warnings: ${report.summary.warnings}`);
  lines.push(`  Info: ${report.summary.info}`);
  lines.push(`  Unmet planned: ${report.summary.unmetPlanned}`);
  lines.push(`  Unplanned: ${report.summary.unplanned}`);
  lines.push(`  Violations: ${report.summary.violations}`);
  lines.push(`  Invalid/missing evidence: ${report.summary.invalidEvidence}`);
  lines.push(`  Unmapped changed files: ${report.summary.unmappedFiles}`);
  lines.push('');
  lines.push('Receipts:');
  lines.push(`  current -> proposed: ${receiptSummary(report.receipts.currentToProposed)}`);
  lines.push(`  current -> observed: ${receiptSummary(report.receipts.currentToObserved)}`);
  lines.push(`  proposed -> observed: ${receiptSummary(report.receipts.proposedToObserved)}`);
  lines.push('');
  lines.push(`Findings (${report.findings.length}):`);
  if (report.findings.length === 0) {
    lines.push('  None.');
  } else {
    for (const severity of SEVERITY_ORDER) {
      const group = report.findings.filter((finding) => finding.severity === severity);
      if (group.length === 0) continue;
      lines.push(`  ${severity.toUpperCase()} (${group.length})`);
      for (const finding of group) renderTextFinding(finding, lines);
    }
  }
  lines.push('');
  lines.push('Limitations:');
  for (const limitation of report.limitations) {
    lines.push(`  - ${limitation}`);
  }
  return `${lines.join('\n')}\n`;
}

function escapeCell(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function inlineCode(value: string): string {
  const text = value.replace(/\r?\n/g, ' ');
  if (!text.includes('`')) return `\`${text}\``;
  return `\`\` ${text.replace(/`/g, "'")} \`\``;
}

function markdownExcerpt(excerpt: SourceExcerpt, indent: string): string[] {
  const lines: string[] = [];
  lines.push(`${indent}\`\`\`text`);
  excerpt.lines.forEach((sourceLine, index) => {
    lines.push(`${indent}${excerpt.startLine + index} | ${sourceLine}`);
  });
  lines.push(`${indent}\`\`\``);
  return lines;
}

function renderMarkdownFinding(finding: Finding, lines: string[]): void {
  lines.push(`#### [${finding.severity.toUpperCase()}] ${finding.title}`);
  lines.push('');
  lines.push(`- **Rule:** ${inlineCode(finding.ruleId)} (${inlineCode(finding.kind)})`);
  lines.push(`- **Target:** ${inlineCode(`${finding.targetKind}:${finding.targetId}`)}`);
  lines.push(`- **Finding id:** ${inlineCode(finding.id)}`);
  lines.push(`- **Detail:** ${finding.detail}`);
  lines.push(`- **Suggested action:** ${finding.suggestedAction}`);
  if (finding.changes && finding.changes.length > 0) {
    lines.push('');
    lines.push('| Field | Before | After |');
    lines.push('| --- | --- | --- |');
    for (const change of finding.changes) {
      lines.push(
        `| ${inlineCode(change.field)} | ${inlineCode(change.before)} | ${inlineCode(change.after)} |`,
      );
    }
  }
  if (finding.evidence && finding.evidence.length > 0) {
    lines.push('');
    lines.push('**Evidence:**');
    for (const check of finding.evidence) {
      const reason = check.reason ? ` — ${check.reason}` : '';
      lines.push(`- ${inlineCode(citationLabel(check))} (${check.status})${reason}`);
      if (check.excerpt && excerptLineCount(check.excerpt) > 0) {
        lines.push('');
        lines.push(...markdownExcerpt(check.excerpt, '  '));
        lines.push('');
      }
    }
  }
  lines.push('');
}

export function formatReportMarkdown(report: EvaluationReport): string {
  const lines: string[] = [];
  lines.push(`# ${report.title}`);
  lines.push('');
  lines.push(
    `**Advisory status:** \`${report.advisoryStatus}\` · **Human review required:** ${report.humanReviewRequired ? 'yes' : 'no'}`,
  );
  lines.push('');
  lines.push(`> ${report.advisoryNotice}`);
  lines.push('');
  lines.push(`**Canonical digest:** ${inlineCode(report.canonicalDigest)}`);
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| Metric | Count |');
  lines.push('| --- | ---: |');
  lines.push(`| Errors | ${report.summary.errors} |`);
  lines.push(`| Warnings | ${report.summary.warnings} |`);
  lines.push(`| Info | ${report.summary.info} |`);
  lines.push(`| Unmet planned | ${report.summary.unmetPlanned} |`);
  lines.push(`| Unplanned | ${report.summary.unplanned} |`);
  lines.push(`| Violations | ${report.summary.violations} |`);
  lines.push(`| Invalid/missing evidence | ${report.summary.invalidEvidence} |`);
  lines.push(`| Unmapped changed files | ${report.summary.unmappedFiles} |`);
  lines.push('');
  lines.push('## Receipts');
  lines.push('');
  lines.push('| Comparison | Status | Components | Connections | Boundaries |');
  lines.push('| --- | --- | --- | --- | --- |');
  const receiptRows: readonly (readonly [string, ArchifyCompareResult | null])[] = [
    ['current -> proposed', report.receipts.currentToProposed],
    ['current -> observed', report.receipts.currentToObserved],
    ['proposed -> observed', report.receipts.proposedToObserved],
  ];
  for (const [label, receipt] of receiptRows) {
    const cells = receiptCells(receipt);
    lines.push(`| ${escapeCell(label)} | ${cells.map(escapeCell).join(' | ')} |`);
  }
  lines.push('');
  lines.push(`## Findings (${report.findings.length})`);
  lines.push('');
  if (report.findings.length === 0) {
    lines.push('_No findings._');
    lines.push('');
  } else {
    for (const severity of SEVERITY_ORDER) {
      const group = report.findings.filter((finding) => finding.severity === severity);
      if (group.length === 0) continue;
      lines.push(`### ${severity.toUpperCase()} (${group.length})`);
      lines.push('');
      for (const finding of group) renderMarkdownFinding(finding, lines);
    }
  }
  lines.push('## Limitations');
  lines.push('');
  for (const limitation of report.limitations) {
    lines.push(`- ${limitation}`);
  }
  lines.push('');
  return lines.join('\n');
}
