// Node-only repository source-evidence verification.
// Provenance: design informed by Archify v3.0.1 `archify/renderers/shared/repository-evidence.mjs`
// (pinned repository-relative path validation, revision-pinned blob reads, and bounded line excerpts).

import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type {
  ArchitectureSnapshot,
  SourceCitationCheck,
  SourceCheckStatus,
  SourceExcerpt,
  SourceVerificationResult,
} from '../types.js';

export interface VerifyArchitectureSourcesOptions {
  readonly repoRoot: string;
  readonly revision?: string;
  readonly contextLines?: number;
}

const MAX_EXCERPT_LINES = 12;

function pathValidationError(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return 'path must be a string';
  if (rawPath.length === 0) return 'path is empty';
  if (rawPath.startsWith('/')) return 'path must be repo-relative (leading slash is not allowed)';
  if (/^[A-Za-z]:/.test(rawPath)) return 'path must not include a Windows drive prefix';
  if (rawPath.includes('\\')) return 'path must use forward slashes (backslash is not allowed)';
  if (/[\u0000-\u001f\u007f]/.test(rawPath)) return 'path contains control characters';
  const segments = rawPath.split('/');
  if (segments.includes('..')) return 'path must not contain ".." segments';
  return null;
}

function isWithin(root: string, target: string): boolean {
  const rel = relative(root, target);
  if (rel === '' || isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${sep}`);
}

type FileRead =
  | { readonly ok: true; readonly content: string }
  | { readonly ok: false; readonly status: SourceCheckStatus; readonly reason: string };

function readWorkingTreeFile(repoRoot: string, sourcePath: string): FileRead {
  const resolvedRoot = resolve(repoRoot);
  const candidate = resolve(resolvedRoot, sourcePath);
  if (!isWithin(resolvedRoot, candidate)) {
    return { ok: false, status: 'invalid-path', reason: 'path resolves outside the repository root' };
  }
  let stats: Stats;
  try {
    stats = statSync(candidate);
  } catch {
    return { ok: false, status: 'missing-file', reason: 'file does not exist' };
  }
  if (!stats.isFile()) {
    return { ok: false, status: 'missing-file', reason: 'path is not a regular file' };
  }
  try {
    const realRoot = realpathSync(resolvedRoot);
    const realCandidate = realpathSync(candidate);
    if (!isWithin(realRoot, realCandidate)) {
      return { ok: false, status: 'invalid-path', reason: 'path resolves outside the repository root' };
    }
    return { ok: true, content: readFileSync(realCandidate, 'utf8') };
  } catch {
    return { ok: false, status: 'missing-file', reason: 'file could not be read' };
  }
}

function readGitFile(repoRoot: string, revision: string, sourcePath: string): FileRead {
  if (revision.trim() === '' || revision.startsWith('-')) {
    return { ok: false, status: 'invalid-path', reason: 'invalid git revision' };
  }
  try {
    const output = execFileSync(
      'git',
      ['--no-replace-objects', '-C', repoRoot, 'cat-file', '-p', `${revision}:${sourcePath}`],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const content = typeof output === 'string' ? output : String(output);
    return { ok: true, content };
  } catch (error) {
    const message = error instanceof Error ? error.message.split(/\r?\n/)[0] ?? error.message : String(error);
    return {
      ok: false,
      status: 'missing-file',
      reason: `git could not read ${revision}:${sourcePath}: ${message}`,
    };
  }
}

function splitSourceLines(content: string): string[] {
  if (content.length === 0) return [];
  const lines = content.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

interface CheckDraft {
  readonly componentId?: string | undefined;
  readonly connectionId?: string | undefined;
  readonly path: string;
  readonly line?: number | undefined;
  readonly endLine?: number | undefined;
  readonly status: SourceCheckStatus;
  readonly reason?: string | undefined;
  readonly excerpt?: SourceExcerpt | undefined;
}

function makeCheck(draft: CheckDraft): SourceCitationCheck {
  return {
    ...(draft.componentId !== undefined ? { componentId: draft.componentId } : {}),
    ...(draft.connectionId !== undefined ? { connectionId: draft.connectionId } : {}),
    path: draft.path,
    ...(draft.line !== undefined ? { line: draft.line } : {}),
    ...(draft.endLine !== undefined ? { endLine: draft.endLine } : {}),
    status: draft.status,
    ...(draft.reason !== undefined ? { reason: draft.reason } : {}),
    ...(draft.excerpt !== undefined ? { excerpt: draft.excerpt } : {}),
  };
}

function verifySingleSource(
  target: { readonly componentId?: string; readonly connectionId?: string },
  source: unknown,
  options: VerifyArchitectureSourcesOptions,
): SourceCitationCheck {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    return makeCheck({
      ...target,
      path: '',
      status: 'invalid-path',
      reason: 'source citation must be an object',
    });
  }
  const rawPath = (source as { path?: unknown }).path;
  const path = typeof rawPath === 'string' ? rawPath : String(rawPath ?? '');
  const rawLine = (source as { line?: unknown }).line;
  const rawEndLine = (source as { end_line?: unknown }).end_line;
  const line = typeof rawLine === 'number' ? rawLine : undefined;
  const endLine = typeof rawEndLine === 'number' ? rawEndLine : undefined;
  const base = {
    ...target,
    path,
    ...(line !== undefined ? { line } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
  };

  const pathError = pathValidationError(rawPath);
  if (pathError !== null) {
    return makeCheck({ ...base, status: 'invalid-path', reason: pathError });
  }

  const revision = options.revision;
  const read = revision !== undefined
    ? readGitFile(options.repoRoot, revision, path)
    : readWorkingTreeFile(options.repoRoot, path);
  if (!read.ok) {
    return makeCheck({ ...base, status: read.status, reason: read.reason });
  }

  const lines = splitSourceLines(read.content);
  const totalLines = lines.length;

  if (rawLine !== undefined) {
    if (line === undefined || !Number.isInteger(line) || line < 1 || line > totalLines) {
      return makeCheck({
        ...base,
        status: 'line-out-of-range',
        reason: `line ${String(rawLine)} is outside 1..${totalLines}`,
      });
    }
  }
  if (rawEndLine !== undefined) {
    const effectiveStart = line ?? 1;
    if (
      endLine === undefined
      || !Number.isInteger(endLine)
      || endLine < effectiveStart
      || endLine > totalLines
    ) {
      return makeCheck({
        ...base,
        status: 'line-out-of-range',
        reason: `end_line ${String(rawEndLine)} is invalid for range starting at ${effectiveStart} (file has ${totalLines} lines)`,
      });
    }
  }

  if (rawLine === undefined && rawEndLine === undefined) {
    return makeCheck({ ...base, status: 'verified' });
  }

  const rangeStart = line ?? 1;
  const rangeEnd = endLine ?? rangeStart;
  const rawContext = options.contextLines;
  const context = typeof rawContext === 'number' && Number.isFinite(rawContext)
    ? Math.max(0, Math.floor(rawContext))
    : 1;
  let excerptStart = Math.max(1, rangeStart - context);
  let excerptEnd = Math.min(totalLines, rangeEnd + context);
  if (excerptEnd - excerptStart + 1 > MAX_EXCERPT_LINES) {
    excerptStart = Math.max(1, rangeStart);
    excerptEnd = Math.min(totalLines, excerptStart + MAX_EXCERPT_LINES - 1);
  }
  const excerpt: SourceExcerpt = {
    startLine: excerptStart,
    lines: lines.slice(excerptStart - 1, excerptEnd),
  };

  return makeCheck({ ...base, status: 'verified', excerpt });
}

function compareChecks(a: SourceCitationCheck, b: SourceCitationCheck): number {
  const strings = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
  return (
    strings(a.componentId ?? '', b.componentId ?? '')
    || strings(a.connectionId ?? '', b.connectionId ?? '')
    || strings(a.path, b.path)
    || (a.line ?? 0) - (b.line ?? 0)
    || (a.endLine ?? a.line ?? 0) - (b.endLine ?? b.line ?? 0)
    || strings(a.status, b.status)
  );
}

export function verifyArchitectureSources(
  snapshot: ArchitectureSnapshot,
  options: VerifyArchitectureSourcesOptions,
): SourceVerificationResult {
  const rawComponents =
    snapshot !== null && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? (snapshot as { components?: unknown }).components
      : undefined;
  const components = Array.isArray(rawComponents) ? rawComponents : [];
  const rawConnections =
    snapshot !== null && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? (snapshot as { connections?: unknown }).connections
      : undefined;
  const connections = Array.isArray(rawConnections) ? rawConnections : [];

  const collected: SourceCitationCheck[] = [];
  for (const component of components) {
    if (component === null || typeof component !== 'object' || Array.isArray(component)) continue;
    const id = (component as { id?: unknown }).id;
    if (typeof id !== 'string') continue;
    const sources = (component as { sources?: unknown }).sources;
    if (!Array.isArray(sources)) continue;
    for (const source of sources) {
      collected.push(verifySingleSource({ componentId: id }, source, options));
    }
  }
  for (const connection of connections) {
    if (connection === null || typeof connection !== 'object' || Array.isArray(connection)) continue;
    const id = (connection as { id?: unknown }).id;
    if (typeof id !== 'string') continue;
    const sources = (connection as { sources?: unknown }).sources;
    if (!Array.isArray(sources)) continue;
    for (const source of sources) {
      collected.push(verifySingleSource({ connectionId: id }, source, options));
    }
  }

  const checks = [...collected].sort(compareChecks);
  const grouped = new Map<string, SourceCitationCheck[]>();
  const groupedConnections = new Map<string, SourceCitationCheck[]>();
  for (const check of checks) {
    if (check.componentId !== undefined) {
      const list = grouped.get(check.componentId);
      if (list) list.push(check);
      else grouped.set(check.componentId, [check]);
    }
    if (check.connectionId !== undefined) {
      const list = groupedConnections.get(check.connectionId);
      if (list) list.push(check);
      else groupedConnections.set(check.connectionId, [check]);
    }
  }
  const byComponent: Readonly<Record<string, readonly SourceCitationCheck[]>> = Object.fromEntries(grouped);
  const byConnection: Readonly<Record<string, readonly SourceCitationCheck[]>> = Object.fromEntries(groupedConnections);
  const revision = options.revision;

  return {
    ...(revision !== undefined ? { checkedAtRevision: revision } : {}),
    checks,
    byComponent,
    ...(groupedConnections.size > 0 ? { byConnection } : {}),
  };
}
