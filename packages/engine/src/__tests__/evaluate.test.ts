import { describe, expect, it } from 'vitest';

import { evaluateArchitectureChange, evaluatePolicy } from '../index.js';
import type {
  ArchitectureSnapshot,
  PolicyRule,
  SourceCitationCheck,
  SourceVerificationResult,
} from '../index.js';

const baseComponents = [
  {
    id: 'web',
    type: 'frontend',
    label: 'Web App',
    sublabel: 'SPA',
    tag: 'service',
    sources: [{ path: 'apps/web/src/index.ts', line: 1, end_line: 10 }],
  },
  {
    id: 'api',
    type: 'backend',
    label: 'API Server',
    sublabel: 'HTTP',
    tag: 'service',
    sources: [{ path: 'apps/api/src/server.ts', line: 1, end_line: 20 }],
  },
  {
    id: 'db',
    type: 'database',
    label: 'Postgres',
    sublabel: 'Primary',
    tag: 'database',
    sources: [{ path: 'packages/db/src/schema.ts', line: 1, end_line: 15 }],
  },
];

const baseConnections = [
  { id: 'web-to-api', from: 'web', to: 'api', label: 'HTTP', variant: 'solid' },
  { id: 'api-to-db', from: 'api', to: 'db', label: 'SQL', variant: 'solid' },
];

function makeSnapshot(overrides: Partial<ArchitectureSnapshot> = {}): ArchitectureSnapshot {
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Shop Architecture' },
    components: baseComponents,
    connections: baseConnections,
    boundaries: [{ kind: 'region', label: 'Core', wraps: ['api', 'db'] }],
    ...overrides,
  } as ArchitectureSnapshot;
}

describe('evaluateArchitectureChange', () => {
  it('reports a clean pass with no findings for matching snapshots', () => {
    const snapshot = makeSnapshot();
    const report = evaluateArchitectureChange({
      current: snapshot,
      proposed: snapshot,
      observed: snapshot,
      changedFiles: ['apps/api/src/server.ts'],
      policy: [
        { id: 'sources', kind: 'require-sources', description: 'Every component must cite sources' },
      ],
    });

    expect(report.advisoryStatus).toBe('pass');
    expect(report.advisoryNotice).toBe(
      'Advisory evaluation only. Human engineering review and explicit sign-off are required.',
    );
    expect(report.humanReviewRequired).toBe(false);
    expect(report.findings).toEqual([]);
    expect(report.summary).toEqual({
      errors: 0,
      warnings: 0,
      info: 0,
      unmetPlanned: 0,
      unplanned: 0,
      violations: 0,
      invalidEvidence: 0,
      unmappedFiles: 0,
    });
    expect(report.canonicalDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(report.receipts.currentToProposed?.ok).toBe(true);
    expect(report.receipts.currentToObserved?.ok).toBe(true);
    expect(report.receipts.proposedToObserved?.ok).toBe(true);
    expect(report.changedFiles.byComponent).toEqual([
      { componentId: 'api', files: ['apps/api/src/server.ts'] },
    ]);
    expect(report.changedFiles.unmapped).toEqual([]);
    expect(report.provenance.observed.map((connection) => connection.id)).toEqual([
      'api-to-db',
      'web-to-api',
    ]);
    expect(report.provenance.proposedOnly).toEqual([]);
    expect(report.limitations.length).toBeGreaterThan(0);
    expect('sourceVerification' in report).toBe(false);
  });

  it('blocks on unmet-planned components and connections', () => {
    const current = makeSnapshot();
    const observed = makeSnapshot();
    const proposed = makeSnapshot({
      components: [
        ...baseComponents,
        { id: 'cache', type: 'database', label: 'Cache', tag: 'planned' },
      ],
      connections: [
        ...baseConnections,
        { id: 'api-to-cache', from: 'api', to: 'cache', label: 'reads', variant: 'dashed' },
      ],
    });

    const report = evaluateArchitectureChange({ current, proposed, observed });
    expect(report.advisoryStatus).toBe('fail');
    expect(report.humanReviewRequired).toBe(true);
    expect(report.summary.unmetPlanned).toBe(2);
    expect(report.summary.errors).toBe(2);
    expect(report.findings).toHaveLength(2);

    const componentFinding = report.findings.find((finding) => finding.targetId === 'cache');
    expect(componentFinding).toMatchObject({
      ruleId: 'conformance/unmet-planned',
      kind: 'unmet-planned',
      severity: 'error',
      targetKind: 'component',
      targetId: 'cache',
      suggestedAction: 'Implement the planned element or update and re-approve the architecture plan.',
    });
    const connectionFinding = report.findings.find((finding) => finding.targetId === 'api-to-cache');
    expect(connectionFinding).toMatchObject({
      kind: 'unmet-planned',
      severity: 'error',
      targetKind: 'connection',
      targetId: 'api-to-cache',
      suggestedAction: 'Implement the planned element or update and re-approve the architecture plan.',
    });
  });

  it('reports unplanned drift with configurable severity', () => {
    const current = makeSnapshot();
    const proposed = makeSnapshot();
    const observed = makeSnapshot({
      components: [
        ...baseComponents,
        {
          id: 'shadow-worker',
          type: 'backend',
          label: 'Shadow Worker',
          tag: 'service',
          sources: [{ path: 'apps/shadow/src/index.ts' }],
        },
      ],
      connections: [
        ...baseConnections,
        { id: 'api-to-shadow', from: 'api', to: 'shadow-worker', label: 'dispatches' },
      ],
    });

    const failing = evaluateArchitectureChange({ current, proposed, observed });
    expect(failing.advisoryStatus).toBe('fail');
    expect(failing.summary.unplanned).toBe(2);
    expect(failing.summary.errors).toBe(2);
    expect(failing.findings.every((finding) => finding.kind === 'unplanned')).toBe(true);
    expect(failing.findings.every((finding) => finding.severity === 'error')).toBe(true);
    expect(failing.findings.map((finding) => finding.suggestedAction)).toEqual([
      'Approve this drift into the plan, defer it, or remove the unplanned element.',
      'Approve this drift into the plan, defer it, or remove the unplanned element.',
    ]);

    const warning = evaluateArchitectureChange({
      current,
      proposed,
      observed,
      unplannedSeverity: 'warning',
    });
    expect(warning.advisoryStatus).toBe('needs-review');
    expect(warning.summary.errors).toBe(0);
    expect(warning.summary.warnings).toBe(2);
    expect(warning.summary.unplanned).toBe(2);
    expect(warning.findings.every((finding) => finding.severity === 'warning')).toBe(true);
    expect(warning.findings.every((finding) => finding.ruleId === 'conformance/unplanned')).toBe(true);
  });

  it('emits forbidden-dependency findings for policy violations', () => {
    const snapshot = makeSnapshot();
    const forbidRule = {
      id: 'no-backend-to-database',
      kind: 'forbid-connection' as const,
      description: 'Backend services must not connect directly to databases',
      from: { type: 'backend' },
      to: { type: 'database' },
    } satisfies PolicyRule;
    const policy: readonly PolicyRule[] = [forbidRule];
    const report = evaluateArchitectureChange({
      current: snapshot,
      proposed: snapshot,
      observed: snapshot,
      policy,
    });
    expect(report.advisoryStatus).toBe('fail');
    expect(report.summary.violations).toBe(1);
    expect(report.summary.errors).toBe(1);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      ruleId: 'no-backend-to-database',
      kind: 'forbidden-dependency',
      severity: 'error',
      targetKind: 'connection',
      targetId: 'api-to-db',
    });

    const warningRule: PolicyRule = { ...forbidRule, severity: 'warning' };
    const warningReport = evaluateArchitectureChange({
      current: snapshot,
      proposed: snapshot,
      observed: snapshot,
      policy: [warningRule],
    });
    expect(warningReport.advisoryStatus).toBe('needs-review');
    expect(warningReport.summary.violations).toBe(1);
    expect(warningReport.summary.warnings).toBe(1);
    expect(warningReport.summary.errors).toBe(0);
  });

  it('reports missing and invalid source evidence and attaches verified checks as evidence', () => {
    const worker = { id: 'worker', type: 'backend', label: 'Worker', tag: 'service' };
    const snapshot = makeSnapshot({ components: [...baseComponents, worker] });

    const webCheck: SourceCitationCheck = {
      componentId: 'web',
      path: 'apps/web/src/index.ts',
      line: 1,
      endLine: 10,
      status: 'verified',
      excerpt: { startLine: 1, lines: ['export const web = 1;'] },
    };
    const apiVerified: SourceCitationCheck = {
      componentId: 'api',
      path: 'apps/api/src/server.ts',
      line: 1,
      endLine: 20,
      status: 'verified',
      excerpt: { startLine: 1, lines: ['export const api = 1;'] },
    };
    const apiOutOfRange: SourceCitationCheck = {
      componentId: 'api',
      path: 'apps/api/src/server.ts',
      line: 999,
      status: 'line-out-of-range',
      reason: 'line 999 is outside 1..40',
    };
    const dbMissing: SourceCitationCheck = {
      componentId: 'db',
      path: 'packages/db/src/schema.ts',
      line: 1,
      status: 'missing-file',
      reason: 'file does not exist',
    };
    const workerInvalid: SourceCitationCheck = {
      componentId: 'worker',
      path: '../secret.txt',
      line: 1,
      status: 'invalid-path',
      reason: 'path must not contain ".." segments',
    };
    const sourceVerification: SourceVerificationResult = {
      checks: [webCheck, apiVerified, apiOutOfRange, dbMissing, workerInvalid],
      byComponent: {
        web: [webCheck],
        api: [apiVerified, apiOutOfRange],
        db: [dbMissing],
        worker: [workerInvalid],
      },
    };
    const policy: readonly PolicyRule[] = [
      { id: 'sources', kind: 'require-sources', description: 'Every component must cite sources' },
      {
        id: 'boundary',
        kind: 'require-boundary',
        description: 'Web must be inside a boundary',
        target: { id: 'web' },
      },
    ];

    const report = evaluateArchitectureChange({
      current: snapshot,
      proposed: snapshot,
      observed: snapshot,
      policy,
      sourceVerification,
    });

    expect(report.advisoryStatus).toBe('fail');
    expect(report.sourceVerification).toEqual(sourceVerification);
    expect(report.summary.invalidEvidence).toBe(4);
    expect(report.summary.violations).toBe(1);

    const dbFinding = report.findings.find(
      (finding) => finding.id === 'invalid-source-evidence:db:packages/db/src/schema.ts:1',
    );
    expect(dbFinding).toMatchObject({
      kind: 'invalid-source-evidence',
      severity: 'error',
      targetKind: 'component',
      targetId: 'db',
      evidence: [dbMissing],
    });
    const workerFinding = report.findings.find(
      (finding) => finding.id === 'invalid-source-evidence:worker:../secret.txt:1',
    );
    expect(workerFinding).toMatchObject({
      kind: 'invalid-source-evidence',
      severity: 'error',
      targetId: 'worker',
      evidence: [workerInvalid],
    });
    const apiInvalid = report.findings.find(
      (finding) => finding.id === 'invalid-source-evidence:api:apps/api/src/server.ts:999',
    );
    expect(apiInvalid).toMatchObject({ kind: 'invalid-source-evidence', severity: 'error' });

    const missingSource = report.findings.find(
      (finding) => finding.kind === 'missing-source-evidence',
    );
    expect(missingSource).toMatchObject({
      ruleId: 'sources',
      kind: 'missing-source-evidence',
      severity: 'warning',
      targetKind: 'component',
      targetId: 'worker',
      evidence: [workerInvalid],
    });

    const boundaryViolation = report.findings.find(
      (finding) => finding.kind === 'policy-violation' && finding.ruleId === 'boundary',
    );
    expect(boundaryViolation).toMatchObject({
      severity: 'warning',
      targetKind: 'component',
      targetId: 'web',
      evidence: [webCheck],
    });
  });

  it('flags unmapped changed files as warnings', () => {
    const snapshot = makeSnapshot();
    const report = evaluateArchitectureChange({
      current: snapshot,
      proposed: snapshot,
      observed: snapshot,
      changedFiles: ['apps/api/src/server.ts', 'README.md'],
    });
    expect(report.advisoryStatus).toBe('needs-review');
    expect(report.humanReviewRequired).toBe(true);
    expect(report.summary.unmappedFiles).toBe(1);
    expect(report.summary.warnings).toBe(1);
    expect(report.summary.errors).toBe(0);
    expect(report.changedFiles.unmapped).toEqual(['README.md']);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      kind: 'unmapped-changed-file',
      severity: 'warning',
      targetKind: 'file',
      targetId: 'README.md',
    });
  });

  it('emits field-level changed findings between current and observed', () => {
    const current = makeSnapshot();
    const proposed = makeSnapshot();
    const observed = makeSnapshot({
      components: baseComponents.map((component) =>
        component.id === 'api'
          ? {
              ...component,
              label: 'API Gateway',
              sublabel: 'gRPC',
              type: 'cloud',
              tag: 'edge',
            }
          : component,
      ),
      connections: baseConnections.map((connection) =>
        connection.id === 'web-to-api'
          ? { ...connection, label: 'REST', variant: 'dashed' }
          : connection,
      ),
    });

    const report = evaluateArchitectureChange({ current, proposed, observed });
    expect(report.summary.info).toBe(2);
    expect(report.summary.errors).toBe(0);
    expect(report.summary.warnings).toBe(0);
    expect(report.advisoryStatus).toBe('pass');
    expect(report.humanReviewRequired).toBe(true);

    const componentFinding = report.findings.find((finding) => finding.targetKind === 'component');
    expect(componentFinding).toMatchObject({
      kind: 'changed',
      severity: 'info',
      targetId: 'api',
      changes: [
        { field: 'label', before: 'API Server', after: 'API Gateway' },
        { field: 'sublabel', before: 'HTTP', after: 'gRPC' },
        { field: 'type', before: 'backend', after: 'cloud' },
        { field: 'tag', before: 'service', after: 'edge' },
      ],
    });
    const connectionFinding = report.findings.find((finding) => finding.targetKind === 'connection');
    expect(connectionFinding).toMatchObject({
      kind: 'changed',
      severity: 'info',
      targetId: 'web-to-api',
      changes: [
        { field: 'label', before: 'HTTP', after: 'REST' },
        { field: 'variant', before: 'solid', after: 'dashed' },
      ],
    });
  });

  it('turns malformed snapshots into structured archify/compare errors instead of throwing', () => {
    const good = makeSnapshot();
    const malformedProposed = { ...good, schema_version: 2 } as unknown as ArchitectureSnapshot;

    const report = evaluateArchitectureChange({
      current: good,
      proposed: malformedProposed,
      observed: good,
    });
    expect(report.receipts.currentToProposed).toBeNull();
    expect(report.receipts.proposedToObserved).toBeNull();
    expect(report.receipts.currentToObserved?.ok).toBe(true);
    expect(report.advisoryStatus).toBe('fail');
    expect(
      report.findings.some(
        (finding) =>
          finding.ruleId === 'archify/compare'
          && finding.kind === 'policy-violation'
          && finding.severity === 'error'
          && finding.targetKind === 'snapshot',
      ),
    ).toBe(true);

    expect(() =>
      evaluateArchitectureChange({
        current: good,
        proposed: good,
        observed: null as unknown as ArchitectureSnapshot,
      }),
    ).not.toThrow();
  });

  it('produces a byte-identical canonicalDigest when component, connection, and policy arrays are reordered', () => {
    const orphan = {
      id: 'orphan',
      type: 'backend',
      label: 'Orphan Service',
      tag: 'service',
    };
    const snapshot: ArchitectureSnapshot = makeSnapshot({
      components: [...baseComponents, orphan],
    });
    const reordered: ArchitectureSnapshot = {
      ...snapshot,
      components: [...snapshot.components].reverse(),
      connections: [...snapshot.connections].reverse(),
      boundaries: [...(snapshot.boundaries ?? [])].reverse(),
    };
    const rules: readonly PolicyRule[] = [
      {
        id: 'no-backend-db',
        kind: 'forbid-connection',
        description: 'No direct database access from backend',
        from: { type: 'backend' },
        to: { type: 'database' },
      },
      {
        id: 'sources',
        kind: 'require-sources',
        description: 'Components need sources',
        excludeTags: ['planned'],
      },
    ];

    const first = evaluateArchitectureChange({
      current: snapshot,
      proposed: snapshot,
      observed: snapshot,
      policy: rules,
    });
    const second = evaluateArchitectureChange({
      current: reordered,
      proposed: reordered,
      observed: reordered,
      policy: [...rules].reverse(),
    });

    expect(first.findings.length).toBeGreaterThan(0);
    expect(second.canonicalDigest).toBe(first.canonicalDigest);
    expect(second.findings).toEqual(first.findings);
    expect(second.receipts).toEqual(first.receipts);
    expect(second.provenance).toEqual(first.provenance);
  });
});

describe('evaluatePolicy rule kinds and matchers', () => {
  const snapshot: ArchitectureSnapshot = {
    schema_version: 1,
    diagram_type: 'architecture',
    components: [
      {
        id: 'web',
        type: 'frontend',
        label: 'Web [v2]',
        tag: 'edge',
        sources: [{ path: 'src/web.ts' }],
      },
      {
        id: 'api',
        type: 'backend',
        label: 'API Server',
        tag: 'service',
        sources: [{ path: 'src/api.ts' }],
      },
      {
        id: 'db',
        type: 'database',
        label: 'Postgres',
        tag: 'data',
        sources: [{ path: 'src/db.ts' }],
      },
      { id: 'orphan', type: 'backend', label: 'Orphan', tag: 'util' },
      { id: 'planned', type: 'backend', label: 'Planned', tag: 'planned' },
      { id: 'generated', type: 'backend', label: 'Generated', tag: 'generated' },
    ],
    connections: [
      { id: 'web-api', from: 'web', to: 'api' },
      { id: 'api-db', from: 'api', to: 'db' },
      { id: 'api-orphan', from: 'api', to: 'orphan' },
    ],
    boundaries: [{ kind: 'zone', label: 'Backend', wraps: ['api'] }],
  };

  it('supports all four rule kinds, AND matchers, exclusions, and safe regex fallback', () => {
    const rules: readonly PolicyRule[] = [
      {
        id: 'forbid',
        kind: 'forbid-connection',
        description: 'No api to db',
        from: { ids: ['api'], types: ['backend'], tag: 'service' },
        to: { id: 'db', tags: ['data'] },
      },
      {
        id: 'nonmatch',
        kind: 'forbid-connection',
        description: 'Frontend to database should not match',
        from: { type: 'frontend' },
        to: { type: 'database' },
      },
      {
        id: 'sources',
        kind: 'require-sources',
        description: 'Sources required',
        excludeTypes: ['database'],
        excludeTags: ['generated'],
      },
      {
        id: 'max',
        kind: 'max-outgoing-connections',
        description: 'At most one outgoing connection',
        max: 1,
        target: { labelPattern: '^API' },
      },
      {
        id: 'boundary',
        kind: 'require-boundary',
        description: 'Every [v2] component must be wrapped',
        // Invalid regex (unterminated character class): falls back to substring match.
        target: { labelPattern: '[v2' },
      },
    ];

    const findings = evaluatePolicy(snapshot, rules);
    expect(findings).toHaveLength(4);

    const forbidden = findings.find((finding) => finding.ruleId === 'forbid');
    expect(forbidden).toMatchObject({
      kind: 'forbidden-dependency',
      severity: 'error',
      targetKind: 'connection',
      targetId: 'api-db',
    });
    expect(findings.some((finding) => finding.ruleId === 'nonmatch')).toBe(false);

    const missingSources = findings.find((finding) => finding.ruleId === 'sources');
    expect(missingSources).toMatchObject({
      kind: 'missing-source-evidence',
      severity: 'warning',
      targetKind: 'component',
      targetId: 'orphan',
    });
    expect(
      findings.filter((finding) => finding.kind === 'missing-source-evidence').map((finding) => finding.targetId),
    ).toEqual(['orphan']);

    const maxFinding = findings.find((finding) => finding.ruleId === 'max');
    expect(maxFinding).toMatchObject({
      kind: 'policy-violation',
      severity: 'warning',
      targetKind: 'component',
      targetId: 'api',
    });

    const boundaryFinding = findings.find((finding) => finding.ruleId === 'boundary');
    expect(boundaryFinding).toMatchObject({
      kind: 'policy-violation',
      severity: 'warning',
      targetKind: 'component',
      targetId: 'web',
    });
  });

  it('returns no findings for malformed observations or rule lists', () => {
    expect(evaluatePolicy(null as unknown as ArchitectureSnapshot, [])).toEqual([]);
    expect(
      evaluatePolicy(
        { ...snapshot, components: 'bad', connections: null } as unknown as ArchitectureSnapshot,
        [{ id: 'sources', kind: 'require-sources', description: 'x' }],
      ),
    ).toEqual([]);
  });

  it('respects ignoreTypeOnly on forbid-connection rules and labels static dependency kinds', () => {
    const typedSnapshot = makeSnapshot({
      connections: [
        { id: 'web-to-api', from: 'web', to: 'api', label: 'types', dependencyKind: 'type-only' },
        { id: 'api-to-db', from: 'api', to: 'db', label: 'queries', dependencyKind: 'value' },
      ],
    });
    const rules: PolicyRule[] = [
      {
        id: 'forbid-web-api',
        kind: 'forbid-connection',
        description: 'No runtime web->api coupling',
        from: { id: 'web' },
        to: { id: 'api' },
        ignoreTypeOnly: true,
      },
      {
        id: 'forbid-api-db',
        kind: 'forbid-connection',
        description: 'No api->db direct coupling',
        from: { id: 'api' },
        to: { id: 'db' },
      },
    ];
    const findings = evaluatePolicy(typedSnapshot, rules);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.targetId).toBe('api-to-db');
    expect(findings[0]?.detail).toContain('static value import');
  });
});

describe('extraction completeness and connection evidence checks', () => {
  it('flags incomplete and failed extractions so incomplete observation never passes silently', () => {
    const base = makeSnapshot();
    const incompleteObserved = makeSnapshot({
      meta: {
        title: 'Incomplete Extraction',
        extraction: {
          tool: '@vca/extractor-ts',
          method: 'typescript-compiler-api',
          status: 'incomplete',
          analyzedFiles: 4,
          mappedFiles: 3,
          unmappedFiles: ['src/extra.ts'],
          unresolvedImports: [
            {
              sourceFile: 'src/api.ts',
              line: 3,
              endLine: 3,
              specifier: './missing',
              kind: 'value',
              reason: 'module could not be resolved',
            },
          ],
          diagnostics: [],
          limitations: ['Static import analysis only.'],
        },
      },
    });
    const incompleteReport = evaluateArchitectureChange({
      current: base,
      proposed: base,
      observed: incompleteObserved,
    });
    expect(incompleteReport.advisoryStatus).toBe('needs-review');
    expect(incompleteReport.summary.warnings).toBe(1);
    expect(incompleteReport.findings[0]?.kind).toBe('extraction-incomplete');
    expect(incompleteReport.limitations).toContain('Static import analysis only.');

    const failedObserved = makeSnapshot({
      meta: {
        title: 'Failed Extraction',
        extraction: {
          tool: '@vca/extractor-ts',
          method: 'typescript-compiler-api',
          status: 'failed',
          analyzedFiles: 0,
          mappedFiles: 0,
          unmappedFiles: [],
          unresolvedImports: [],
          diagnostics: ['No TypeScript files found'],
          limitations: [],
        },
      },
    });
    const failedReport = evaluateArchitectureChange({
      current: base,
      proposed: base,
      observed: failedObserved,
    });
    expect(failedReport.advisoryStatus).toBe('fail');
    expect(failedReport.findings[0]?.kind).toBe('extraction-incomplete');
    expect(failedReport.findings[0]?.severity).toBe('error');
  });

  it('rejects revision mismatch between extraction and source verification and attaches connection evidence', () => {
    const base = makeSnapshot();
    const observed = makeSnapshot({
      meta: {
        title: 'Extracted at rev A',
        extraction: {
          tool: '@vca/extractor-ts',
          method: 'typescript-compiler-api',
          status: 'complete',
          revision: 'aaaaaaa111111111111111111111111111111111',
          analyzedFiles: 3,
          mappedFiles: 3,
          unmappedFiles: [],
          unresolvedImports: [],
          diagnostics: [],
          limitations: [],
        },
      },
    });
    const check: SourceCitationCheck = {
      connectionId: 'api-to-db',
      path: 'apps/api/src/server.ts',
      line: 2,
      endLine: 2,
      status: 'verified',
      excerpt: { startLine: 2, lines: ['import { db } from "../../packages/db/src/schema.js";'] },
    };
    const verification: SourceVerificationResult = {
      checkedAtRevision: 'bbbbbbb222222222222222222222222222222222',
      checks: [check],
      byComponent: {},
      byConnection: { 'api-to-db': [check] },
    };

    const report = evaluateArchitectureChange({
      current: base,
      proposed: base,
      observed,
      policy: [
        {
          id: 'no-api-db',
          kind: 'forbid-connection',
          description: 'API must not import DB directly',
          from: { id: 'api' },
          to: { id: 'db' },
        },
      ],
      sourceVerification: verification,
    });

    expect(report.advisoryStatus).toBe('fail');
    const mismatch = report.findings.find((finding) => finding.ruleId === 'source-evidence/revision-mismatch');
    expect(mismatch).toBeDefined();
    expect(mismatch?.severity).toBe('error');

    const forbidden = report.findings.find((finding) => finding.kind === 'forbidden-dependency');
    expect(forbidden?.evidence).toEqual([check]);
  });
});
