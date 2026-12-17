import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  ElementValidationError,
  ProposedPlanError,
  canonicalHash,
  canonicalJson,
  compareArchitecture,
  componentsOfGraph,
  conformanceCompare,
  conformanceCompareJson,
  connectionProvenance,
  mapChangedFiles,
  parseDeltaReceipt,
  sha256Hex,
  validateElementSet,
  validateProposedCandidate,
} from '../index.js';

function nodeSha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const currentSnapshot = {
  schema_version: 1,
  diagram_type: 'architecture',
  meta: { title: 'Shop Architecture' },
  components: [
    { id: 'web', type: 'frontend', label: 'Web App', pos: [40, 100], size: [160, 60], sources: [{ path: 'apps/web/src/index.ts', line: 1, end_line: 10 }] },
    { id: 'api', type: 'backend', label: 'API Server', pos: [260, 100], size: [160, 60], sources: [{ path: 'apps/api/src/server.ts', line: 1, end_line: 20 }] },
    { id: 'db', type: 'database', label: 'Postgres', pos: [480, 100], size: [160, 60], sources: [{ path: 'packages/db/src/schema.ts', line: 1, end_line: 15 }] },
  ],
  connections: [
    { id: 'web-to-api', from: 'web', to: 'api', label: 'HTTP' },
    { id: 'api-to-db', from: 'api', to: 'db', label: 'SQL' },
  ],
  boundaries: [
    { kind: 'region', label: 'Core', wraps: ['api', 'db'] },
  ],
};

const proposedSnapshot = {
  ...currentSnapshot,
  components: [
    ...currentSnapshot.components,
    { id: 'cache', type: 'database', label: 'Cache', tag: 'planned', pos: [480, 220], size: [160, 60] },
  ],
  connections: [
    ...currentSnapshot.connections,
    { id: 'api-to-cache', from: 'api', to: 'cache', label: 'reads', variant: 'dashed' },
  ],
};

const observedSnapshot = {
  ...currentSnapshot,
  components: [
    ...currentSnapshot.components,
    { id: 'shadow-worker', type: 'backend', label: 'Shadow Worker', pos: [260, 220], size: [160, 60] },
  ],
  connections: [
    ...currentSnapshot.connections,
    { id: 'api-to-shadow', from: 'api', to: 'shadow-worker', label: 'dispatches' },
  ],
};

describe('Step 1 extraction smoke test', () => {
  it('computes pure-TS SHA-256 and canonicalHash identically to node:crypto', () => {
    for (const sample of ['', 'abc', 'héllo 世界', 'a'.repeat(56), 'a'.repeat(1000)]) {
      expect(sha256Hex(sample)).toBe(nodeSha256(sample));
    }
    const objA = { z: 1, a: { c: [true, null, 'ok'], b: 'x' } };
    const objB = { a: { b: 'x', c: [true, null, 'ok'] }, z: 1 };
    expect(canonicalJson(objA)).toBe(canonicalJson(objB));
    expect(canonicalHash(objA)).toBe(nodeSha256(canonicalJson(objA)));
    expect(canonicalHash(objA)).toBe(canonicalHash(objB));
  });

  it('runs real Archify v3.0.1 compareArchitecture and validates receipt contract', () => {
    const receipt = compareArchitecture(currentSnapshot, observedSnapshot);
    expect(receipt.ok).toBe(true);
    expect(receipt.command).toBe('compare');
    expect(receipt.summary.components.added).toBe(1);
    expect(receipt.summary.connections.added).toBe(1);
    expect(receipt.changes.components.map((c) => c.id)).toEqual(['shadow-worker']);
    const parsed = parseDeltaReceipt(receipt);
    expect(parsed.base.title).toBe('Shop Architecture');
    expect(parsed.changes.components[0]?.status).toBe('added');
  });

  it('runs conformanceCompare, connectionProvenance, mapChangedFiles, validateProposedCandidate, and validateElementSet', () => {
    const compare = conformanceCompare(proposedSnapshot, observedSnapshot);
    expect(compare.unmetPlanned).toEqual(['api-to-cache', 'cache']);
    expect(compare.unplanned).toEqual(['api-to-shadow', 'shadow-worker']);
    expect(conformanceCompareJson(compare).unmetPlanned).toEqual(['api-to-cache', 'cache']);

    const prov = connectionProvenance(proposedSnapshot, observedSnapshot);
    expect(prov.observed.map((c) => c.id)).toEqual(['web-to-api', 'api-to-db', 'api-to-shadow']);
    expect(prov.proposedOnly.map((c) => c.id)).toEqual(['api-to-cache']);

    const mapping = mapChangedFiles(
      ['apps/api/src/server.ts', 'README.md'],
      componentsOfGraph(observedSnapshot),
    );
    expect(mapping.byComponent).toEqual([{ componentId: 'api', files: ['apps/api/src/server.ts'] }]);
    expect(mapping.unmapped).toEqual(['README.md']);

    expect(() =>
      validateProposedCandidate(proposedSnapshot, currentSnapshot, [{ title: 'Add cache', componentIds: ['cache'] }]),
    ).not.toThrow();

    expect(() =>
      validateProposedCandidate(
        {
          ...currentSnapshot,
          components: [...currentSnapshot.components, { id: 'bad', type: 'backend', label: 'Bad', sources: [{ path: 'x.ts' }] }],
        },
        currentSnapshot,
        [{ title: 'Add bad', componentIds: ['bad'] }],
      ),
    ).toThrow(ProposedPlanError);

    const { warnings } = validateElementSet([
      { componentId: 'api', refs: ['db'], perspectives: ['overall'] },
      { componentId: 'db', parentComponentId: 'api' },
    ]);
    expect(warnings.length).toBe(1);
    expect(() => validateElementSet([{ componentId: 'api', refs: ['api'] }])).toThrow(ElementValidationError);
  });
});
