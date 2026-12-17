#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const cliBin = join(repoRoot, 'packages', 'cli', 'dist', 'bin.js');

function runVca(args) {
  const result = spawnSync(process.execPath, [cliBin, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (result.error) {
    throw result.error;
  }
  return {
    code: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid JSON output for ${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const tempDir = mkdtempSync(join(tmpdir(), 'vca-ci-verify-'));

try {
  // 1. TypeScript Order Service — Clean extraction + conformance check (expect exit 0, pass)
  const cleanObserved = join(tempDir, 'ts-order-clean.observed.json');
  const extractClean = runVca([
    'extract',
    '--repo-root', 'examples/ts-order-service/clean',
    '--config', 'examples/ts-order-service/architecture/architecture.config.json',
    '--fail-on', 'incomplete',
    '--out', cleanObserved,
  ]);
  assert(
    extractClean.code === 0,
    `Expected ts-order-service/clean extraction exit 0, got ${extractClean.code}:\n${extractClean.stderr}`,
  );

  const checkTsClean = runVca([
    'check',
    '--current', 'examples/ts-order-service/architecture/current.json',
    '--proposed', 'examples/ts-order-service/architecture/proposed.json',
    '--observed', cleanObserved,
    '--policy', 'examples/ts-order-service/architecture/policy.json',
    '--repo-root', 'examples/ts-order-service/clean',
    '--format', 'json',
  ]);
  assert(
    checkTsClean.code === 0,
    `Expected ts-order-service/clean check exit 0, got ${checkTsClean.code}:\n${checkTsClean.stdout}\n${checkTsClean.stderr}`,
  );
  const tsCleanReport = parseJson(checkTsClean.stdout, 'ts-order-service/clean');
  assert(tsCleanReport.advisoryStatus === 'pass', `Expected advisoryStatus=pass, got ${tsCleanReport.advisoryStatus}`);
  console.log(`[PASS] ts-order-service/clean: exit 0, advisoryStatus=pass, digest=${tsCleanReport.canonicalDigest.slice(0, 12)}`);

  // 2. TypeScript Order Service — Drifted extraction + conformance check (expect exit 1, fail with forbidden-dependency)
  const driftedObserved = join(tempDir, 'ts-order-drifted.observed.json');
  const extractDrifted = runVca([
    'extract',
    '--repo-root', 'examples/ts-order-service/drifted',
    '--config', 'examples/ts-order-service/architecture/architecture.config.json',
    '--fail-on', 'incomplete',
    '--out', driftedObserved,
  ]);
  assert(
    extractDrifted.code === 0,
    `Expected ts-order-service/drifted extraction exit 0, got ${extractDrifted.code}:\n${extractDrifted.stderr}`,
  );

  const checkTsDrifted = runVca([
    'check',
    '--current', 'examples/ts-order-service/architecture/current.json',
    '--proposed', 'examples/ts-order-service/architecture/proposed.json',
    '--observed', driftedObserved,
    '--policy', 'examples/ts-order-service/architecture/policy.json',
    '--repo-root', 'examples/ts-order-service/drifted',
    '--format', 'json',
  ]);
  assert(
    checkTsDrifted.code === 1,
    `Expected ts-order-service/drifted check exit 1, got ${checkTsDrifted.code}`,
  );
  const tsDriftedReport = parseJson(checkTsDrifted.stdout, 'ts-order-service/drifted');
  assert(tsDriftedReport.advisoryStatus === 'fail', `Expected advisoryStatus=fail, got ${tsDriftedReport.advisoryStatus}`);
  const forbiddenTs = tsDriftedReport.findings.find(
    (f) => f.kind === 'forbidden-dependency' && f.ruleId === 'no-api-to-infrastructure',
  );
  assert(Boolean(forbiddenTs), 'Expected forbidden-dependency finding for no-api-to-infrastructure');
  assert(
    forbiddenTs.evidence?.[0]?.status === 'verified',
    'Expected verified source citation evidence on no-api-to-infrastructure finding',
  );
  console.log(`[PASS] ts-order-service/drifted: exit 1 as expected, detected no-api-to-infrastructure with verified source evidence`);

  // 3. Self-Assurance Clean Scenario (expect exit 0, pass)
  const checkSelfClean = runVca([
    'check',
    '--scenario', 'examples/self-assurance',
    '--observed', 'examples/self-assurance/observed-clean.json',
    '--changed-files', 'examples/self-assurance/changed-files-clean.json',
    '--repo-root', '.',
    '--format', 'json',
  ]);
  assert(
    checkSelfClean.code === 0,
    `Expected self-assurance clean exit 0, got ${checkSelfClean.code}:\n${checkSelfClean.stdout}\n${checkSelfClean.stderr}`,
  );
  const selfCleanReport = parseJson(checkSelfClean.stdout, 'self-assurance/clean');
  assert(selfCleanReport.advisoryStatus === 'pass', `Expected advisoryStatus=pass, got ${selfCleanReport.advisoryStatus}`);
  console.log(`[PASS] self-assurance/clean: exit 0, advisoryStatus=pass, digest=${selfCleanReport.canonicalDigest.slice(0, 12)}`);

  // 4. Self-Assurance Drifted Scenario (expect exit 1, fail with expected findings)
  const checkSelfDrifted = runVca([
    'check',
    '--scenario', 'examples/self-assurance',
    '--observed', 'examples/self-assurance/observed-drifted.json',
    '--repo-root', '.',
    '--format', 'json',
  ]);
  assert(
    checkSelfDrifted.code === 1,
    `Expected self-assurance drifted exit 1, got ${checkSelfDrifted.code}`,
  );
  const selfDriftedReport = parseJson(checkSelfDrifted.stdout, 'self-assurance/drifted');
  assert(selfDriftedReport.advisoryStatus === 'fail', `Expected advisoryStatus=fail, got ${selfDriftedReport.advisoryStatus}`);
  const kinds = new Set(selfDriftedReport.findings.map((f) => f.kind));
  for (const expectedKind of ['forbidden-dependency', 'unmet-planned', 'unplanned', 'invalid-source-evidence']) {
    assert(kinds.has(expectedKind), `Expected finding kind "${expectedKind}" in self-assurance/drifted`);
  }
  console.log(`[PASS] self-assurance/drifted: exit 1 as expected, detected ${selfDriftedReport.findings.length} expected findings`);

  // 5. Live VCA Workspace Self-Architecture Extraction + Boundary Conformance (expect exit 0, pass)
  const vcaObserved = join(tempDir, 'vca-self.observed.json');
  const extractVca = runVca([
    'extract',
    '--repo-root', '.',
    '--config', 'architecture/vca.config.json',
    '--fail-on', 'incomplete',
    '--out', vcaObserved,
  ]);
  assert(
    extractVca.code === 0,
    `Expected live VCA self-extraction exit 0, got ${extractVca.code}:\n${extractVca.stderr}`,
  );
  const checkVca = runVca([
    'check',
    '--current', 'architecture/vca-baseline.json',
    '--proposed', 'architecture/vca-baseline.json',
    '--observed', vcaObserved,
    '--policy', 'architecture/vca-policy.json',
    '--repo-root', '.',
    '--format', 'json',
  ]);
  assert(
    checkVca.code === 0,
    `Expected live VCA self-architecture check exit 0, got ${checkVca.code}:\n${checkVca.stdout}\n${checkVca.stderr}`,
  );
  const vcaReport = parseJson(checkVca.stdout, 'vca-self-architecture');
  assert(vcaReport.advisoryStatus === 'pass', `Expected advisoryStatus=pass, got ${vcaReport.advisoryStatus}`);
  console.log(`[PASS] vca-self-architecture: exit 0, advisoryStatus=pass, digest=${vcaReport.canonicalDigest.slice(0, 12)}`);
} finally {
  try {
    rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup.
  }
}
