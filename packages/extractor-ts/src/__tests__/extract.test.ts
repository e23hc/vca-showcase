import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { evaluateArchitectureChange, type ArchitectureSnapshot } from '@vca/engine';
import { verifyArchitectureSources } from '@vca/engine/node';

import {
  ExtractionConfigError,
  extractTypeScriptArchitecture,
  matchGlob,
  parseExtractionConfig,
  resolveGitRevision,
  toPosixRelative,
  type ArchitectureExtractionConfig,
  type ExtractionResult,
} from '../index.js';

const tempRoots: string[] = [];

function writeProjectFiles(root: string, files: Record<string, string>): void {
  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = join(root, ...relativePath.split('/'));
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, 'utf8');
  }
}

function createProject(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'vca-extractor-ts-'));
  tempRoots.push(root);
  writeProjectFiles(root, files);
  return root;
}

function git(repoRoot: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function getConnection(result: ExtractionResult, id: string) {
  const found = result.snapshot.connections.find((connection) => connection.id === id);
  if (found === undefined) throw new Error(`Expected connection ${id}`);
  return found;
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup on Windows where a transient lock can keep a temp file open.
    }
  }
});

describe('config parsing and glob matching', () => {
  it('parses a valid extraction config and rejects malformed input', () => {
    const parsed = parseExtractionConfig(
      {
        title: 'Demo',
        tsconfig: 'tsconfig.json',
        include: ['src/**/*.ts'],
        ignorePatterns: ['dist/**'],
        ignoreExternalPackages: true,
        components: [
          {
            id: 'api',
            type: 'frontend',
            label: 'API',
            sublabel: 'HTTP',
            tag: 'API',
            pos: [10, 20],
            size: [100, 60],
            paths: ['src/api/**'],
            fields: { description: 'HTTP entry point' },
          },
        ],
        boundaries: [{ kind: 'region', label: 'Core', wraps: ['api'] }],
        perspectives: [{ id: 'overall', label: 'Overall', elements: ['api'] }],
      },
      'architecture.config.json',
    );

    expect(parsed.title).toBe('Demo');
    expect(parsed.components).toHaveLength(1);
    expect(parsed.components[0]?.paths).toEqual(['src/api/**']);
    expect(parsed.boundaries?.[0]?.label).toBe('Core');

    expect(() => parseExtractionConfig({ components: [] })).toThrow(ExtractionConfigError);
    expect(() => parseExtractionConfig({
      components: [{ id: 'a', type: 'backend', label: 'A', paths: [] }],
    })).toThrow(ExtractionConfigError);
    expect(() => parseExtractionConfig({
      components: [
        { id: 'a', type: 'backend', label: 'A', paths: ['src/a/**'] },
        { id: 'a', type: 'backend', label: 'Duplicate', paths: ['src/b/**'] },
      ],
    })).toThrow(/duplicate component id/);
    expect(() => parseExtractionConfig({
      components: [{ id: 'a', type: 'backend', label: 'A', paths: ['src/a/**'], pos: [1] }],
    })).toThrow(ExtractionConfigError);
  });

  it('matches POSIX globs and normalizes relative paths', () => {
    expect(matchGlob('src/api/users.ts', 'src/api/**')).toBe(true);
    expect(matchGlob('src/api/users.ts', 'src/api')).toBe(true);
    expect(matchGlob('src/api/nested/users.ts', 'src/api/**')).toBe(true);
    expect(matchGlob('src/api/users.ts', 'src/api/*.ts')).toBe(true);
    expect(matchGlob('src/api/nested/users.ts', 'src/api/*.ts')).toBe(false);
    expect(matchGlob('src/api/users.ts', 'src/apix/users.ts')).toBe(false);
    expect(matchGlob('src/api/users.ts', 'src/api/users.ts')).toBe(true);
    expect(matchGlob('src/api/user1.ts', 'src/api/user?.ts')).toBe(true);
    expect(matchGlob('src/api/users.ts', '**/*.ts')).toBe(true);
    expect(matchGlob('users.ts', '**/*.ts')).toBe(true);
    expect(matchGlob('src/api/users.ts', '**/*.test.ts')).toBe(false);
    expect(toPosixRelative('/repo', '/repo/src/api/users.ts')).toBe('src/api/users.ts');
  });
});

describe('extractTypeScriptArchitecture', () => {
  it('resolves ESM .js imports, barrels, and tsconfig path aliases with verified line evidence', () => {
    const repoRoot = createProject({
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          baseUrl: '.',
          paths: { '@domain/*': ['src/domain/*'] },
          strict: true,
        },
        include: ['src/**/*.ts', 'vitest.config.ts'],
      }),
      'vitest.config.ts': 'export default {};\n',
      'src/domain/order.ts': [
        'export interface Order {',
        '  readonly id: string;',
        '}',
        'export function createOrder(id: string): Order {',
        '  return { id };',
        '}',
      ].join('\n') + '\n',
      'src/domain/index.ts': [
        "export * from './order.js';",
        "export type { Order } from './order.js';",
      ].join('\n') + '\n',
      'src/application/order-service.ts': [
        '// Application layer',
        "import { createOrder } from '../domain';",
        "import type { Order } from '@domain/order.js';",
        "import { randomUUID } from 'node:crypto';",
        '',
        'export class OrderService {',
        '  create(id?: string): Order {',
        '    return createOrder(id ?? randomUUID());',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/api/controller.ts': [
        "import { OrderService } from '../application/order-service.js';",
        "import type { Order } from '@domain/index.js';",
        '',
        'export class Controller {',
        '  constructor(private readonly service: OrderService) {}',
        '  get(): Order {',
        '    return this.service.create();',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/infrastructure/repository.ts': [
        "import type { Order } from '@domain/order.js';",
        '',
        'export class Repository {',
        '  save(_order: Order): void {}',
        '}',
      ].join('\n') + '\n',
      'src/domain/order.test.ts': "import '../api/controller.js';\n",
    });

    const config = parseExtractionConfig({
      title: 'Resolution Demo',
      subtitle: 'Extracted from test sources',
      tsconfig: 'tsconfig.json',
      include: ['src/**/*.ts'],
      ignorePatterns: ['**/*.test.ts'],
      ignoreExternalPackages: true,
      components: [
        {
          id: 'api',
          type: 'frontend',
          label: 'API',
          paths: ['src/api/**'],
          fields: { description: 'HTTP boundary' },
        },
        { id: 'application', type: 'backend', label: 'Application', paths: ['src/application/**'] },
        { id: 'domain', type: 'backend', label: 'Domain', paths: ['src/domain'] },
        { id: 'infrastructure', type: 'database', label: 'Infrastructure', paths: ['src/infrastructure/**'] },
      ],
      boundaries: [{ kind: 'region', label: 'Core', wraps: ['application', 'domain', 'planned'] }],
      perspectives: [{ id: 'overall', label: 'Overall', elements: ['api', 'domain', 'planned'] }],
    }, 'architecture.config.json');

    const first = extractTypeScriptArchitecture({ repoRoot, config });
    const second = extractTypeScriptArchitecture({ repoRoot, config });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));

    expect(first.metadata.status).toBe('complete');
    expect(first.metadata.analyzedFiles).toBe(5);
    expect(first.metadata.mappedFiles).toBe(5);
    expect(first.metadata.unmappedFiles).toEqual([]);
    expect(first.metadata.unresolvedImports).toEqual([]);
    expect(first.metadata.diagnostics).toEqual([]);
    expect(first.snapshot.meta?.title).toBe('Resolution Demo');
    expect(first.snapshot.meta?.subtitle).toBe('Extracted from test sources');

    expect(first.snapshot.components.map((component) => component.id)).toEqual([
      'api',
      'application',
      'domain',
      'infrastructure',
    ]);
    const apiComponent = first.snapshot.components.find((component) => component.id === 'api');
    expect(apiComponent?.provenance).toBe('extracted');
    expect(apiComponent?.sources).toEqual([
      { path: 'src/api/controller.ts', line: 1, end_line: 9 },
    ]);
    expect(apiComponent?.fields).toEqual({ description: 'HTTP boundary' });

    expect(first.snapshot.connections.map((connection) => connection.id)).toEqual([
      'api-to-application',
      'api-to-domain',
      'application-to-domain',
      'infrastructure-to-domain',
    ]);
    expect(getConnection(first, 'api-to-application')).toMatchObject({
      from: 'api',
      to: 'application',
      label: 'static import (value)',
      dependencyKind: 'value',
      provenance: 'extracted',
      sources: [{ path: 'src/api/controller.ts', line: 1, end_line: 1 }],
    });
    expect(getConnection(first, 'api-to-domain')).toMatchObject({
      label: 'static import (type-only)',
      dependencyKind: 'type-only',
      sources: [{ path: 'src/api/controller.ts', line: 2, end_line: 2 }],
    });
    expect(getConnection(first, 'application-to-domain')).toMatchObject({
      label: 'static import (value + type)',
      dependencyKind: 'mixed',
      sources: [
        { path: 'src/application/order-service.ts', line: 2, end_line: 2 },
        { path: 'src/application/order-service.ts', line: 3, end_line: 3 },
      ],
    });
    expect(getConnection(first, 'infrastructure-to-domain')).toMatchObject({
      dependencyKind: 'type-only',
      sources: [{ path: 'src/infrastructure/repository.ts', line: 1, end_line: 1 }],
    });

    expect(first.snapshot.boundaries).toEqual([
      { kind: 'region', label: 'Core', wraps: ['application', 'domain'] },
    ]);
    expect(first.snapshot.perspectives).toEqual([
      { id: 'overall', label: 'Overall', elements: ['api', 'domain'] },
    ]);

    const verification = verifyArchitectureSources(first.snapshot, { repoRoot });
    expect(verification.checks.length).toBeGreaterThan(0);
    expect(verification.checks.every((check) => check.status === 'verified')).toBe(true);
    const connectionChecks = verification.byConnection?.['api-to-application'] ?? [];
    expect(connectionChecks).toHaveLength(1);
    expect(connectionChecks[0]?.line).toBe(1);
    expect(connectionChecks[0]?.excerpt?.lines[0]).toContain('OrderService');
  });

  it('classifies type-only, value, and mixed import/export dependencies', () => {
    const repoRoot = createProject({
      'src/a/source.ts': [
        "import { valueB } from '../b/target.js';",
        "import type { TypeB } from '../b/target.js';",
        "import { type TypeC, valueC } from '../c/target.js';",
        "import { type TypeD } from '../d/target.js';",
        "export type { TypeD } from '../d/target.js';",
        "export { type TypeD as TypeD2 } from '../d/target.js';",
        "export { valueC } from '../c/target.js';",
      ].join('\n') + '\n',
      'src/b/target.ts': 'export interface TypeB { id: string }\nexport const valueB = 1;\n',
      'src/c/target.ts': 'export interface TypeC { id: string }\nexport const valueC = 1;\n',
      'src/d/target.ts': 'export interface TypeD { id: string }\n',
    });
    const config: ArchitectureExtractionConfig = {
      title: 'Type classification',
      components: [
        { id: 'a', type: 'backend', label: 'A', paths: ['src/a/**'] },
        { id: 'b', type: 'backend', label: 'B', paths: ['src/b/**'] },
        { id: 'c', type: 'backend', label: 'C', paths: ['src/c/**'] },
        { id: 'd', type: 'backend', label: 'D', paths: ['src/d/**'] },
      ],
    };

    const result = extractTypeScriptArchitecture({ repoRoot, config });
    expect(result.metadata.status).toBe('complete');
    expect(result.snapshot.connections.map((connection) => connection.id)).toEqual([
      'a-to-b',
      'a-to-c',
      'a-to-d',
    ]);
    expect(getConnection(result, 'a-to-b')).toMatchObject({
      dependencyKind: 'mixed',
      label: 'static import (value + type)',
      sources: [
        { path: 'src/a/source.ts', line: 1, end_line: 1 },
        { path: 'src/a/source.ts', line: 2, end_line: 2 },
      ],
    });
    expect(getConnection(result, 'a-to-c')).toMatchObject({
      dependencyKind: 'value',
      label: 'static import (value)',
      sources: [
        { path: 'src/a/source.ts', line: 3, end_line: 3 },
        { path: 'src/a/source.ts', line: 7, end_line: 7 },
      ],
    });
    expect(getConnection(result, 'a-to-d')).toMatchObject({
      dependencyKind: 'type-only',
      label: 'static import (type-only)',
      sources: [
        { path: 'src/a/source.ts', line: 4, end_line: 4 },
        { path: 'src/a/source.ts', line: 5, end_line: 5 },
        { path: 'src/a/source.ts', line: 6, end_line: 6 },
      ],
    });

    const verification = verifyArchitectureSources(result.snapshot, { repoRoot });
    expect(verification.checks.every((check) => check.status === 'verified')).toBe(true);
  });

  it('reports unresolved relative imports, dynamic import()/require(), and skips node: and literal dynamic imports', () => {
    const repoRoot = createProject({
      'src/a/main.ts': [
        "import { bValue } from '../b/module.js';",
        "import { missing } from './missing.js';",
        "import { join } from 'node:path';",
        '',
        'export function load(name: string): string {',
        '  const dynamicImport = import(name);',
        '  const dynamicRequire = require(name);',
        '  const literalImport = import(\'../b/module.js\');',
        "  return String(bValue + missing + dynamicImport + dynamicRequire + literalImport + join('a', 'b'));",
        '}',
      ].join('\n') + '\n',
      'src/b/module.ts': 'export const bValue = 1;\n',
    });
    const config = parseExtractionConfig({
      components: [
        { id: 'a', type: 'frontend', label: 'A', paths: ['src/a/**'] },
        { id: 'b', type: 'backend', label: 'B', paths: ['src/b/**'] },
      ],
      ignoreExternalPackages: true,
    });

    const result = extractTypeScriptArchitecture({ repoRoot, config });
    expect(result.metadata.status).toBe('incomplete');
    expect(result.metadata.analyzedFiles).toBe(2);
    expect(result.metadata.mappedFiles).toBe(2);
    expect(result.metadata.unresolvedImports).toHaveLength(3);
    expect(result.metadata.unresolvedImports.map((entry) => ({
      specifier: entry.specifier,
      line: entry.line,
      endLine: entry.endLine,
      kind: entry.kind,
      reason: entry.reason,
    }))).toEqual([
      {
        specifier: './missing.js',
        line: 2,
        endLine: 2,
        kind: 'value',
        reason: 'module could not be resolved by TypeScript module resolution',
      },
      {
        specifier: 'name',
        line: 6,
        endLine: 6,
        kind: 'value',
        reason: 'dynamic import() specifier cannot be statically resolved',
      },
      {
        specifier: 'name',
        line: 7,
        endLine: 7,
        kind: 'value',
        reason: 'dynamic require() specifier cannot be statically resolved',
      },
    ]);
    expect(result.metadata.unresolvedImports.some((entry) => entry.specifier.startsWith('node:'))).toBe(false);
    expect(getConnection(result, 'a-to-b')).toMatchObject({
      dependencyKind: 'value',
      sources: [
        { path: 'src/a/main.ts', line: 1, end_line: 1 },
        { path: 'src/a/main.ts', line: 8, end_line: 8 },
      ],
    });
  });

  it('records unmapped source files and unmapped resolved targets for incomplete extraction', () => {
    const repoRoot = createProject({
      'src/a/main.ts': "import { util } from '../shared/util.js';\nexport const result = util;\n",
      'src/shared/util.ts': 'export const util = 1;\n',
      'src/orphan/extra.ts': 'export const extra = 2;\n',
    });
    const config: ArchitectureExtractionConfig = {
      components: [{ id: 'a', type: 'backend', label: 'A', paths: ['src/a/**'] }],
    };

    const result = extractTypeScriptArchitecture({ repoRoot, config });
    expect(result.metadata.status).toBe('incomplete');
    expect(result.metadata.analyzedFiles).toBe(3);
    expect(result.metadata.mappedFiles).toBe(1);
    expect(result.metadata.unmappedFiles).toEqual([
      'src/orphan/extra.ts',
      'src/shared/util.ts',
    ]);
    expect(result.metadata.unresolvedImports).toEqual([
      {
        sourceFile: 'src/a/main.ts',
        line: 1,
        endLine: 1,
        specifier: '../shared/util.js',
        kind: 'value',
        reason: 'resolved module "src/shared/util.ts" is not mapped to any configured component',
      },
    ]);
    expect(result.snapshot.components.map((component) => component.id)).toEqual(['a']);
    expect(result.snapshot.connections).toEqual([]);
  });

  it('warns and uses the first component when a source file matches multiple mappings', () => {
    const repoRoot = createProject({
      'src/a.ts': 'export const value = 1;\n',
    });
    const config: ArchitectureExtractionConfig = {
      components: [
        { id: 'one', type: 'backend', label: 'One', paths: ['src/**'] },
        { id: 'two', type: 'backend', label: 'Two', paths: ['src/**'] },
      ],
    };

    const result = extractTypeScriptArchitecture({ repoRoot, config });
    expect(result.metadata.status).toBe('incomplete');
    expect(result.metadata.mappedFiles).toBe(1);
    expect(result.metadata.diagnostics.some((diagnostic) =>
      diagnostic.includes('matches multiple components (one, two)')
      && diagnostic.includes('using "one"'))).toBe(true);
    expect(result.snapshot.components.map((component) => component.id)).toEqual(['one']);
  });

  it('omits unimplemented planned components so evaluation reports unmet-planned', () => {
    const repoRoot = createProject({
      'src/api/controller.ts': 'export const controller = 1;\n',
    });
    const config: ArchitectureExtractionConfig = {
      components: [
        { id: 'api', type: 'frontend', label: 'API', paths: ['src/api/**'] },
        { id: 'planned', type: 'backend', label: 'Planned', paths: ['src/planned/**'] },
      ],
    };

    const result = extractTypeScriptArchitecture({ repoRoot, config });
    expect(result.metadata.status).toBe('complete');
    expect(result.snapshot.components.map((component) => component.id)).toEqual(['api']);
    expect(result.snapshot.components.some((component) => component.id === 'planned')).toBe(false);

    const current: ArchitectureSnapshot = {
      schema_version: 1,
      diagram_type: 'architecture',
      components: [{ id: 'api', type: 'frontend', label: 'API' }],
      connections: [],
    };
    const proposed: ArchitectureSnapshot = {
      schema_version: 1,
      diagram_type: 'architecture',
      components: [
        { id: 'api', type: 'frontend', label: 'API' },
        { id: 'planned', type: 'backend', label: 'Planned' },
      ],
      connections: [],
    };

    const report = evaluateArchitectureChange({
      title: 'Planned conformance',
      current,
      proposed,
      observed: result.snapshot,
    });
    const unmetPlanned = report.findings.filter((finding) => finding.kind === 'unmet-planned');
    expect(unmetPlanned.some((finding) =>
      finding.targetKind === 'component' && finding.targetId === 'planned')).toBe(true);
  });

  it('fails cleanly when no TypeScript source files match the extraction scope', () => {
    const repoRoot = createProject({
      'README.md': '# Empty project\n',
    });
    const config: ArchitectureExtractionConfig = {
      include: ['src/**/*.ts'],
      components: [{ id: 'a', type: 'backend', label: 'A', paths: ['src/**'] }],
    };

    const result = extractTypeScriptArchitecture({ repoRoot, config });
    expect(result.metadata.status).toBe('failed');
    expect(result.metadata.analyzedFiles).toBe(0);
    expect(result.metadata.mappedFiles).toBe(0);
    expect(result.metadata.diagnostics).toContain('No TypeScript source files matched extraction scope.');
    expect(result.snapshot.components).toEqual([]);
    expect(result.snapshot.connections).toEqual([]);
  });

  it('extracts from a pinned Git revision and verifies evidence against that revision', () => {
    const repoRoot = createProject({
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          strict: true,
        },
        include: ['src/**/*.ts'],
      }),
      'src/api/controller.ts': [
        "import { Service } from '../application/service.js';",
        'export class Controller {',
        '  run(): Service {',
        '    return new Service();',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/application/service.ts': 'export class Service {}\n',
      'src/domain/order.ts': 'export interface Order { readonly id: string; }\n',
    });

    git(repoRoot, ['init']);
    git(repoRoot, ['config', 'user.email', 'test@example.com']);
    git(repoRoot, ['config', 'user.name', 'VCA Test']);
    git(repoRoot, ['config', 'core.autocrlf', 'false']);
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'revision one']);
    const revisionOne = git(repoRoot, ['rev-parse', 'HEAD']).trim();

    writeProjectFiles(repoRoot, {
      'src/application/service.ts': [
        "import type { Order } from '../domain/order.js';",
        'export class Service {',
        '  readonly order?: Order;',
        '}',
      ].join('\n') + '\n',
    });
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'revision two']);

    expect(resolveGitRevision(repoRoot, 'HEAD~1')).toBe(revisionOne);
    expect(() => resolveGitRevision(repoRoot, 'no-such-revision')).toThrow(/Unable to resolve Git revision/);

    const config: ArchitectureExtractionConfig = {
      title: 'Pinned revision',
      tsconfig: 'tsconfig.json',
      components: [
        { id: 'api', type: 'frontend', label: 'API', paths: ['src/api/**'] },
        { id: 'application', type: 'backend', label: 'Application', paths: ['src/application/**'] },
        { id: 'domain', type: 'backend', label: 'Domain', paths: ['src/domain/**'] },
      ],
    };

    const atRevisionOne = extractTypeScriptArchitecture({ repoRoot, config, revision: 'HEAD~1' });
    expect(atRevisionOne.metadata.revision).toBe(revisionOne);
    expect(atRevisionOne.metadata.status).toBe('complete');
    expect(atRevisionOne.snapshot.connections.map((connection) => connection.id)).toEqual([
      'api-to-application',
    ]);
    expect(atRevisionOne.snapshot.components.map((component) => component.id)).toEqual([
      'api',
      'application',
      'domain',
    ]);

    const atWorkingTree = extractTypeScriptArchitecture({ repoRoot, config });
    expect(atWorkingTree.metadata.revision).toBeUndefined();
    expect(atWorkingTree.snapshot.connections.map((connection) => connection.id)).toEqual([
      'api-to-application',
      'application-to-domain',
    ]);
    expect(getConnection(atWorkingTree, 'application-to-domain')).toMatchObject({
      dependencyKind: 'type-only',
      sources: [{ path: 'src/application/service.ts', line: 1, end_line: 1 }],
    });

    const verifiedRevision = atRevisionOne.metadata.revision;
    if (verifiedRevision === undefined) throw new Error('Expected a resolved revision');
    const verification = verifyArchitectureSources(atRevisionOne.snapshot, {
      repoRoot,
      revision: verifiedRevision,
    });
    expect(verification.checkedAtRevision).toBe(revisionOne);
    expect(verification.checks.length).toBeGreaterThan(0);
    expect(verification.checks.every((check) => check.status === 'verified')).toBe(true);
  });
});
