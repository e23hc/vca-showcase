import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import {
  evaluateArchitectureChange,
  type ArchitectureSnapshot,
  type PolicyRule,
} from '@vca/engine';
import { verifyArchitectureSources } from '@vca/engine/node';
import {
  extractTypeScriptArchitecture,
  parseExtractionConfig,
} from '../index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const demoRoot = join(__dirname, '..', '..', '..', '..', 'examples', 'ts-order-service');

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup on Windows.
    }
  }
});

describe('End-to-end TypeScript verification loop (examples/ts-order-service)', () => {
  it('detects a forbidden dependency from real TS source mutation and passes again after fixing the code', () => {
    const workProject = mkdtempSync(join(tmpdir(), 'vca-e2e-loop-'));
    tempDirs.push(workProject);
    cpSync(join(demoRoot, 'clean'), workProject, { recursive: true });

    const config = parseExtractionConfig(
      JSON.parse(readFileSync(join(demoRoot, 'architecture', 'architecture.config.json'), 'utf8')),
    );
    const current = JSON.parse(
      readFileSync(join(demoRoot, 'architecture', 'current.json'), 'utf8'),
    ) as ArchitectureSnapshot;
    const proposed = JSON.parse(
      readFileSync(join(demoRoot, 'architecture', 'proposed.json'), 'utf8'),
    ) as ArchitectureSnapshot;
    const policy = JSON.parse(
      readFileSync(join(demoRoot, 'architecture', 'policy.json'), 'utf8'),
    ) as PolicyRule[];

    // 1. Clean implementation extracted from actual TypeScript code passes conformance.
    const cleanExtracted = extractTypeScriptArchitecture({ repoRoot: workProject, config });
    expect(cleanExtracted.metadata.status).toBe('complete');
    expect(cleanExtracted.snapshot.connections.map((c) => c.id)).toEqual([
      'api-to-application',
      'api-to-reporting',
      'application-to-domain',
      'application-to-infrastructure',
      'infrastructure-to-domain',
      'reporting-to-domain',
    ]);
    const reportingEdge = cleanExtracted.snapshot.connections.find(
      (c) => c.id === 'reporting-to-domain',
    );
    expect(reportingEdge?.dependencyKind).toBe('type-only');

    const cleanVerification = verifyArchitectureSources(cleanExtracted.snapshot, {
      repoRoot: workProject,
    });
    expect(cleanVerification.checks.every((check) => check.status === 'verified')).toBe(true);

    const cleanReport = evaluateArchitectureChange({
      current,
      proposed,
      observed: cleanExtracted.snapshot,
      policy,
      sourceVerification: cleanVerification,
    });
    expect(cleanReport.advisoryStatus).toBe('pass');
    expect(cleanReport.summary.errors).toBe(0);
    expect(cleanReport.summary.warnings).toBe(0);

    // 2. Mutate real TypeScript source (NO manual editing of observed.json).
    const controllerPath = join(workProject, 'src', 'api', 'orders-controller.ts');
    const cleanSource = readFileSync(controllerPath, 'utf8');
    const driftedSource = readFileSync(
      join(demoRoot, 'drifted', 'src', 'api', 'orders-controller.ts'),
      'utf8',
    );
    writeFileSync(controllerPath, driftedSource, 'utf8');

    const driftedExtracted = extractTypeScriptArchitecture({ repoRoot: workProject, config });
    expect(driftedExtracted.metadata.status).toBe('complete');
    const apiToInfra = driftedExtracted.snapshot.connections.find(
      (c) => c.id === 'api-to-infrastructure',
    );
    expect(apiToInfra).toBeDefined();
    expect(apiToInfra?.dependencyKind).toBe('value');
    expect(apiToInfra?.provenance).toBe('extracted');
    expect(apiToInfra?.sources?.[0]).toMatchObject({
      path: 'src/api/orders-controller.ts',
      line: 3,
      end_line: 3,
    });

    const driftedVerification = verifyArchitectureSources(driftedExtracted.snapshot, {
      repoRoot: workProject,
    });
    const driftedReport = evaluateArchitectureChange({
      current,
      proposed,
      observed: driftedExtracted.snapshot,
      policy,
      sourceVerification: driftedVerification,
    });
    expect(driftedReport.advisoryStatus).toBe('fail');
    const forbidden = driftedReport.findings.find(
      (finding) =>
        finding.kind === 'forbidden-dependency'
        && finding.ruleId === 'no-api-to-infrastructure',
    );
    expect(forbidden).toBeDefined();
    expect(forbidden?.evidence?.[0]?.status).toBe('verified');
    expect(forbidden?.evidence?.[0]?.excerpt?.lines.join('\n')).toContain(
      "import { InMemoryOrderRepository } from '../infrastructure/order-repository.js';",
    );

    // 3. Fix the TypeScript source code and re-extract -> passes again.
    writeFileSync(controllerPath, cleanSource, 'utf8');
    const fixedExtracted = extractTypeScriptArchitecture({ repoRoot: workProject, config });
    const fixedVerification = verifyArchitectureSources(fixedExtracted.snapshot, {
      repoRoot: workProject,
    });
    const fixedReport = evaluateArchitectureChange({
      current,
      proposed,
      observed: fixedExtracted.snapshot,
      policy,
      sourceVerification: fixedVerification,
    });
    expect(fixedReport.advisoryStatus).toBe('pass');
    expect(fixedReport.summary.errors).toBe(0);
    expect(fixedReport.canonicalDigest).toBe(cleanReport.canonicalDigest);
  });
});
