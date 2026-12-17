import { describe, expect, it } from 'vitest';

import {
  ELEMENT_FIELD_LIMIT,
  ElementValidationError,
  ProposedPlanError,
  componentsOfGraph,
  conformanceCompare,
  conformanceCompareJson,
  connectionProvenance,
  mapChangedFiles,
  validateElementSet,
  validateProposedCandidate,
} from '../index.js';

describe('conformanceCompare', () => {
  it('interleaves unmatched members globally sorted by id rather than grouping by status', () => {
    const proposed = {
      components: [{ id: 'd' }, { id: 'b' }, { id: 'a' }],
      connections: [{ id: 'z' }, { id: 'b' }],
    };
    const observed = {
      components: [{ id: 'c' }, { id: 'a' }, { id: 'b' }],
      connections: [{ id: 'a' }, { id: 'z' }],
    };
    const compare = conformanceCompare(proposed, observed);

    expect(compare.components).toEqual([
      { id: 'a', kind: 'component', status: 'matched' },
      { id: 'b', kind: 'component', status: 'matched' },
      { id: 'c', kind: 'component', status: 'unplanned' },
      { id: 'd', kind: 'component', status: 'unmet-planned' },
    ]);
    expect(compare.connections).toEqual([
      { id: 'a', kind: 'connection', status: 'unplanned' },
      { id: 'b', kind: 'connection', status: 'unmet-planned' },
      { id: 'z', kind: 'connection', status: 'matched' },
    ]);
    expect(compare.unmetPlanned).toEqual(['b', 'd']);
    expect(compare.unplanned).toEqual(['a', 'c']);

    const json = conformanceCompareJson(compare);
    expect(json['components']).toEqual([
      { id: 'a', status: 'matched' },
      { id: 'b', status: 'matched' },
      { id: 'c', status: 'unplanned' },
      { id: 'd', status: 'unmet-planned' },
    ]);
    expect(json['unmetPlanned']).toEqual(['b', 'd']);
  });

  it('ignores malformed graphs and malformed entries without throwing', () => {
    expect(conformanceCompare(null, undefined)).toEqual({
      components: [],
      connections: [],
      unmetPlanned: [],
      unplanned: [],
    });
    expect(conformanceCompare('nope', { components: 'bad', connections: {} })).toEqual({
      components: [],
      connections: [],
      unmetPlanned: [],
      unplanned: [],
    });

    const compare = conformanceCompare(
      { components: [null, 7, {}, { id: 3 }, { id: 'ok' }], connections: [null, { from: 'a' }] },
      { components: [{ id: 'ok' }], connections: [{ id: 'c', from: 'a', to: 'b' }] },
    );
    expect(compare.components).toEqual([{ id: 'ok', kind: 'component', status: 'matched' }]);
    expect(compare.connections).toEqual([{ id: 'c', kind: 'connection', status: 'unplanned' }]);
  });
});

describe('connectionProvenance', () => {
  it('keeps only observed-graph connections as observed and separates proposed-only ones', () => {
    const proposed = {
      connections: [
        { id: 'a', from: 'x', to: 'y' },
        { id: 'b', from: 'y', to: 'z', label: 'shared' },
        { id: 'bad', from: 'x' },
      ],
    };
    const observed = {
      connections: [
        { id: 'b', from: 'y', to: 'z', label: 'shared' },
        { id: 'c', from: 'a', to: 'b', label: 'live' },
      ],
    };
    const provenance = connectionProvenance(proposed, observed);
    expect(provenance.observed).toEqual([
      { id: 'b', from: 'y', to: 'z' },
      { id: 'c', from: 'a', to: 'b' },
    ]);
    expect(provenance.proposedOnly).toEqual([{ id: 'a', from: 'x', to: 'y' }]);
  });

  it('returns empty lists for malformed inputs', () => {
    expect(connectionProvenance(null, undefined)).toEqual({ observed: [], proposedOnly: [] });
    expect(connectionProvenance({ connections: 'bad' }, { connections: [null, { id: 'c', from: 1, to: 'x' }] })).toEqual({
      observed: [],
      proposedOnly: [],
    });
  });
});

describe('mapChangedFiles and componentsOfGraph', () => {
  it('maps exact source path matches to every citing component and keeps unmapped files', () => {
    const components = componentsOfGraph({
      components: [
        { id: 'api', sources: [{ path: 'src/api.ts' }, { path: 'src/shared.ts' }] },
        { id: 'web', sources: [{ path: 'src/web.ts' }, { path: 'src/shared.ts' }] },
        { id: 'nosrc', label: 'No sources' },
        { id: 'bad', sources: [{ path: 5 }, null] },
        null,
      ],
    });
    expect(components.map((component) => component.id)).toEqual(['api', 'web']);

    const mapping = mapChangedFiles(
      ['src/api.ts', 'README.md', 'src/shared.ts', 'src/web.ts', 'README.md'],
      components,
    );
    expect(mapping.byComponent).toEqual([
      { componentId: 'api', files: ['src/api.ts', 'src/shared.ts'] },
      { componentId: 'web', files: ['src/shared.ts', 'src/web.ts'] },
    ]);
    expect(mapping.unmapped).toEqual(['README.md', 'README.md']);
  });

  it('returns empty results for malformed graph and empty file lists', () => {
    expect(componentsOfGraph(null)).toEqual([]);
    expect(componentsOfGraph({ components: 'bad' })).toEqual([]);
    expect(mapChangedFiles([], [])).toEqual({ byComponent: [], unmapped: [] });
  });
});

describe('validateProposedCandidate', () => {
  const current = {
    components: [
      { id: 'api', tag: 'service', sources: [{ path: 'src/api.ts' }] },
      { id: 'db', tag: 'database', sources: [{ path: 'src/db.ts' }] },
    ],
    connections: [],
  };

  const validProposed = {
    components: [
      ...current.components,
      { id: 'cache', tag: 'planned', label: 'Cache' },
    ],
    connections: [],
  };

  it('accepts a planned, sourceless new component named by a plan task', () => {
    expect(() =>
      validateProposedCandidate(validProposed, current, [
        { title: 'Add cache', componentIds: ['cache', 'api'] },
      ]),
    ).not.toThrow();
  });

  it('rejects plan tasks with no components or unknown components', () => {
    try {
      validateProposedCandidate(validProposed, current, [{ title: 'Empty task', componentIds: [] }]);
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ProposedPlanError);
      expect((error as ProposedPlanError).code).toBe('task_without_component');
    }
    try {
      validateProposedCandidate(validProposed, current, [{ title: 'Ghost', componentIds: ['ghost'] }]);
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ProposedPlanError);
      expect((error as ProposedPlanError).code).toBe('unknown_component');
    }
  });

  it('requires new proposed components to be tagged planned and carry no sources', () => {
    const untagged = {
      components: [...current.components, { id: 'new', tag: 'service', sources: [{ path: 'src/new.ts' }] }],
      connections: [],
    };
    try {
      validateProposedCandidate(untagged, current, []);
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ProposedPlanError);
      expect((error as ProposedPlanError).code).toBe('planned_must_be_sourceless');
    }

    const plannedWithSources = {
      components: [...current.components, { id: 'new', tag: 'planned', sources: [{ path: 'src/new.ts' }] }],
      connections: [],
    };
    expect(() => validateProposedCandidate(plannedWithSources, current, [])).toThrow(ProposedPlanError);
  });

  it('does not crash on malformed graphs', () => {
    expect(() => validateProposedCandidate(null, undefined, [])).not.toThrow();
  });
});

describe('validateElementSet', () => {
  it('accepts valid elements and returns no warnings for comfortable groups', () => {
    const elements = [
      { componentId: 'group', isGroup: true, perspectives: ['overall' as const] },
      ...Array.from({ length: 5 }, (_, index) => ({
        componentId: `child-${index}`,
        parentComponentId: 'group',
      })),
      { componentId: 'api', refs: ['child-0'], fields: { note: 'ok' } },
    ];
    expect(validateElementSet(elements)).toEqual({ warnings: [] });
  });

  it('warns when a group has fewer than 5 or more than 15 children', () => {
    const tooFew = [
      ...Array.from({ length: 4 }, (_, index) => ({
        componentId: `few-${index}`,
        parentComponentId: 'small',
      })),
    ];
    const fewWarnings = validateElementSet(tooFew).warnings;
    expect(fewWarnings).toHaveLength(1);
    expect(fewWarnings[0]).toContain('small');
    expect(fewWarnings[0]).toContain('4 children');

    const tooMany = Array.from({ length: 16 }, (_, index) => ({
      componentId: `many-${index}`,
      parentComponentId: 'large',
    }));
    const manyWarnings = validateElementSet(tooMany).warnings;
    expect(manyWarnings).toHaveLength(1);
    expect(manyWarnings[0]).toContain('16 children');
  });

  it('throws typed errors for ref_missing, ref_self, duplicate_child, field_limit, and unknown_perspective', () => {
    const expectCode = (elements: Parameters<typeof validateElementSet>[0], code: string) => {
      try {
        validateElementSet(elements);
        throw new Error(`expected ${code}`);
      } catch (error) {
        expect(error).toBeInstanceOf(ElementValidationError);
        expect((error as ElementValidationError).code).toBe(code);
      }
    };

    expectCode([{ componentId: 'api', refs: ['ghost'] }], 'ref_missing');
    expectCode([{ componentId: 'api', refs: ['api'] }], 'ref_self');
    expectCode(
      [
        { componentId: 'child', parentComponentId: 'group' },
        { componentId: 'child', parentComponentId: 'group' },
      ],
      'duplicate_child',
    );
    expectCode(
      [{ componentId: 'api', fields: { description: 'x'.repeat(ELEMENT_FIELD_LIMIT + 1) } }],
      'field_limit',
    );
    expectCode(
      [{ componentId: 'api', perspectives: ['not-a-perspective' as never] }],
      'unknown_perspective',
    );
  });
});
