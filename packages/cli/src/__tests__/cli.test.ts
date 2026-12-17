import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import type { ArchitectureSnapshot, PlanTaskInput, PolicyRule } from '@vca/engine';
import { evaluateArchitectureChange } from '@vca/engine';

import { runCli } from '../run.js';

interface CliResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function run(args: readonly string[]): CliResult {
  let stdout = '';
  let stderr = '';
  const code = runCli(args, {
    stdout: (text) => { stdout += text; },
    stderr: (text) => { stderr += text; },
  });
  return { code, stdout, stderr };
}

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup on Windows where a transient lock can keep a temp file open.
    }
  }
});

function writeJson(dir: string, fileName: string, value: unknown): string {
  const filePath = join(dir, fileName);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return filePath;
}

const web = { id: 'web', type: 'frontend', label: 'Web App' };
const api = { id: 'api', type: 'backend', label: 'API Server' };
const db = { id: 'db', type: 'database', label: 'Postgres' };
const baseComponents = [web, api, db];
const baseConnections = [
  { id: 'web-to-api', from: 'web', to: 'api', label: 'HTTP' },
  { id: 'api-to-db', from: 'api', to: 'db', label: 'SQL' },
];
const plannedCache = { id: 'cache', type: 'database', label: 'Cache', tag: 'planned' };
const builtCache = { id: 'cache', type: 'database', label: 'Cache' };
const shadowWorker = { id: 'shadow-worker', type: 'backend', label: 'Shadow Worker' };

function snapshot(
  components: ArchitectureSnapshot['components'],
  connections: ArchitectureSnapshot['connections'],
  title = 'CLI Scenario Architecture',
): ArchitectureSnapshot {
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title },
    components,
    connections,
  };
}

const currentSnapshot = snapshot(baseComponents, baseConnections);
const cleanProposed = snapshot(
  [...baseComponents, plannedCache],
  [...baseConnections, { id: 'api-to-cache', from: 'api', to: 'cache', label: 'reads' }],
);
const cleanObserved = snapshot(
  [...baseComponents, builtCache],
  [...baseConnections, { id: 'api-to-cache', from: 'api', to: 'cache', label: 'reads' }],
);

interface ScenarioInput {
  readonly current?: unknown;
  readonly proposed?: unknown;
  readonly observed?: unknown;
  readonly policy?: unknown;
  readonly changedFiles?: unknown;
  readonly planTasks?: unknown;
  readonly scenario?: unknown;
}

function writeScenario(dir: string, input: ScenarioInput): void {
  writeJson(dir, 'current.json', input.current ?? currentSnapshot);
  writeJson(dir, 'proposed.json', input.proposed ?? cleanProposed);
  writeJson(dir, 'observed.json', input.observed ?? cleanObserved);
  if (input.policy !== undefined) writeJson(dir, 'policy.json', input.policy);
  if (input.changedFiles !== undefined) writeJson(dir, 'changed-files.json', input.changedFiles);
  if (input.planTasks !== undefined) writeJson(dir, 'plan-tasks.json', input.planTasks);
  if (input.scenario !== undefined) writeJson(dir, 'scenario.json', input.scenario);
}

const forbiddenPolicy: readonly PolicyRule[] = [
  {
    id: 'api-no-shadow',
    kind: 'forbid-connection',
    description: 'API must not call the shadow worker.',
    from: { id: 'api' },
    to: { id: 'shadow-worker' },
  },
];

const driftedObserved = snapshot(
  [...baseComponents, shadowWorker],
  [...baseConnections, { id: 'api-to-shadow', from: 'api', to: 'shadow-worker', label: 'dispatches' }],
);
const warningObserved = snapshot([...baseComponents, shadowWorker], baseConnections);

describe('vca CLI', () => {
  it('exits 0 and prints an advisory pass report for a clean scenario', () => {
    const dir = makeTempDir('vca-cli-clean-');
    writeScenario(dir, {});

    const result = run(['check', '--scenario', dir]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('Advisory status: pass');
    expect(result.stdout).toContain('Advisory evaluation only');
    expect(result.stdout).toContain('Findings (0):');

    expect(run([]).code).toBe(0);
    expect(run(['--help']).stdout).toContain('Usage:');
    expect(run(['-h']).code).toBe(0);
  });

  it('exits 1 on drift (unmet-planned, unplanned, forbidden-dependency), honors --fail-on none and warning', () => {
    const driftedDir = makeTempDir('vca-cli-drifted-');
    writeScenario(driftedDir, {
      observed: driftedObserved,
      policy: { rules: forbiddenPolicy },
    });

    const drifted = run(['check', '--scenario', driftedDir]);
    expect(drifted.code).toBe(1);
    expect(drifted.stdout).toContain('Advisory status: fail');
    expect(drifted.stdout).toContain('unmet-planned');
    expect(drifted.stdout).toContain('unplanned');
    expect(drifted.stdout).toContain('forbidden-dependency');
    expect(drifted.stdout).toContain('Errors: 5');

    const none = run(['check', '--scenario', driftedDir, '--fail-on', 'none']);
    expect(none.code).toBe(0);
    expect(none.stdout).toContain('Advisory status: fail');

    const warningDir = makeTempDir('vca-cli-warning-');
    writeScenario(warningDir, {
      proposed: currentSnapshot,
      observed: warningObserved,
      scenario: { title: 'Warning Scenario', unplannedSeverity: 'warning' },
    });
    const warning = run(['check', '--scenario', warningDir]);
    expect(warning.code).toBe(0);
    expect(warning.stdout).toContain('Visual Change Assurance — Warning Scenario');
    expect(warning.stdout).toContain('Errors: 0');
    expect(warning.stdout).toContain('Warnings: 1');
    expect(warning.stdout).toContain('Advisory status: needs-review');

    expect(run(['check', '--scenario', warningDir, '--fail-on', 'warning']).code).toBe(1);
    expect(run(['check', '--scenario', warningDir, '--fail-on', 'error']).code).toBe(0);
  });

  it('supports --format json matching engine canonicalDigest, and --format markdown with --out', () => {
    const dir = makeTempDir('vca-cli-formats-');
    const policyRules: readonly PolicyRule[] = [
      {
        id: 'no-direct-cache',
        kind: 'forbid-connection',
        description: 'API must not depend directly on cache.',
        from: { id: 'api' },
        to: { id: 'cache' },
      },
    ];
    const changedFiles = ['README.md'];
    const planTasks: readonly PlanTaskInput[] = [
      { title: 'Add cache tier', componentIds: ['cache'] },
    ];
    writeScenario(dir, {
      policy: { rules: policyRules },
      changedFiles: { files: changedFiles },
      planTasks,
    });

    const title = 'Custom CLI Title';
    const jsonResult = run(['check', '--scenario', dir, '--title', title, '--format', 'json']);
    expect(jsonResult.code).toBe(1);
    expect(jsonResult.stderr).toBe('');
    const parsed = JSON.parse(jsonResult.stdout) as Record<string, unknown>;

    const expected = evaluateArchitectureChange({
      title,
      current: currentSnapshot,
      proposed: cleanProposed,
      observed: cleanObserved,
      policy: policyRules,
      changedFiles,
      planTasks,
    });
    expect(parsed['canonicalDigest']).toBe(expected.canonicalDigest);
    expect(parsed).toEqual(JSON.parse(JSON.stringify(expected)));

    const markdownDir = makeTempDir('vca-cli-markdown-');
    const outPath = join(markdownDir, 'report.md');
    const markdown = run([
      'check',
      '--scenario',
      dir,
      '--title',
      title,
      '--format',
      'markdown',
      '--out',
      outPath,
    ]);
    expect(markdown.code).toBe(1);
    expect(markdown.stdout).toContain(`# ${title}`);
    expect(markdown.stdout).toContain('## Summary');
    expect(markdown.stdout).toContain('## Findings');
    expect(readFileSync(outPath, 'utf8')).toBe(markdown.stdout);
  });

  it('verifies real source citations with --repo-root and --revision', () => {
    const repoRoot = makeTempDir('vca-cli-repo-');
    mkdirSync(join(repoRoot, 'src'), { recursive: true });
    const sourcePath = join(repoRoot, 'src', 'api.ts');
    const fourLines = ['// line 1', '// line 2', '// line 3', '// line 4'].join('\n') + '\n';
    writeFileSync(sourcePath, fourLines, 'utf8');

    const git = (args: string[]): string => {
      const proc = spawnSync('git', args, {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (proc.status !== 0) {
        throw new Error(`git ${args.join(' ')} failed: ${String(proc.stderr)}`);
      }
      return String(proc.stdout);
    };
    git(['init']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'VCA CLI Test']);
    git(['config', 'core.autocrlf', 'false']);
    git(['add', '-A']);
    git(['commit', '-m', 'initial source']);
    const revision = git(['rev-parse', 'HEAD']).trim();

    const citedApi = {
      id: 'api',
      type: 'backend',
      label: 'API Server',
      sources: [{ path: 'src/api.ts', line: 1, end_line: 4 }],
    };
    const validSnapshot = snapshot([citedApi], []);

    const validScenarioDir = makeTempDir('vca-cli-sources-valid-');
    writeScenario(validScenarioDir, {
      current: validSnapshot,
      proposed: validSnapshot,
      observed: validSnapshot,
    });

    const valid = run([
      'check',
      '--scenario',
      validScenarioDir,
      '--repo-root',
      repoRoot,
      '--format',
      'json',
    ]);
    expect(valid.code).toBe(0);
    const validReport = JSON.parse(valid.stdout) as {
      sourceVerification?: { checks: { status: string }[] };
    };
    expect(validReport.sourceVerification?.checks.length).toBe(1);
    expect(validReport.sourceVerification?.checks[0]?.status).toBe('verified');

    const outOfRange = {
      ...citedApi,
      sources: [{ path: 'src/api.ts', line: 999 }],
    };
    const outOfRangeSnapshot = snapshot([outOfRange], []);
    const badScenarioDir = makeTempDir('vca-cli-sources-bad-');
    writeScenario(badScenarioDir, {
      current: outOfRangeSnapshot,
      proposed: outOfRangeSnapshot,
      observed: outOfRangeSnapshot,
    });

    const bad = run(['check', '--scenario', badScenarioDir, '--repo-root', repoRoot]);
    expect(bad.code).toBe(1);
    expect(bad.stdout).toContain('invalid-source-evidence');
    expect(bad.stdout).toContain('line-out-of-range');

    // Truncate the working tree so line 4 only exists at the pinned revision.
    writeFileSync(sourcePath, '// line 1\n// line 2\n', 'utf8');

    const workingTree = run(['check', '--scenario', validScenarioDir, '--repo-root', repoRoot]);
    expect(workingTree.code).toBe(1);
    expect(workingTree.stdout).toContain('line-out-of-range');

    const pinned = run([
      'check',
      '--scenario',
      validScenarioDir,
      '--repo-root',
      repoRoot,
      '--revision',
      revision,
      '--format',
      'json',
    ]);
    expect(pinned.code).toBe(0);
    const pinnedReport = JSON.parse(pinned.stdout) as {
      sourceVerification?: { checkedAtRevision?: string; checks: { status: string }[] };
    };
    expect(pinnedReport.sourceVerification?.checkedAtRevision).toBe(revision);
    expect(pinnedReport.sourceVerification?.checks[0]?.status).toBe('verified');
  });

  it('verify-sources exits 0 for valid citations and 1 for missing file, out-of-range line, or invalid path', () => {
    const repoRoot = makeTempDir('vca-cli-verify-repo-');
    mkdirSync(join(repoRoot, 'src'), { recursive: true });
    writeFileSync(
      join(repoRoot, 'src', 'app.ts'),
      ['// l1', '// l2', '// l3', '// l4', '// l5'].join('\n') + '\n',
      'utf8',
    );

    const workDir = makeTempDir('vca-cli-verify-arch-');
    const arch = (components: ArchitectureSnapshot['components']): ArchitectureSnapshot =>
      snapshot(components, []);

    const validFile = writeJson(workDir, 'valid.json', arch([
      {
        id: 'api',
        type: 'backend',
        label: 'API',
        sources: [{ path: 'src/app.ts', line: 2, end_line: 4 }],
      },
    ]));

    const validText = run([
      'verify-sources',
      '--architecture',
      validFile,
      '--repo-root',
      repoRoot,
    ]);
    expect(validText.code).toBe(0);
    expect(validText.stderr).toBe('');
    expect(validText.stdout).toContain('[verified]');
    expect(validText.stdout).toContain('1 verified, 0 failed');

    const outPath = join(workDir, 'verification.json');
    const validJson = run([
      'verify-sources',
      '--architecture',
      validFile,
      '--repo-root',
      repoRoot,
      '--format',
      'json',
      '--out',
      outPath,
    ]);
    expect(validJson.code).toBe(0);
    const parsed = JSON.parse(validJson.stdout) as { checks: { status: string }[] };
    expect(parsed.checks.every((check) => check.status === 'verified')).toBe(true);
    expect(readFileSync(outPath, 'utf8')).toBe(validJson.stdout);

    const invalidFile = writeJson(workDir, 'invalid.json', arch([
      {
        id: 'missing',
        type: 'backend',
        label: 'Missing',
        sources: [{ path: 'src/missing.ts', line: 1 }],
      },
      {
        id: 'out-of-range',
        type: 'backend',
        label: 'Out of range',
        sources: [{ path: 'src/app.ts', line: 99 }],
      },
      {
        id: 'bad-path',
        type: 'backend',
        label: 'Bad path',
        sources: [{ path: '../outside.ts', line: 1 }],
      },
    ]));

    const invalid = run([
      'verify-sources',
      '--architecture',
      invalidFile,
      '--repo-root',
      repoRoot,
      '--format',
      'json',
    ]);
    expect(invalid.code).toBe(1);
    const invalidParsed = JSON.parse(invalid.stdout) as { checks: { status: string }[] };
    expect(invalidParsed.checks.map((check) => check.status)).toEqual([
      'invalid-path',
      'missing-file',
      'line-out-of-range',
    ]);

    const invalidText = run([
      'verify-sources',
      '--architecture',
      invalidFile,
      '--repo-root',
      repoRoot,
    ]);
    expect(invalidText.code).toBe(1);
    expect(invalidText.stdout).toContain('missing-file');
    expect(invalidText.stdout).toContain('line-out-of-range');
    expect(invalidText.stdout).toContain('invalid-path');
  });

  it('exits 2 on malformed JSON, missing files, unknown flags, and invalid options', () => {
    const dir = makeTempDir('vca-cli-errors-');
    writeFileSync(join(dir, 'current.json'), '{ not valid json', 'utf8');
    writeJson(dir, 'proposed.json', cleanProposed);
    writeJson(dir, 'observed.json', cleanObserved);

    const malformed = run(['check', '--scenario', dir]);
    expect(malformed.code).toBe(2);
    expect(malformed.stdout).toBe('');
    expect(malformed.stderr).toMatch(/Malformed JSON/i);

    const missingDir = makeTempDir('vca-cli-missing-');
    writeJson(missingDir, 'current.json', currentSnapshot);
    writeJson(missingDir, 'observed.json', cleanObserved);
    const missing = run(['check', '--scenario', missingDir]);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain('proposed.json');

    const cleanDir = makeTempDir('vca-cli-flags-');
    writeScenario(cleanDir, {});

    const unknownFlag = run(['check', '--scenario', cleanDir, '--bogus']);
    expect(unknownFlag.code).toBe(2);
    expect(unknownFlag.stderr).toMatch(/bogus/i);

    const unknownCommand = run(['frobnicate']);
    expect(unknownCommand.code).toBe(2);
    expect(unknownCommand.stderr).toContain('Unknown command');

    const badFormat = run(['check', '--scenario', cleanDir, '--format', 'xml']);
    expect(badFormat.code).toBe(2);
    expect(badFormat.stderr).toContain('--format');

    const badFailOn = run(['check', '--scenario', cleanDir, '--fail-on', 'sometimes']);
    expect(badFailOn.code).toBe(2);
    expect(badFailOn.stderr).toContain('--fail-on');

    const revisionWithoutRoot = run(['check', '--scenario', cleanDir, '--revision', 'abc123']);
    expect(revisionWithoutRoot.code).toBe(2);
    expect(revisionWithoutRoot.stderr).toContain('--repo-root');

    const missingScenario = run(['check', '--scenario', join(dir, 'does-not-exist')]);
    expect(missingScenario.code).toBe(2);
    expect(missingScenario.stderr).toContain('does not exist');

    const badPolicyFile = writeJson(cleanDir, 'policy.json', { rules: 'nope' });
    const badPolicy = run(['check', '--scenario', cleanDir, '--policy', badPolicyFile]);
    expect(badPolicy.code).toBe(2);
    expect(badPolicy.stderr).toContain('policy');

    writeFileSync(join(dir, 'broken-architecture.json'), '{"components": [', 'utf8');
    const malformedArchitecture = run([
      'verify-sources',
      '--architecture',
      join(dir, 'broken-architecture.json'),
      '--repo-root',
      dir,
    ]);
    expect(malformedArchitecture.code).toBe(2);
    expect(malformedArchitecture.stderr).toMatch(/Malformed JSON/i);

    const missingRepoRoot = run([
      'verify-sources',
      '--architecture',
      join(dir, 'proposed.json'),
    ]);
    expect(missingRepoRoot.code).toBe(2);
    expect(missingRepoRoot.stderr).toContain('--repo-root');

    const missingArchitecture = run(['verify-sources', '--repo-root', dir]);
    expect(missingArchitecture.code).toBe(2);
    expect(missingArchitecture.stderr).toContain('--architecture');

    const badVerifyFormat = run([
      'verify-sources',
      '--architecture',
      join(dir, 'proposed.json'),
      '--repo-root',
      dir,
      '--format',
      'markdown',
    ]);
    expect(badVerifyFormat.code).toBe(2);
    expect(badVerifyFormat.stderr).toContain('--format');
  });

  const distBin = fileURLToPath(new URL('../../dist/bin.js', import.meta.url));

  if (existsSync(distBin)) {
    it('runs the built dist/bin.js as a subprocess', () => {
      const dir = makeTempDir('vca-cli-bin-');
      writeScenario(dir, {});

      const help = spawnSync(process.execPath, [distBin, '--help'], { encoding: 'utf8' });
      expect(help.status).toBe(0);
      expect(help.stdout).toContain('Usage:');

      const clean = spawnSync(process.execPath, [distBin, 'check', '--scenario', dir], {
        encoding: 'utf8',
      });
      expect(clean.status).toBe(0);
      expect(clean.stdout).toContain('Advisory status: pass');

      const badFlag = spawnSync(process.execPath, [distBin, 'check', '--scenario', dir, '--bogus'], {
        encoding: 'utf8',
      });
      expect(badFlag.status).toBe(2);
      expect(badFlag.stderr).toMatch(/bogus/i);
    });
  }

  it('extracts TypeScript architecture via vca extract and feeds it directly into vca check', () => {
    const dir = makeTempDir('vca-cli-extract-');
    const repo = join(dir, 'project');
    mkdirSync(join(repo, 'src', 'api'), { recursive: true });
    mkdirSync(join(repo, 'src', 'db'), { recursive: true });
    writeFileSync(
      join(repo, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
        },
        include: ['src/**/*.ts'],
      }),
      'utf8',
    );
    writeFileSync(join(repo, 'src', 'db', 'repo.ts'), 'export const save = () => true;\n', 'utf8');
    writeFileSync(
      join(repo, 'src', 'api', 'handler.ts'),
      "import { save } from '../db/repo.js';\nexport const handle = () => save();\n",
      'utf8',
    );

    const configPath = writeJson(dir, 'architecture.config.json', {
      title: 'Mini Extracted',
      components: [
        { id: 'api', type: 'frontend', label: 'API', paths: ['src/api/**'] },
        { id: 'db', type: 'database', label: 'DB', paths: ['src/db/**'] },
      ],
    });
    const currentPath = writeJson(dir, 'current.json', snapshot([api, db], []));
    const proposedPath = writeJson(dir, 'proposed.json', snapshot([api, db], []));
    const policyPath = writeJson(dir, 'policy.json', [
      {
        id: 'no-api-db',
        kind: 'forbid-connection',
        description: 'API must not import DB directly',
        from: { id: 'api' },
        to: { id: 'db' },
      },
    ]);
    const observedPath = join(dir, 'observed.json');

    const extracted = run([
      'extract',
      '--repo-root',
      repo,
      '--config',
      configPath,
      '--out',
      observedPath,
    ]);
    expect(extracted.code).toBe(0);
    const observedJson = JSON.parse(readFileSync(observedPath, 'utf8')) as ArchitectureSnapshot;
    expect(observedJson.connections.map((c) => c.id)).toEqual(['api-to-db']);

    const checked = run([
      'check',
      '--current',
      currentPath,
      '--proposed',
      proposedPath,
      '--observed',
      observedPath,
      '--policy',
      policyPath,
      '--repo-root',
      repo,
      '--format',
      'json',
    ]);
    expect(checked.code).toBe(1);
    const report = JSON.parse(checked.stdout) as {
      advisoryStatus: string;
      findings: Array<{ kind: string; evidence?: Array<{ status: string }> }>;
    };
    expect(report.advisoryStatus).toBe('fail');
    const forbidden = report.findings.find((f) => f.kind === 'forbidden-dependency');
    expect(forbidden).toBeDefined();
    expect(forbidden?.evidence?.[0]?.status).toBe('verified');
  });

  it('supports pinned --revision extract + check parity, --fail-on incomplete, and rejects bad configs with exit 2', () => {
    const dir = makeTempDir('vca-cli-extract-git-');
    const repo = join(dir, 'repo');
    mkdirSync(join(repo, 'src', 'api'), { recursive: true });
    writeFileSync(
      join(repo, 'src', 'api', 'entry.ts'),
      "import { missing } from './nope.js';\nexport const x = missing;\n",
      'utf8',
    );
    const git = (args: string[]) =>
      spawnSync('git', args, { cwd: repo, encoding: 'utf8' }).stdout.trim();
    git(['init']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'VCA Test']);
    git(['add', '-A']);
    git(['commit', '-m', 'rev1']);
    const rev1 = git(['rev-parse', 'HEAD']);

    writeFileSync(join(repo, 'src', 'api', 'entry.ts'), 'export const x = 1;\n', 'utf8');
    git(['add', '-A']);
    git(['commit', '-m', 'rev2']);
    const rev2 = git(['rev-parse', 'HEAD']);

    const configPath = writeJson(dir, 'architecture.config.json', {
      components: [{ id: 'api', type: 'backend', label: 'API', paths: ['src/api/**'] }],
    });
    const observedPath = join(dir, 'observed.json');

    const incompleteFail = run([
      'extract',
      '--repo-root',
      repo,
      '--config',
      configPath,
      '--revision',
      rev1,
      '--fail-on',
      'incomplete',
      '--format',
      'text',
      '--out',
      join(dir, 'summary.txt'),
    ]);
    expect(incompleteFail.code).toBe(1);
    expect(incompleteFail.stdout).toContain('Status: incomplete');

    const rev1Json = run([
      'extract',
      '--repo-root',
      repo,
      '--config',
      configPath,
      '--revision',
      rev1,
      '--out',
      observedPath,
    ]);
    expect(rev1Json.code).toBe(0);

    const currentPath = writeJson(dir, 'current.json', snapshot([api], []));
    const proposedPath = writeJson(dir, 'proposed.json', snapshot([api], []));

    const revMismatch = run([
      'check',
      '--current',
      currentPath,
      '--proposed',
      proposedPath,
      '--observed',
      observedPath,
      '--repo-root',
      repo,
      '--revision',
      rev2,
      '--format',
      'json',
    ]);
    expect(revMismatch.code).toBe(1);
    const mismatchReport = JSON.parse(revMismatch.stdout) as {
      findings: Array<{ ruleId: string }>;
    };
    expect(mismatchReport.findings.some((f) => f.ruleId === 'source-evidence/revision-mismatch')).toBe(
      true,
    );

    const badConfigPath = writeJson(dir, 'bad.config.json', { components: [] });
    const badExtract = run([
      'extract',
      '--repo-root',
      repo,
      '--config',
      badConfigPath,
    ]);
    expect(badExtract.code).toBe(2);
    expect(badExtract.stderr).toContain('components');
  });
});
