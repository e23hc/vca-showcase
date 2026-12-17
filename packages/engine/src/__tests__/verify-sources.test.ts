import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ArchitectureSnapshot, SnapshotComponent } from '../index.js';
import { verifyArchitectureSources } from '../node/index.js';

let repoRoot = '';
let revision = '';
let finalLines: string[] = [];

function git(args: string[]): string {
  return execFileSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function snapshotOf(components: readonly SnapshotComponent[]): ArchitectureSnapshot {
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    components,
    connections: [],
  };
}

beforeAll(() => {
  repoRoot = mkdtempSync(join(tmpdir(), 'vca-verify-sources-'));
  mkdirSync(join(repoRoot, 'src'), { recursive: true });

  const initialLines = Array.from({ length: 20 }, (_, index) =>
    index === 0 ? '// version-one' : `export const line${index + 1} = ${index + 1};`,
  );
  writeFileSync(join(repoRoot, 'src', 'app.ts'), `${initialLines.join('\n')}\n`, 'utf8');

  git(['init']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'VCA Test']);
  git(['config', 'core.autocrlf', 'false']);
  git(['add', '-A']);
  git(['commit', '-m', 'initial architecture sources']);
  revision = git(['rev-parse', 'HEAD']).trim();

  finalLines = Array.from({ length: 20 }, (_, index) =>
    index === 0 ? '// version-two' : `export const line${index + 1} = ${index + 1};`,
  );
  writeFileSync(join(repoRoot, 'src', 'app.ts'), `${finalLines.join('\n')}\n`, 'utf8');
  git(['add', '-A']);
  git(['commit', '-m', 'update architecture sources']);
});

afterAll(() => {
  try {
    rmSync(repoRoot, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup on Windows where a transient lock can keep a temp file open.
  }
});

describe('verifyArchitectureSources', () => {
  it('verifies valid citations with bounded excerpts and reports missing, out-of-range, and invalid paths', () => {
    const components: SnapshotComponent[] = [
      {
        id: 'api',
        type: 'backend',
        label: 'API',
        sources: [{ path: 'src/app.ts', line: 3, end_line: 5 }],
      },
      {
        id: 'missing',
        type: 'backend',
        label: 'Missing',
        sources: [{ path: 'src/missing.ts', line: 1 }],
      },
      {
        id: 'out',
        type: 'backend',
        label: 'Out of range',
        sources: [{ path: 'src/app.ts', line: 999 }],
      },
      {
        id: 'badRange',
        type: 'backend',
        label: 'Bad range',
        sources: [{ path: 'src/app.ts', line: 5, end_line: 2 }],
      },
      {
        id: 'traversal',
        type: 'backend',
        label: 'Traversal',
        sources: [{ path: '../escape.ts' }],
      },
      {
        id: 'backslash',
        type: 'backend',
        label: 'Backslash',
        sources: [{ path: 'src\\app.ts' }],
      },
      {
        id: 'absolute',
        type: 'backend',
        label: 'Absolute',
        sources: [{ path: '/etc/passwd' }],
      },
      {
        id: 'drive',
        type: 'backend',
        label: 'Drive',
        sources: [{ path: 'C:/app.ts' }],
      },
      {
        id: 'control',
        type: 'backend',
        label: 'Control',
        sources: [{ path: 'src/\u0000app.ts' }],
      },
      {
        id: 'empty',
        type: 'backend',
        label: 'Empty',
        sources: [{ path: '' }],
      },
      {
        id: 'long',
        type: 'backend',
        label: 'Long range',
        sources: [{ path: 'src/app.ts', line: 2, end_line: 15 }],
      },
      { id: 'nosources', type: 'backend', label: 'No sources' },
    ];

    const result = verifyArchitectureSources(snapshotOf(components), { repoRoot });
    expect('checkedAtRevision' in result).toBe(false);

    const ids = components.map((component) => component.id).sort();
    expect(result.checks.map((check) => check.componentId)).toEqual(ids.filter((id) => id !== 'nosources'));
    expect(result.byComponent['nosources']).toBeUndefined();

    const byId = (id: string) => result.byComponent[id]?.[0];

    const valid = byId('api');
    expect(valid).toMatchObject({
      componentId: 'api',
      path: 'src/app.ts',
      line: 3,
      endLine: 5,
      status: 'verified',
    });
    expect(valid?.excerpt).toEqual({
      startLine: 2,
      lines: finalLines.slice(1, 6),
    });

    const missing = byId('missing');
    expect(missing).toMatchObject({ status: 'missing-file', path: 'src/missing.ts', line: 1 });
    expect(missing?.reason).toBeTruthy();
    expect(missing?.excerpt).toBeUndefined();

    expect(byId('out')).toMatchObject({ status: 'line-out-of-range', line: 999 });
    expect(byId('badRange')).toMatchObject({ status: 'line-out-of-range', line: 5, endLine: 2 });

    for (const id of ['traversal', 'backslash', 'absolute', 'drive', 'control', 'empty']) {
      const check = byId(id);
      expect(check?.status, id).toBe('invalid-path');
      expect(check?.reason, id).toBeTruthy();
    }

    const longRange = byId('long');
    expect(longRange?.status).toBe('verified');
    expect(longRange?.excerpt?.startLine).toBe(2);
    expect(longRange?.excerpt?.lines).toHaveLength(12);
    expect(longRange?.excerpt?.lines).toEqual(finalLines.slice(1, 13));
  });

  it('respects contextLines and rejects path traversal even when a revision is pinned', () => {
    const snapshot = snapshotOf([
      {
        id: 'api',
        type: 'backend',
        label: 'API',
        sources: [{ path: 'src/app.ts', line: 3, end_line: 5 }],
      },
      {
        id: 'traversal',
        type: 'backend',
        label: 'Traversal',
        sources: [{ path: '../escape.ts' }],
      },
    ]);

    const zeroContext = verifyArchitectureSources(snapshot, { repoRoot, contextLines: 0 });
    expect(zeroContext.byComponent['api']?.[0]?.excerpt).toEqual({
      startLine: 3,
      lines: finalLines.slice(2, 5),
    });

    const twoContext = verifyArchitectureSources(snapshot, { repoRoot, contextLines: 2 });
    expect(twoContext.byComponent['api']?.[0]?.excerpt).toEqual({
      startLine: 1,
      lines: finalLines.slice(0, 7),
    });

    const pinned = verifyArchitectureSources(snapshot, { repoRoot, revision });
    expect(pinned.byComponent['traversal']?.[0]?.status).toBe('invalid-path');
  });

  it('reads pinned git revisions through --no-replace-objects cat-file', () => {
    const snapshot = snapshotOf([
      {
        id: 'api',
        type: 'backend',
        label: 'API',
        sources: [{ path: 'src/app.ts', line: 1, end_line: 1 }],
      },
      {
        id: 'missing',
        type: 'backend',
        label: 'Missing',
        sources: [{ path: 'src/missing.ts', line: 1 }],
      },
    ]);

    const atRevision = verifyArchitectureSources(snapshot, { repoRoot, revision });
    expect(atRevision.checkedAtRevision).toBe(revision);
    const pinnedCheck = atRevision.byComponent['api']?.[0];
    expect(pinnedCheck?.status).toBe('verified');
    expect(pinnedCheck?.excerpt?.startLine).toBe(1);
    expect(pinnedCheck?.excerpt?.lines[0]).toBe('// version-one');
    expect(atRevision.byComponent['missing']?.[0]?.status).toBe('missing-file');

    const workingTree = verifyArchitectureSources(snapshot, { repoRoot });
    expect('checkedAtRevision' in workingTree).toBe(false);
    const currentCheck = workingTree.byComponent['api']?.[0];
    expect(currentCheck?.status).toBe('verified');
    expect(currentCheck?.excerpt?.lines[0]).toBe('// version-two');
  });

  it('verifies connection source citations and populates byConnection deterministically', () => {
    const snapshot: ArchitectureSnapshot = {
      schema_version: 1,
      diagram_type: 'architecture',
      components: [
        { id: 'api', type: 'backend', label: 'API', sources: [{ path: 'src/app.ts', line: 1, end_line: 2 }] },
        { id: 'db', type: 'database', label: 'DB' },
      ],
      connections: [
        {
          id: 'api-to-db',
          from: 'api',
          to: 'db',
          sources: [{ path: 'src/app.ts', line: 4, end_line: 4 }],
        },
      ],
    };

    const result = verifyArchitectureSources(snapshot, { repoRoot, revision });
    expect(result.byConnection?.['api-to-db']?.[0]).toMatchObject({
      connectionId: 'api-to-db',
      path: 'src/app.ts',
      line: 4,
      endLine: 4,
      status: 'verified',
    });
    expect(result.byConnection?.['api-to-db']?.[0]?.excerpt?.lines).toContain('export const line4 = 4;');
  });
});
