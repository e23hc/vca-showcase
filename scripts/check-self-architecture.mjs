#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const cliBin = join(repoRoot, 'packages', 'cli', 'dist', 'bin.js');

const tempDir = mkdtempSync(join(tmpdir(), 'vca-self-arch-'));
const observedPath = join(tempDir, 'vca-observed.json');

try {
  const extract = spawnSync(
    process.execPath,
    [
      cliBin,
      'extract',
      '--repo-root', '.',
      '--config', 'architecture/vca.config.json',
      '--fail-on', 'incomplete',
      '--out', observedPath,
    ],
    { cwd: repoRoot, stdio: 'inherit' },
  );
  if (extract.error) throw extract.error;
  if ((extract.status ?? 1) !== 0) {
    process.exitCode = extract.status ?? 1;
  } else {
    const check = spawnSync(
      process.execPath,
      [
        cliBin,
        'check',
        '--current', 'architecture/vca-baseline.json',
        '--proposed', 'architecture/vca-baseline.json',
        '--observed', observedPath,
        '--policy', 'architecture/vca-policy.json',
        '--repo-root', '.',
        '--format', 'text',
      ],
      { cwd: repoRoot, stdio: 'inherit' },
    );
    if (check.error) throw check.error;
    process.exitCode = check.status ?? 1;
  }
} finally {
  try {
    rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup.
  }
}
