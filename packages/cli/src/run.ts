// Thin deterministic CLI over @vca/engine.
// Only Node built-ins and @vca/engine are used; no external runtime dependencies.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

import type {
  ArchitectureSnapshot,
  EvaluationReport,
  PlanTaskInput,
  PolicyRule,
  SourceCitationCheck,
  SourceVerificationResult,
} from '@vca/engine';
import {
  evaluateArchitectureChange,
  formatReportMarkdown,
  formatReportText,
} from '@vca/engine';
import { verifyArchitectureSources } from '@vca/engine/node';
import {
  ExtractionConfigError,
  extractTypeScriptArchitecture,
  parseExtractionConfig,
  type ExtractionResult,
} from '@vca/extractor-ts';

export interface CliIo {
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

export type CliExitCode = 0 | 1 | 2;

class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliError';
  }
}

const USAGE = `Visual Change Assurance CLI (vca)

Usage:
  vca --help | -h
  vca extract --repo-root <dir> --config <file> [options]
  vca check [options]
  vca verify-sources --architecture <file> --repo-root <dir> [options]

Commands:
  extract          Extract an observed architecture snapshot from a TypeScript project.
  check            Evaluate current, proposed, and observed architecture snapshots.
  verify-sources   Verify repository source citations in an architecture snapshot.

Run "vca extract --help", "vca check --help", or "vca verify-sources --help" for options.
`;

const EXTRACT_USAGE = `Usage:
  vca extract --repo-root <dir> --config <file> [options]

Options:
  --repo-root <dir>         Repository root of the TypeScript project to analyze.
  --config <file>           Component mapping config JSON (architecture.config.json).
  --tsconfig <file>         Optional path to tsconfig.json (relative to repo root or absolute).
  --revision <sha>          Optional Git revision to analyze deterministically via git cat-file.
  --format json|text        Output format (default: json).
  --fail-on failed|incomplete|none
                            Exit 1 threshold (default: failed).
  --out <file>              Write the extracted output (snapshot JSON or text summary) to <file>.
  -h, --help                Show this help.
`;

const CHECK_USAGE = `Usage:
  vca check [options]

Options:
  --scenario <dir>          Load current.json, proposed.json, observed.json and optional
                            policy.json, changed-files.json, plan-tasks.json, scenario.json from <dir>.
  --current <file>          Current architecture snapshot JSON (overrides scenario dir).
  --proposed <file>         Proposed architecture snapshot JSON (overrides scenario dir).
  --observed <file>         Observed architecture snapshot JSON (overrides scenario dir).
  --policy <file>           Policy rules JSON: PolicyRule[] or { "rules": PolicyRule[] }.
  --changed-files <file>    Changed files JSON: string[] or { "files": string[] }.
  --plan-tasks <file>       Plan tasks JSON: PlanTaskInput[] or { "tasks": PlanTaskInput[] }.
  --title <string>          Report title (overrides scenario.json title).
  --repo-root <dir>         Verify observed source citations against a repository root.
  --revision <sha>          Git revision for source verification (requires --repo-root).
  --format text|json|markdown
                            Output format (default: text).
  --fail-on error|warning|none
                            Exit 1 threshold (default: error).
  --out <file>              Also write the formatted output to <file>.
  -h, --help                Show this help.
`;

const VERIFY_SOURCES_USAGE = `Usage:
  vca verify-sources --architecture <file> --repo-root <dir> [options]

Options:
  --architecture <file>     Architecture snapshot JSON containing component source citations.
  --repo-root <dir>         Repository root used to resolve citations.
  --revision <sha>          Git revision to read citations at (default: working tree).
  --format text|json        Output format (default: text).
  --out <file>              Also write the formatted output to <file>.
  -h, --help                Show this help.
`;

type CheckFormat = 'text' | 'json' | 'markdown';
type VerifyFormat = 'text' | 'json';
type ExtractFormat = 'json' | 'text';
type FailOn = 'error' | 'warning' | 'none';
type ExtractFailOn = 'failed' | 'incomplete' | 'none';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readJsonFile(filePath: string, description: string): unknown {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new CliError(`Cannot read ${description} "${filePath}": ${errorMessage(error)}`);
  }
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new CliError(`Malformed JSON in ${description} "${filePath}": ${errorMessage(error)}`);
  }
}

function requireObject(value: unknown, description: string): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new CliError(`Invalid ${description}: expected a JSON object.`);
  }
  return value;
}

function parseSnapshot(value: unknown, description: string): ArchitectureSnapshot {
  requireObject(value, description);
  return value as ArchitectureSnapshot;
}

function parsePolicy(value: unknown, description: string): readonly PolicyRule[] {
  const raw = isPlainObject(value) ? value['rules'] : value;
  if (!Array.isArray(raw)) {
    throw new CliError(
      `Invalid ${description}: expected an array of policy rules or an object with a "rules" array.`,
    );
  }
  return raw as readonly PolicyRule[];
}

function parseChangedFiles(value: unknown, description: string): readonly string[] {
  const raw = isPlainObject(value) ? value['files'] : value;
  if (!Array.isArray(raw) || !raw.every((entry) => typeof entry === 'string')) {
    throw new CliError(
      `Invalid ${description}: expected an array of file paths or an object with a "files" array of strings.`,
    );
  }
  return raw as readonly string[];
}

function parsePlanTasks(value: unknown, description: string): readonly PlanTaskInput[] {
  const raw = isPlainObject(value) ? value['tasks'] : value;
  if (!Array.isArray(raw)) {
    throw new CliError(
      `Invalid ${description}: expected an array of plan tasks or an object with a "tasks" array.`,
    );
  }
  for (const [index, task] of raw.entries()) {
    if (!isPlainObject(task) || typeof task['title'] !== 'string') {
      throw new CliError(`Invalid ${description}: task ${index} must be an object with a string "title".`);
    }
    const componentIds = task['componentIds'];
    if (!Array.isArray(componentIds) || !componentIds.every((id) => typeof id === 'string')) {
      throw new CliError(
        `Invalid ${description}: task ${index} must have a "componentIds" array of strings.`,
      );
    }
  }
  return raw as readonly PlanTaskInput[];
}

interface ScenarioConfig {
  readonly title?: string;
  readonly unplannedSeverity?: 'error' | 'warning';
}

function parseScenarioConfig(value: unknown, description: string): ScenarioConfig {
  const record = requireObject(value, description);
  const rawTitle = record['title'];
  if (rawTitle !== undefined && typeof rawTitle !== 'string') {
    throw new CliError(`Invalid ${description}: "title" must be a string.`);
  }
  const rawSeverity = record['unplannedSeverity'];
  if (rawSeverity !== undefined && rawSeverity !== 'error' && rawSeverity !== 'warning') {
    throw new CliError(`Invalid ${description}: "unplannedSeverity" must be "error" or "warning".`);
  }
  return {
    ...(typeof rawTitle === 'string' ? { title: rawTitle } : {}),
    ...(rawSeverity === 'error' || rawSeverity === 'warning'
      ? { unplannedSeverity: rawSeverity }
      : {}),
  };
}

function parseCheckFormat(raw: string | undefined): CheckFormat {
  if (raw === undefined) return 'text';
  if (raw === 'text' || raw === 'json' || raw === 'markdown') return raw;
  throw new CliError(`Invalid --format "${raw}": expected text, json, or markdown.`);
}

function parseVerifyFormat(raw: string | undefined): VerifyFormat {
  if (raw === undefined) return 'text';
  if (raw === 'text' || raw === 'json') return raw;
  throw new CliError(`Invalid --format "${raw}": expected text or json.`);
}

function parseExtractFormat(raw: string | undefined): ExtractFormat {
  if (raw === undefined) return 'json';
  if (raw === 'json' || raw === 'text') return raw;
  throw new CliError(`Invalid --format "${raw}": expected json or text.`);
}

function parseExtractFailOn(raw: string | undefined): ExtractFailOn {
  if (raw === undefined) return 'failed';
  if (raw === 'failed' || raw === 'incomplete' || raw === 'none') return raw;
  throw new CliError(`Invalid --fail-on "${raw}": expected failed, incomplete, or none.`);
}

function parseFailOn(raw: string | undefined): FailOn {
  if (raw === undefined) return 'error';
  if (raw === 'error' || raw === 'warning' || raw === 'none') return raw;
  throw new CliError(`Invalid --fail-on "${raw}": expected error, warning, or none.`);
}

function writeFormatted(
  text: string,
  outPath: string | undefined,
  stdout: (text: string) => void,
): void {
  if (outPath !== undefined) {
    try {
      writeFileSync(outPath, text, 'utf8');
    } catch (error) {
      throw new CliError(`Cannot write output file "${outPath}": ${errorMessage(error)}`);
    }
  }
  stdout(text);
}

function formatReport(report: EvaluationReport, format: CheckFormat): string {
  if (format === 'json') return `${JSON.stringify(report, null, 2)}\n`;
  if (format === 'markdown') return formatReportMarkdown(report);
  return formatReportText(report);
}

function citationRange(check: SourceCitationCheck): string {
  if (check.line === undefined) return '';
  if (check.endLine !== undefined && check.endLine !== check.line) {
    return `:${check.line}-${check.endLine}`;
  }
  return `:${check.line}`;
}

function formatVerificationText(result: SourceVerificationResult): string {
  const checks = result.checks;
  const verified = checks.filter((check) => check.status === 'verified').length;
  const failed = checks.length - verified;
  const lines: string[] = [];
  lines.push(`Source verification — ${checks.length} checks (${verified} verified, ${failed} failed)`);
  if (result.checkedAtRevision !== undefined) {
    lines.push(`Revision: ${result.checkedAtRevision}`);
  }
  if (checks.length === 0) {
    lines.push('  No source citations found.');
  }
  for (const check of checks) {
    const target = check.connectionId !== undefined
      ? `connection:${check.connectionId}`
      : (check.componentId ?? '(unknown)');
    const reason = check.reason !== undefined ? ` — ${check.reason}` : '';
    lines.push(`  [${check.status}] ${target}: ${check.path}${citationRange(check)}${reason}`);
    const excerpt = check.excerpt;
    if (excerpt !== undefined) {
      lines.push(`    excerpt (line ${excerpt.startLine}):`);
      excerpt.lines.forEach((sourceLine, index) => {
        lines.push(`      ${excerpt.startLine + index} | ${sourceLine}`);
      });
    }
  }
  return `${lines.join('\n')}\n`;
}

function formatVerification(result: SourceVerificationResult, format: VerifyFormat): string {
  if (format === 'json') return `${JSON.stringify(result, null, 2)}\n`;
  return formatVerificationText(result);
}

function parseCheckArgs(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: {
        scenario: { type: 'string' },
        current: { type: 'string' },
        proposed: { type: 'string' },
        observed: { type: 'string' },
        policy: { type: 'string' },
        'changed-files': { type: 'string' },
        'plan-tasks': { type: 'string' },
        title: { type: 'string' },
        'repo-root': { type: 'string' },
        revision: { type: 'string' },
        format: { type: 'string' },
        'fail-on': { type: 'string' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: false,
      strict: true,
    }).values;
  } catch (error) {
    throw new CliError(errorMessage(error));
  }
}

function parseExtractArgs(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: {
        'repo-root': { type: 'string' },
        config: { type: 'string' },
        tsconfig: { type: 'string' },
        revision: { type: 'string' },
        format: { type: 'string' },
        'fail-on': { type: 'string' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: false,
      strict: true,
    }).values;
  } catch (error) {
    throw new CliError(errorMessage(error));
  }
}

function formatExtractionText(result: ExtractionResult): string {
  const { snapshot, metadata } = result;
  const lines: string[] = [];
  lines.push(`TypeScript Architecture Extraction — ${snapshot.meta?.title ?? 'Extracted Snapshot'}`);
  lines.push(`Tool: ${metadata.tool} (${metadata.method})`);
  lines.push(`Status: ${metadata.status}`);
  if (metadata.revision !== undefined) {
    lines.push(`Revision: ${metadata.revision}`);
  }
  lines.push(`Files: ${metadata.analyzedFiles} analyzed, ${metadata.mappedFiles} mapped, ${metadata.unmappedFiles.length} unmapped`);
  lines.push(`Observed: ${snapshot.components.length} components, ${snapshot.connections.length} connections`);
  if (metadata.unresolvedImports.length > 0) {
    lines.push(`Unresolved imports (${metadata.unresolvedImports.length}):`);
    for (const item of metadata.unresolvedImports) {
      lines.push(`  - ${item.sourceFile}:${item.line} (${item.specifier}) — ${item.reason}`);
    }
  }
  if (metadata.diagnostics.length > 0) {
    lines.push(`Diagnostics (${metadata.diagnostics.length}):`);
    for (const diag of metadata.diagnostics) {
      lines.push(`  - ${diag}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function runExtract(argv: readonly string[], stdout: (text: string) => void): CliExitCode {
  const values = parseExtractArgs(argv);

  if (values.help === true) {
    stdout(EXTRACT_USAGE);
    return 0;
  }

  const repoRoot = values['repo-root'];
  if (repoRoot === undefined || repoRoot.length === 0) {
    throw new CliError('Missing required option --repo-root <dir>.');
  }
  if (!existsSync(repoRoot)) {
    throw new CliError(`Repository root "${repoRoot}" does not exist.`);
  }
  const configPath = values.config;
  if (configPath === undefined || configPath.length === 0) {
    throw new CliError('Missing required option --config <file>.');
  }

  const format = parseExtractFormat(values.format);
  const failOn = parseExtractFailOn(values['fail-on']);

  let config;
  try {
    config = parseExtractionConfig(readJsonFile(configPath, 'extraction config'), configPath);
  } catch (error) {
    if (error instanceof ExtractionConfigError) {
      throw new CliError(error.message);
    }
    throw error;
  }

  let result: ExtractionResult;
  try {
    result = extractTypeScriptArchitecture({
      repoRoot,
      config,
      ...(values.tsconfig !== undefined ? { tsconfigPath: values.tsconfig } : {}),
      ...(values.revision !== undefined ? { revision: values.revision } : {}),
    });
  } catch (error) {
    throw new CliError(`Extraction failed: ${errorMessage(error)}`);
  }

  const outputText = format === 'json'
    ? `${JSON.stringify(result.snapshot, null, 2)}\n`
    : formatExtractionText(result);
  writeFormatted(outputText, values.out, stdout);

  if (failOn === 'none') return 0;
  if (failOn === 'incomplete') {
    return result.metadata.status === 'failed' || result.metadata.status === 'incomplete' ? 1 : 0;
  }
  return result.metadata.status === 'failed' ? 1 : 0;
}

function parseVerifySourcesArgs(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: {
        architecture: { type: 'string' },
        'repo-root': { type: 'string' },
        revision: { type: 'string' },
        format: { type: 'string' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: false,
      strict: true,
    }).values;
  } catch (error) {
    throw new CliError(errorMessage(error));
  }
}

function resolveScenarioFile(
  flagValue: string | undefined,
  scenarioDir: string | undefined,
  fileName: string,
): string | undefined {
  if (flagValue !== undefined) return flagValue;
  if (scenarioDir !== undefined) return join(scenarioDir, fileName);
  return undefined;
}

function resolveRequiredFile(
  flagValue: string | undefined,
  scenarioDir: string | undefined,
  fileName: string,
  flagName: string,
): string {
  const resolved = resolveScenarioFile(flagValue, scenarioDir, fileName);
  if (resolved === undefined) {
    throw new CliError(
      `Missing required input "${fileName}": pass --${flagName} <file> or --scenario <dir>.`,
    );
  }
  return resolved;
}

function resolveOptionalFile(
  flagValue: string | undefined,
  scenarioDir: string | undefined,
  fileName: string,
): string | undefined {
  if (flagValue !== undefined) return flagValue;
  if (scenarioDir === undefined) return undefined;
  const candidate = join(scenarioDir, fileName);
  return existsSync(candidate) ? candidate : undefined;
}

function runCheck(argv: readonly string[], stdout: (text: string) => void): CliExitCode {
  const values = parseCheckArgs(argv);

  if (values.help === true) {
    stdout(CHECK_USAGE);
    return 0;
  }

  const scenarioDir = values.scenario;
  if (scenarioDir !== undefined && !existsSync(scenarioDir)) {
    throw new CliError(`Scenario directory "${scenarioDir}" does not exist.`);
  }
  if (values.revision !== undefined && values['repo-root'] === undefined) {
    throw new CliError('--revision requires --repo-root <dir>.');
  }

  const format = parseCheckFormat(values.format);
  const failOn = parseFailOn(values['fail-on']);

  const currentPath = resolveRequiredFile(values.current, scenarioDir, 'current.json', 'current');
  const proposedPath = resolveRequiredFile(values.proposed, scenarioDir, 'proposed.json', 'proposed');
  const observedPath = resolveRequiredFile(values.observed, scenarioDir, 'observed.json', 'observed');

  const current = parseSnapshot(readJsonFile(currentPath, 'current snapshot'), currentPath);
  const proposed = parseSnapshot(readJsonFile(proposedPath, 'proposed snapshot'), proposedPath);
  const observed = parseSnapshot(readJsonFile(observedPath, 'observed snapshot'), observedPath);

  const scenarioConfigPath = resolveOptionalFile(undefined, scenarioDir, 'scenario.json');
  const scenarioConfig = scenarioConfigPath !== undefined
    ? parseScenarioConfig(readJsonFile(scenarioConfigPath, 'scenario config'), scenarioConfigPath)
    : {};

  const policyPath = resolveOptionalFile(values.policy, scenarioDir, 'policy.json');
  const policy = policyPath !== undefined
    ? parsePolicy(readJsonFile(policyPath, 'policy'), policyPath)
    : undefined;

  const changedFilesPath = resolveOptionalFile(
    values['changed-files'],
    scenarioDir,
    'changed-files.json',
  );
  const changedFiles = changedFilesPath !== undefined
    ? parseChangedFiles(readJsonFile(changedFilesPath, 'changed files'), changedFilesPath)
    : undefined;

  const planTasksPath = resolveOptionalFile(values['plan-tasks'], scenarioDir, 'plan-tasks.json');
  const planTasks = planTasksPath !== undefined
    ? parsePlanTasks(readJsonFile(planTasksPath, 'plan tasks'), planTasksPath)
    : undefined;

  const title = values.title ?? scenarioConfig.title;

  let sourceVerification: SourceVerificationResult | undefined;
  if (values['repo-root'] !== undefined) {
    sourceVerification = verifyArchitectureSources(observed, {
      repoRoot: values['repo-root'],
      ...(values.revision !== undefined ? { revision: values.revision } : {}),
    });
  }

  const report = evaluateArchitectureChange({
    current,
    proposed,
    observed,
    ...(title !== undefined ? { title } : {}),
    ...(policy !== undefined ? { policy } : {}),
    ...(changedFiles !== undefined ? { changedFiles } : {}),
    ...(planTasks !== undefined ? { planTasks } : {}),
    ...(scenarioConfig.unplannedSeverity !== undefined
      ? { unplannedSeverity: scenarioConfig.unplannedSeverity }
      : {}),
    ...(sourceVerification !== undefined ? { sourceVerification } : {}),
  });

  writeFormatted(formatReport(report, format), values.out, stdout);

  if (failOn === 'none') return 0;
  if (failOn === 'warning') {
    return report.summary.errors > 0 || report.summary.warnings > 0 ? 1 : 0;
  }
  return report.summary.errors > 0 ? 1 : 0;
}

function runVerifySources(argv: readonly string[], stdout: (text: string) => void): CliExitCode {
  const values = parseVerifySourcesArgs(argv);

  if (values.help === true) {
    stdout(VERIFY_SOURCES_USAGE);
    return 0;
  }

  const architecturePath = values.architecture;
  if (architecturePath === undefined) {
    throw new CliError('Missing required option --architecture <file>.');
  }
  const repoRoot = values['repo-root'];
  if (repoRoot === undefined) {
    throw new CliError('Missing required option --repo-root <dir>.');
  }
  if (repoRoot.length === 0) {
    throw new CliError('--repo-root must not be empty.');
  }

  const format = parseVerifyFormat(values.format);
  const snapshot = parseSnapshot(readJsonFile(architecturePath, 'architecture snapshot'), architecturePath);
  const result = verifyArchitectureSources(snapshot, {
    repoRoot,
    ...(values.revision !== undefined ? { revision: values.revision } : {}),
  });

  writeFormatted(formatVerification(result, format), values.out, stdout);

  return result.checks.every((check) => check.status === 'verified') ? 0 : 1;
}

export function runCli(argv: readonly string[], io: CliIo = {}): CliExitCode {
  const stdout = io.stdout ?? ((text: string) => { process.stdout.write(text); });
  const stderr = io.stderr ?? ((text: string) => { process.stderr.write(text); });
  try {
    const command = argv[0];
    if (command === undefined || command === '--help' || command === '-h') {
      stdout(USAGE);
      return 0;
    }
    const rest = argv.slice(1);
    if (command === 'extract') return runExtract(rest, stdout);
    if (command === 'check') return runCheck(rest, stdout);
    if (command === 'verify-sources') return runVerifySources(rest, stdout);
    throw new CliError(`Unknown command "${command}".\n\n${USAGE}`);
  } catch (error) {
    if (error instanceof CliError) {
      stderr(`Error: ${error.message}\n`);
      return 2;
    }
    stderr(`Error: unexpected failure: ${errorMessage(error)}\n`);
    return 2;
  }
}
