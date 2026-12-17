// Configuration model, validation, and deterministic POSIX glob matching for @vca/extractor-ts.

import { relative, resolve } from 'node:path';
import type { ElementFields, ElementType, SnapshotPerspective } from '@vca/engine';

export interface ComponentMappingConfig {
  readonly id: string;
  readonly type: ElementType | string;
  readonly label: string;
  readonly sublabel?: string;
  readonly tag?: string;
  readonly icon?: string;
  readonly pos?: readonly [number, number];
  readonly size?: readonly [number, number];
  readonly paths: readonly string[];
  readonly fields?: ElementFields;
}

export interface BoundaryConfig {
  readonly kind?: string;
  readonly label: string;
  readonly wraps: readonly string[];
}

export interface ArchitectureExtractionConfig {
  readonly title?: string;
  readonly subtitle?: string;
  readonly tsconfig?: string;
  readonly include?: readonly string[];
  readonly ignorePatterns?: readonly string[];
  readonly ignoreImportPatterns?: readonly string[];
  readonly ignoreExternalPackages?: boolean;
  readonly components: readonly ComponentMappingConfig[];
  readonly boundaries?: readonly BoundaryConfig[];
  readonly perspectives?: readonly SnapshotPerspective[];
}

export class ExtractionConfigError extends Error {
  readonly path: string;

  constructor(message: string, path = '$') {
    super(message);
    this.name = 'ExtractionConfigError';
    this.path = path;
  }
}

type UnknownRecord = Record<string, unknown>;

function fail(sourceName: string | undefined, path: string, expectation: string): never {
  const origin = sourceName !== undefined && sourceName.trim().length > 0 ? ` (${sourceName})` : '';
  throw new ExtractionConfigError(
    `Invalid architecture extraction config${origin} at ${path}: ${expectation}.`,
    path,
  );
}

function expectRecord(value: unknown, path: string, sourceName: string | undefined): UnknownRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(sourceName, path, 'expected an object');
  }
  return value as UnknownRecord;
}

function expectString(
  value: unknown,
  path: string,
  sourceName: string | undefined,
  allowEmpty: boolean,
): string {
  if (typeof value !== 'string') fail(sourceName, path, 'expected a string');
  if (!allowEmpty && value.trim().length === 0) fail(sourceName, path, 'expected a non-empty string');
  return value;
}

function readRequiredString(
  record: UnknownRecord,
  key: string,
  basePath: string,
  sourceName: string | undefined,
  allowEmpty = false,
): string {
  return expectString(record[key], `${basePath}.${key}`, sourceName, allowEmpty);
}

function readOptionalString(
  record: UnknownRecord,
  key: string,
  basePath: string,
  sourceName: string | undefined,
  allowEmpty: boolean,
): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  return expectString(value, `${basePath}.${key}`, sourceName, allowEmpty);
}

function readOptionalBoolean(
  record: UnknownRecord,
  key: string,
  basePath: string,
  sourceName: string | undefined,
): boolean | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') fail(sourceName, `${basePath}.${key}`, 'expected a boolean');
  return value;
}

function readStringArray(
  value: unknown,
  path: string,
  sourceName: string | undefined,
  requireNonEmptyArray: boolean,
): readonly string[] {
  if (!Array.isArray(value)) fail(sourceName, path, 'expected an array of strings');
  if (requireNonEmptyArray && value.length === 0) fail(sourceName, path, 'expected a non-empty array');
  return value.map((entry, index) => expectString(entry, `${path}[${index}]`, sourceName, false));
}

function expectPoint(value: unknown, path: string, sourceName: string | undefined): readonly [number, number] {
  if (!Array.isArray(value) || value.length !== 2) {
    fail(sourceName, path, 'expected a two-number tuple');
  }
  const first = value[0];
  const second = value[1];
  if (
    typeof first !== 'number'
    || !Number.isFinite(first)
    || typeof second !== 'number'
    || !Number.isFinite(second)
  ) {
    fail(sourceName, path, 'expected a two-number tuple');
  }
  return [first, second];
}

const ELEMENT_FIELD_KEYS = ['description', 'context', 'constraint', 'concern', 'todo', 'note'] as const;

function expectFields(value: unknown, path: string, sourceName: string | undefined): ElementFields {
  const record = expectRecord(value, path, sourceName);
  let description: string | undefined;
  let context: string | undefined;
  let constraint: string | undefined;
  let concern: string | undefined;
  let todo: string | undefined;
  let note: string | undefined;

  for (const key of ELEMENT_FIELD_KEYS) {
    const raw = record[key];
    if (raw === undefined) continue;
    const parsed = expectString(raw, `${path}.${key}`, sourceName, true);
    switch (key) {
      case 'description':
        description = parsed;
        break;
      case 'context':
        context = parsed;
        break;
      case 'constraint':
        constraint = parsed;
        break;
      case 'concern':
        concern = parsed;
        break;
      case 'todo':
        todo = parsed;
        break;
      case 'note':
        note = parsed;
        break;
    }
  }

  return {
    ...(description !== undefined ? { description } : {}),
    ...(context !== undefined ? { context } : {}),
    ...(constraint !== undefined ? { constraint } : {}),
    ...(concern !== undefined ? { concern } : {}),
    ...(todo !== undefined ? { todo } : {}),
    ...(note !== undefined ? { note } : {}),
  };
}

function parseComponent(
  value: unknown,
  index: number,
  sourceName: string | undefined,
): ComponentMappingConfig {
  const path = `components[${index}]`;
  const record = expectRecord(value, path, sourceName);
  const id = readRequiredString(record, 'id', path, sourceName);
  const type = readRequiredString(record, 'type', path, sourceName);
  const label = readRequiredString(record, 'label', path, sourceName);
  const sublabel = readOptionalString(record, 'sublabel', path, sourceName, true);
  const tag = readOptionalString(record, 'tag', path, sourceName, true);
  const icon = readOptionalString(record, 'icon', path, sourceName, false);
  const pos = record['pos'] === undefined ? undefined : expectPoint(record['pos'], `${path}.pos`, sourceName);
  const size = record['size'] === undefined ? undefined : expectPoint(record['size'], `${path}.size`, sourceName);
  const rawPaths = record['paths'];
  if (!Array.isArray(rawPaths)) fail(sourceName, `${path}.paths`, 'expected an array of strings');
  if (rawPaths.length === 0) fail(sourceName, `${path}.paths`, 'expected a non-empty array');
  const paths = rawPaths.map((entry, pathIndex) =>
    expectString(entry, `${path}.paths[${pathIndex}]`, sourceName, false));
  const fields = record['fields'] === undefined
    ? undefined
    : expectFields(record['fields'], `${path}.fields`, sourceName);

  return {
    id,
    type,
    label,
    ...(sublabel !== undefined ? { sublabel } : {}),
    ...(tag !== undefined ? { tag } : {}),
    ...(icon !== undefined ? { icon } : {}),
    ...(pos !== undefined ? { pos } : {}),
    ...(size !== undefined ? { size } : {}),
    paths,
    ...(fields !== undefined ? { fields } : {}),
  };
}

function parseBoundary(value: unknown, index: number, sourceName: string | undefined): BoundaryConfig {
  const path = `boundaries[${index}]`;
  const record = expectRecord(value, path, sourceName);
  const kind = readOptionalString(record, 'kind', path, sourceName, true);
  const label = readRequiredString(record, 'label', path, sourceName);
  const rawWraps = record['wraps'];
  if (!Array.isArray(rawWraps)) fail(sourceName, `${path}.wraps`, 'expected an array of strings');
  const wraps = rawWraps.map((entry, wrapIndex) =>
    expectString(entry, `${path}.wraps[${wrapIndex}]`, sourceName, false));

  return {
    ...(kind !== undefined ? { kind } : {}),
    label,
    wraps,
  };
}

function parsePerspective(
  value: unknown,
  index: number,
  sourceName: string | undefined,
): SnapshotPerspective {
  const path = `perspectives[${index}]`;
  const record = expectRecord(value, path, sourceName);
  const id = readRequiredString(record, 'id', path, sourceName);
  const label = readRequiredString(record, 'label', path, sourceName);
  const rawElements = record['elements'];
  if (!Array.isArray(rawElements)) fail(sourceName, `${path}.elements`, 'expected an array of strings');
  const elements = rawElements.map((entry, elementIndex) =>
    expectString(entry, `${path}.elements[${elementIndex}]`, sourceName, false));

  return { id, label, elements };
}

/**
 * Validate an unknown JSON/config value into a strongly typed extraction config.
 * Invalid input throws ExtractionConfigError with the exact offending path.
 */
export function parseExtractionConfig(
  value: unknown,
  sourceName?: string,
): ArchitectureExtractionConfig {
  const record = expectRecord(value, '$', sourceName);

  const title = readOptionalString(record, 'title', '$', sourceName, true);
  const subtitle = readOptionalString(record, 'subtitle', '$', sourceName, true);
  const tsconfig = readOptionalString(record, 'tsconfig', '$', sourceName, false);
  const include = record['include'] === undefined
    ? undefined
    : readStringArray(record['include'], '$.include', sourceName, false);
  const ignorePatterns = record['ignorePatterns'] === undefined
    ? undefined
    : readStringArray(record['ignorePatterns'], '$.ignorePatterns', sourceName, false);
  const ignoreImportPatterns = record['ignoreImportPatterns'] === undefined
    ? undefined
    : readStringArray(record['ignoreImportPatterns'], '$.ignoreImportPatterns', sourceName, false);
  const ignoreExternalPackages = readOptionalBoolean(record, 'ignoreExternalPackages', '$', sourceName);

  const rawComponents = record['components'];
  if (!Array.isArray(rawComponents)) {
    fail(sourceName, '$.components', 'expected a non-empty array of component mappings');
  }
  if (rawComponents.length === 0) {
    fail(sourceName, '$.components', 'expected at least one component mapping');
  }

  const components: ComponentMappingConfig[] = [];
  const seenIds = new Set<string>();
  for (let index = 0; index < rawComponents.length; index += 1) {
    const component = parseComponent(rawComponents[index], index, sourceName);
    if (seenIds.has(component.id)) {
      fail(sourceName, `components[${index}].id`, `duplicate component id "${component.id}"`);
    }
    seenIds.add(component.id);
    components.push(component);
  }

  let boundaries: BoundaryConfig[] | undefined;
  if (record['boundaries'] !== undefined) {
    const rawBoundaries = record['boundaries'];
    if (!Array.isArray(rawBoundaries)) {
      fail(sourceName, '$.boundaries', 'expected an array of boundary definitions');
    }
    boundaries = rawBoundaries.map((entry, index) => parseBoundary(entry, index, sourceName));
  }

  let perspectives: SnapshotPerspective[] | undefined;
  if (record['perspectives'] !== undefined) {
    const rawPerspectives = record['perspectives'];
    if (!Array.isArray(rawPerspectives)) {
      fail(sourceName, '$.perspectives', 'expected an array of perspective definitions');
    }
    perspectives = rawPerspectives.map((entry, index) => parsePerspective(entry, index, sourceName));
  }

  return {
    ...(title !== undefined ? { title } : {}),
    ...(subtitle !== undefined ? { subtitle } : {}),
    ...(tsconfig !== undefined ? { tsconfig } : {}),
    ...(include !== undefined ? { include } : {}),
    ...(ignorePatterns !== undefined ? { ignorePatterns } : {}),
    ...(ignoreImportPatterns !== undefined ? { ignoreImportPatterns } : {}),
    ...(ignoreExternalPackages !== undefined ? { ignoreExternalPackages } : {}),
    components,
    ...(boundaries !== undefined ? { boundaries } : {}),
    ...(perspectives !== undefined ? { perspectives } : {}),
  };
}

function normalizeGlobInput(input: string): string {
  let value = input.replace(/\\/g, '/');
  while (value.startsWith('./')) value = value.slice(2);
  value = value.replace(/\/+/g, '/');
  return value;
}

function escapeRegExpChar(char: string): string {
  return /[.+^${}()|[\]\\]/.test(char) ? `\\${char}` : char;
}

function globToRegExp(pattern: string): RegExp {
  let regex = '^';
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index]!;
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        let end = index;
        while (pattern[end] === '*') end += 1;
        if (pattern[end] === '/') {
          regex += '(?:.*/)?';
          index = end + 1;
        } else {
          regex += '.*';
          index = end;
        }
      } else {
        regex += '[^/]*';
        index += 1;
      }
    } else if (char === '?') {
      regex += '[^/]';
      index += 1;
    } else {
      regex += escapeRegExpChar(char);
      index += 1;
    }
  }
  regex += '$';
  return new RegExp(regex);
}

/**
 * Pure-TS POSIX glob matcher supporting `**`, `*`, `?`, directory prefixes
 * (`src/api/**` and `src/api`), and exact paths.
 */
export function matchGlob(posixPath: string, pattern: string): boolean {
  const normalizedPath = normalizeGlobInput(posixPath).replace(/\/+$/, '');
  const normalizedPattern = normalizeGlobInput(pattern).replace(/\/+$/, '');
  if (normalizedPath.length === 0 || normalizedPattern.length === 0) return false;

  if (!/[*?]/.test(normalizedPattern)) {
    return normalizedPath === normalizedPattern || normalizedPath.startsWith(`${normalizedPattern}/`);
  }
  return globToRegExp(normalizedPattern).test(normalizedPath);
}

/** Convert a path to a repository-relative POSIX path with forward slashes. */
export function toPosixRelative(repoRoot: string, targetPath: string): string {
  const root = resolve(repoRoot);
  const target = resolve(root, targetPath);
  return relative(root, target).replace(/\\/g, '/');
}
