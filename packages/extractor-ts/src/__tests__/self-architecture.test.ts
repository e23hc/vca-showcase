import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  evaluateArchitectureChange,
  type ArchitectureSnapshot,
  type PolicyRule,
} from '@vca/engine';
import { verifyArchitectureSources } from '@vca/engine/node';

import { extractTypeScriptArchitecture, parseExtractionConfig } from '../index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');

const tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup on Windows.
    }
  }
});

describe('VCA self-architecture enforcement', () => {
  it('extracts VCA workspace architecture completely and passes all boundary policy rules', () => {
    const config = parseExtractionConfig(
      JSON.parse(readFileSync(join(REPO_ROOT, 'architecture', 'vca.config.json'), 'utf8')),
      'architecture/vca.config.json',
    );
    const baseline = JSON.parse(
      readFileSync(join(REPO_ROOT, 'architecture', 'vca-baseline.json'), 'utf8'),
    ) as ArchitectureSnapshot;
    const policy = JSON.parse(
      readFileSync(join(REPO_ROOT, 'architecture', 'vca-policy.json'), 'utf8'),
    ) as PolicyRule[];

    const extracted = extractTypeScriptArchitecture({ repoRoot: REPO_ROOT, config });
    expect(extracted.metadata.status).toBe('complete');
    expect(extracted.metadata.unmappedFiles).toEqual([]);
    expect(extracted.metadata.unresolvedImports).toEqual([]);
    expect(extracted.metadata.diagnostics).toEqual([]);
    expect(extracted.snapshot.components.map((c) => c.id)).toEqual([
      'cli',
      'engine-core',
      'engine-node',
      'extractor-ts',
      'web-ui',
    ]);

    const verification = verifyArchitectureSources(extracted.snapshot, { repoRoot: REPO_ROOT });
    expect(verification.checks.every((check) => check.status === 'verified')).toBe(true);

    const report = evaluateArchitectureChange({
      title: 'VCA Self-Architecture Check',
      current: baseline,
      proposed: baseline,
      observed: extracted.snapshot,
      policy,
      sourceVerification: verification,
    });
    expect(report.advisoryStatus).toBe('pass');
    expect(report.findings).toEqual([]);
  });

  it('keeps @vca/engine pure core free of node:* imports and outer-layer dependencies', () => {
    const engineSrcDir = join(REPO_ROOT, 'packages', 'engine', 'src');
    const files = readdirSync(engineSrcDir).filter((name) => name.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(8);

    for (const file of files) {
      const content = readFileSync(join(engineSrcDir, file), 'utf8');
      expect(content).not.toMatch(/from\s+['"]node:/);
      expect(content).not.toMatch(/from\s+['"]@vca\/extractor-ts['"]/);
      expect(content).not.toMatch(/from\s+['"]@vca\/cli['"]/);
      expect(content).not.toMatch(/from\s+['"]\.\/node\//);
    }
  });

  it('detects a forbidden browser-to-node dependency when injected into web-ui source', () => {
    const isolated = mkdtempSync(join(tmpdir(), 'vca-self-arch-drift-'));
    tempRoots.push(isolated);

    for (const rel of [
      'tsconfig.base.json',
      'architecture',
      'packages/engine/src',
      'packages/engine/vendor/archify',
      'packages/extractor-ts/src',
      'packages/cli/src',
      'apps/web/src',
    ]) {
      const src = join(REPO_ROOT, rel);
      const dst = join(isolated, rel);
      mkdirSync(dirname(dst), { recursive: true });
      cpSync(src, dst, { recursive: true });
    }

    // Seed a forbidden browser -> @vca/engine/node import in apps/web/src/App.tsx.
    const appPath = join(isolated, 'apps', 'web', 'src', 'App.tsx');
    const originalApp = readFileSync(appPath, 'utf8');
    writeFileSync(
      appPath,
      `import { verifyArchitectureSources } from '@vca/engine/node';\n${originalApp}\nvoid verifyArchitectureSources;\n`,
      'utf8',
    );

    const config = parseExtractionConfig(
      JSON.parse(readFileSync(join(isolated, 'architecture', 'vca.config.json'), 'utf8')),
      'architecture/vca.config.json',
    );
    const baseline = JSON.parse(
      readFileSync(join(isolated, 'architecture', 'vca-baseline.json'), 'utf8'),
    ) as ArchitectureSnapshot;
    const policy = JSON.parse(
      readFileSync(join(isolated, 'architecture', 'vca-policy.json'), 'utf8'),
    ) as PolicyRule[];

    const extracted = extractTypeScriptArchitecture({ repoRoot: isolated, config });
    expect(extracted.metadata.status).toBe('complete');

    const verification = verifyArchitectureSources(extracted.snapshot, { repoRoot: isolated });
    const report = evaluateArchitectureChange({
      title: 'VCA Self-Architecture Drift Detection',
      current: baseline,
      proposed: baseline,
      observed: extracted.snapshot,
      policy,
      sourceVerification: verification,
    });

    expect(report.advisoryStatus).toBe('fail');
    const forbidden = report.findings.find(
      (finding) => finding.kind === 'forbidden-dependency' && finding.ruleId === 'no-web-to-engine-node',
    );
    expect(forbidden).toBeDefined();
    expect(forbidden?.severity).toBe('error');
    expect(forbidden?.evidence?.[0]?.path).toBe('apps/web/src/App.tsx');
    expect(forbidden?.evidence?.[0]?.status).toBe('verified');
  });
});
