import { describe, expect, it } from 'vitest';
import {
  buildExplorerGraphs,
  buildInnerMap,
  evaluateArchitectureChange,
  findElements,
} from '../index.js';
import type { ArchitectureSnapshot } from '../index.js';

const baseCurrent: ArchitectureSnapshot = {
  schema_version: 1,
  diagram_type: 'architecture',
  components: [
    {
      id: 'api',
      type: 'frontend',
      tag: 'API',
      label: 'API Gateway',
      icon: 'node-js',
      pos: [40, 120],
      size: [200, 64],
      sources: [{ path: 'src/api/index.ts', line: 1, end_line: 10 }],
    },
    {
      id: 'core',
      type: 'backend',
      tag: 'CORE',
      label: 'Order Core',
      sublabel: 'Domain & use-cases',
      icon: 'typescript',
      pos: [320, 120],
      size: [200, 64],
      sources: [{ path: 'src/core/index.ts', line: 1, end_line: 10 }],
    },
    {
      id: 'db',
      type: 'database',
      tag: 'DB',
      label: 'Postgres Store',
      icon: 'postgresql',
      pos: [600, 120],
      size: [200, 64],
      sources: [{ path: 'src/db/store.ts', line: 1, end_line: 10 }],
    },
  ],
  connections: [
    { id: 'api-to-core', from: 'api', to: 'core', label: 'calls' },
    { id: 'core-to-db', from: 'core', to: 'db', label: 'persists' },
  ],
  innerMaps: {
    core: {
      children: [
        {
          id: 'service',
          label: 'Order Service',
          sublabel: 'Use-case orchestration',
          pos: [120, 80],
          size: [190, 60],
          sources: [{ path: 'src/core/service.ts', line: 1, end_line: 25 }],
        },
        {
          id: 'rules',
          label: 'Pricing Rules',
          sublabel: 'Pure invariants',
          pos: [420, 80],
          size: [190, 60],
          sources: [{ path: 'src/core/rules.ts', line: 1, end_line: 20 }],
        },
      ],
      edges: [
        { id: 'service-to-rules', from: 'service', to: 'rules', label: 'validates' },
      ],
      external: [
        { id: 'ext-api-service', from: 'api', to: 'service', label: 'dispatches' },
        { id: 'ext-service-db', from: 'service', to: 'db', label: 'stores' },
      ],
    },
  },
};

describe('explorer-model innerMaps, finder, and brand icons', () => {
  it('propagates icon and hasChildren flags and projects nested inner maps with upstream/downstream ghosts', () => {
    const report = evaluateArchitectureChange({
      current: baseCurrent,
      proposed: baseCurrent,
      observed: baseCurrent,
    });
    const graphs = buildExplorerGraphs(
      { current: baseCurrent, proposed: baseCurrent, observed: baseCurrent },
      report,
    );

    const coreNode = graphs.delta.nodes.find((node) => node.id === 'core');
    expect(coreNode?.icon).toBe('typescript');
    expect(coreNode?.hasChildren).toBe(true);

    const apiNode = graphs.delta.nodes.find((node) => node.id === 'api');
    expect(apiNode?.icon).toBe('node-js');
    expect(apiNode?.hasChildren).toBeUndefined();

    const inner = buildInnerMap(graphs.delta, baseCurrent.innerMaps, 'core');
    expect(inner).not.toBeNull();
    expect(inner!.parent.id).toBe('core');
    expect(inner!.nodes.map((node) => node.id)).toEqual(['core/service', 'core/rules']);
    expect(inner!.nodes[0]?.parent).toBe('core');
    expect(inner!.nodes[0]?.icon).toBe('typescript');

    expect(inner!.ghosts).toHaveLength(2);
    const upstream = inner!.ghosts.find((ghost) => ghost.id === 'api');
    const downstream = inner!.ghosts.find((ghost) => ghost.id === 'db');
    expect(upstream?.side).toBe('upstream');
    expect(downstream?.side).toBe('downstream');
    expect(upstream!.node.pos[0]).toBeLessThan(inner!.nodes[0]!.pos[0]);
    expect(downstream!.node.pos[0]).toBeGreaterThan(inner!.nodes[1]!.pos[0]);

    expect(inner!.edges.map((edge) => edge.id)).toEqual([
      'core/service-to-rules',
      'core/ext-api-service',
      'core/ext-service-db',
    ]);

    expect(buildInnerMap(graphs.delta, baseCurrent.innerMaps, 'api')).toBeNull();
    expect(buildInnerMap(graphs.delta, undefined, 'core')).toBeNull();
  });

  it('ranks finder matches across top-level components and inner-map children', () => {
    const report = evaluateArchitectureChange({
      current: baseCurrent,
      proposed: baseCurrent,
      observed: baseCurrent,
    });
    const graphs = buildExplorerGraphs(
      { current: baseCurrent, proposed: baseCurrent, observed: baseCurrent },
      report,
    );

    const orderMatches = findElements(graphs.delta, 'order', baseCurrent.innerMaps);
    expect(orderMatches.length).toBeGreaterThanOrEqual(2);
    expect(orderMatches.map((match) => match.id)).toContain('core');
    expect(orderMatches.map((match) => match.id)).toContain('core/service');

    const childMatch = findElements(graphs.delta, 'Pricing Rules', baseCurrent.innerMaps);
    expect(childMatch).toHaveLength(1);
    expect(childMatch[0]?.id).toBe('core/rules');
    expect(childMatch[0]?.inside).toBe('Order Core');
    expect(childMatch[0]?.parentId).toBe('core');

    expect(findElements(graphs.delta, '   ', baseCurrent.innerMaps)).toEqual([]);
  });
});
