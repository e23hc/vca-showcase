// Deterministic Node-only TypeScript static architecture extraction via the TypeScript Compiler API.

import { posix } from 'node:path';
import ts from 'typescript';
import type {
  ArchitectureSnapshot,
  DependencyKind,
  ExtractionMetadata,
  SnapshotBoundary,
  SnapshotComponent,
  SnapshotConnection,
  SnapshotPerspective,
  SnapshotSourceRef,
  UnresolvedImport,
} from '@vca/engine';
import {
  matchGlob,
  toPosixRelative,
  type ArchitectureExtractionConfig,
  type ComponentMappingConfig,
} from './config.js';
import {
  createGitSourceSnapshot,
  createLocalProjectFs,
  resolveGitRevision,
  type VirtualProjectFs,
} from './git-host.js';

export interface ExtractTypeScriptOptions {
  readonly repoRoot: string;
  readonly config: ArchitectureExtractionConfig;
  readonly tsconfigPath?: string;
  readonly revision?: string;
}

export interface ExtractionResult {
  readonly snapshot: ArchitectureSnapshot;
  readonly metadata: ExtractionMetadata;
}

const EXTRACTOR_TOOL = '@vca/extractor-ts';
const EXTRACTOR_METHOD = 'typescript-compiler-api';
const LIMITATIONS: readonly string[] = [
  'Static TypeScript AST import/export resolution only; does not observe runtime calls, dynamic dispatch, reflection, or communication protocols.',
  'External npm and node:* packages are excluded unless mapped explicitly.',
];

interface ModuleReference {
  readonly specifier: string;
  readonly kind: 'value' | 'type-only';
  readonly line: number;
  readonly endLine: number;
}

interface ParsedSourceAnalysis {
  readonly references: readonly ModuleReference[];
  readonly unresolved: readonly UnresolvedImport[];
  readonly syntaxDiagnostics: readonly string[];
}

interface LoadedTsConfig {
  readonly compilerOptions: ts.CompilerOptions;
  readonly filePaths: readonly string[];
}

interface ConnectionAggregate {
  readonly from: string;
  readonly to: string;
  readonly kinds: Set<'value' | 'type-only'>;
  readonly sources: SnapshotSourceRef[];
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function defaultCompilerOptions(): ts.CompilerOptions {
  return {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    strict: true,
    esModuleInterop: true,
    jsx: ts.JsxEmit.ReactJSX,
  };
}

function normalizeCompilerOptions(options: ts.CompilerOptions): ts.CompilerOptions {
  let moduleResolution = options.moduleResolution;
  if (moduleResolution === undefined) {
    if (options.module === ts.ModuleKind.NodeNext) {
      moduleResolution = ts.ModuleResolutionKind.NodeNext;
    } else if (options.module === ts.ModuleKind.Node16) {
      moduleResolution = ts.ModuleResolutionKind.Node16;
    } else {
      moduleResolution = ts.ModuleResolutionKind.Bundler;
    }
  }
  return {
    ...options,
    target: options.target ?? ts.ScriptTarget.ES2022,
    moduleResolution,
  };
}

function virtualDirectoryName(virtualPath: string): string {
  const normalized = virtualPath.replace(/\\/g, '/');
  const index = normalized.lastIndexOf('/');
  if (index <= 0) return '/';
  return normalized.slice(0, index);
}

function formatTsDiagnostic(diagnostic: ts.Diagnostic, fs: VirtualProjectFs): string {
  let location = '';
  if (diagnostic.file !== undefined && diagnostic.start !== undefined) {
    const rel = fs.fromVirtualPath(diagnostic.file.fileName);
    const position = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    location = `${rel ?? diagnostic.file.fileName}:${position.line + 1}:${position.character + 1}: `;
  }
  return `${location}TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`;
}

function formatSyntaxDiagnostic(
  sourcePath: string,
  sourceFile: ts.SourceFile,
  diagnostic: ts.Diagnostic,
): string {
  const offset = Math.max(0, Math.min(diagnostic.start ?? 0, sourceFile.text.length));
  const position = sourceFile.getLineAndCharacterOfPosition(offset);
  return `${sourcePath}:${position.line + 1}:${position.character + 1}: TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`;
}

function normalizeRequestedPath(repoRoot: string, requestedPath: string): string {
  return toPosixRelative(repoRoot, requestedPath.replace(/\\/g, '/')).replace(/^\.\//, '');
}

function hasIgnoredDirectorySegment(relativePath: string): boolean {
  const segments = relativePath.split('/');
  return segments.some((segment) => segment === 'node_modules' || segment === '.git');
}

function createParseConfigHost(fs: VirtualProjectFs): ts.ParseConfigHost {
  return {
    useCaseSensitiveFileNames: true,
    readDirectory(rootDir, extensions, excludes, includes) {
      const rootRelative = fs.fromVirtualPath(rootDir);
      if (rootRelative === undefined) return [];
      const rootVirtual = rootRelative === '' ? fs.root : `${fs.root}/${rootRelative}`;
      const matchConfigPattern = (repoRelPath: string, pattern: string): boolean => {
        const normalizedPattern = pattern.replace(/\\/g, '/');
        const resolvedVirtual = posix.normalize(
          normalizedPattern.startsWith('/') ? normalizedPattern : `${rootVirtual}/${normalizedPattern}`,
        );
        const repoPattern = fs.fromVirtualPath(resolvedVirtual);
        if (repoPattern === undefined) return false;
        if (repoPattern === '') return true;
        return matchGlob(repoRelPath, repoPattern);
      };
      const extensionList = extensions.map((extension) => extension.toLowerCase());
      const files: string[] = [];
      for (const rel of fs.allFiles()) {
        if (
          includes.length === 0
          && rootRelative !== ''
          && rel !== rootRelative
          && !rel.startsWith(`${rootRelative}/`)
        ) {
          continue;
        }
        if (hasIgnoredDirectorySegment(rel)) continue;
        const lower = rel.toLowerCase();
        if (!extensionList.some((extension) => lower.endsWith(extension))) continue;
        if (
          excludes !== undefined
          && excludes.length > 0
          && excludes.some((pattern) => matchConfigPattern(rel, pattern))
        ) {
          continue;
        }
        if (
          includes.length > 0
          && !includes.some((pattern) => matchConfigPattern(rel, pattern))
        ) {
          continue;
        }
        files.push(fs.toVirtualPath(rel));
      }
      files.sort(compareStrings);
      return files;
    },
    fileExists(fileName) {
      const rel = fs.fromVirtualPath(fileName);
      return rel !== undefined && fs.fileExists(rel);
    },
    readFile(fileName) {
      const rel = fs.fromVirtualPath(fileName);
      return rel === undefined ? undefined : fs.readFile(rel);
    },
    directoryExists(dirName) {
      const rel = fs.fromVirtualPath(dirName);
      return rel !== undefined && fs.directoryExists(rel);
    },
    realpath(path) {
      return path;
    },
    getCurrentDirectory() {
      return fs.root;
    },
    getDirectories(path) {
      const rel = fs.fromVirtualPath(path);
      if (rel === undefined) return [];
      const prefix = rel === '' ? '' : `${rel}/`;
      const directories = new Set<string>();
      for (const file of fs.allFiles()) {
        if (prefix !== '' && !file.startsWith(prefix)) continue;
        const rest = file.slice(prefix.length);
        const slash = rest.indexOf('/');
        if (slash > 0) directories.add(rest.slice(0, slash));
      }
      return [...directories].sort(compareStrings);
    },
  };
}

function createModuleResolutionHost(fs: VirtualProjectFs): ts.ModuleResolutionHost {
  const directoryCache = new Map<string, readonly string[]>();
  return {
    useCaseSensitiveFileNames: true,
    fileExists(fileName) {
      const rel = fs.fromVirtualPath(fileName);
      return rel !== undefined && fs.fileExists(rel);
    },
    readFile(fileName) {
      const rel = fs.fromVirtualPath(fileName);
      return rel === undefined ? undefined : fs.readFile(rel);
    },
    directoryExists(dirName) {
      const rel = fs.fromVirtualPath(dirName);
      return rel !== undefined && fs.directoryExists(rel);
    },
    realpath(path) {
      return path;
    },
    getCurrentDirectory() {
      return fs.root;
    },
    getDirectories(path) {
      const rel = fs.fromVirtualPath(path);
      if (rel === undefined) return [];
      const cached = directoryCache.get(rel);
      if (cached !== undefined) return [...cached];
      const prefix = rel === '' ? '' : `${rel}/`;
      const directories = new Set<string>();
      for (const file of fs.allFiles()) {
        if (prefix !== '' && !file.startsWith(prefix)) continue;
        const rest = file.slice(prefix.length);
        const slash = rest.indexOf('/');
        if (slash > 0) directories.add(rest.slice(0, slash));
      }
      const result = [...directories].sort(compareStrings);
      directoryCache.set(rel, result);
      return result;
    },
  };
}

function loadTsConfig(
  options: ExtractTypeScriptOptions,
  config: ArchitectureExtractionConfig,
  fs: VirtualProjectFs,
  diagnostics: string[],
): LoadedTsConfig {
  let tsconfigRelative: string | undefined;
  let explicit = false;

  if (options.tsconfigPath !== undefined) {
    tsconfigRelative = normalizeRequestedPath(options.repoRoot, options.tsconfigPath);
    explicit = true;
  } else if (config.tsconfig !== undefined) {
    tsconfigRelative = normalizeRequestedPath(options.repoRoot, config.tsconfig);
    explicit = true;
  } else if (fs.fileExists('tsconfig.json')) {
    tsconfigRelative = 'tsconfig.json';
  }

  if (tsconfigRelative === undefined) {
    return {
      compilerOptions: defaultCompilerOptions(),
      filePaths: fs.allFiles(),
    };
  }

  if (!fs.fileExists(tsconfigRelative)) {
    if (explicit) {
      throw new Error(
        `TypeScript extractor: tsconfig "${tsconfigRelative}" was not found in the repository.`,
      );
    }
    return {
      compilerOptions: defaultCompilerOptions(),
      filePaths: fs.allFiles(),
    };
  }

  const virtualConfigPath = fs.toVirtualPath(tsconfigRelative);
  const readResult = ts.readConfigFile(virtualConfigPath, (fileName) => {
    const rel = fs.fromVirtualPath(fileName);
    return rel === undefined ? undefined : fs.readFile(rel);
  });
  if (readResult.error !== undefined) {
    throw new Error(
      `TypeScript extractor: failed to read tsconfig "${tsconfigRelative}": ${formatTsDiagnostic(readResult.error, fs)}`,
    );
  }

  const basePath = virtualDirectoryName(virtualConfigPath);
  const parseHost = createParseConfigHost(fs);
  const parsed = ts.parseJsonConfigFileContent(
    readResult.config ?? {},
    parseHost,
    basePath,
    undefined,
    virtualConfigPath,
  );
  for (const error of parsed.errors) {
    if (error.code === 18003) continue;
    diagnostics.push(formatTsDiagnostic(error, fs));
  }

  const filePaths: string[] = [];
  for (const fileName of parsed.fileNames) {
    const rel = fs.fromVirtualPath(fileName);
    if (rel !== undefined) filePaths.push(rel);
  }
  return {
    compilerOptions: normalizeCompilerOptions(parsed.options),
    filePaths,
  };
}

function isTypeScriptSourcePath(relativePath: string): boolean {
  const lower = relativePath.toLowerCase();
  if (lower.endsWith('.d.ts') || lower.endsWith('.d.mts') || lower.endsWith('.d.cts')) return false;
  return lower.endsWith('.ts')
    || lower.endsWith('.tsx')
    || lower.endsWith('.mts')
    || lower.endsWith('.cts');
}

function isInExtractionScope(
  relativePath: string,
  config: ArchitectureExtractionConfig,
): boolean {
  if (!isTypeScriptSourcePath(relativePath)) return false;
  const segments = relativePath.split('/');
  if (segments.some((segment) => segment === 'node_modules' || segment === 'dist' || segment === '.git')) {
    return false;
  }
  if (config.include !== undefined && !config.include.some((pattern) => matchGlob(relativePath, pattern))) {
    return false;
  }
  if (
    config.ignorePatterns !== undefined
    && config.ignorePatterns.some((pattern) => matchGlob(relativePath, pattern))
  ) {
    return false;
  }
  return true;
}

function createComponentMapper(
  components: readonly ComponentMappingConfig[],
  diagnostics: string[],
): (filePath: string) => ComponentMappingConfig | undefined {
  const cache = new Map<string, ComponentMappingConfig | undefined>();
  return (filePath: string): ComponentMappingConfig | undefined => {
    if (cache.has(filePath)) return cache.get(filePath);
    const matches = components.filter((component) =>
      component.paths.some((pattern) => matchGlob(filePath, pattern)));
    const first = matches[0];
    if (first !== undefined && matches.length > 1) {
      diagnostics.push(
        `File "${filePath}" matches multiple components (${matches.map((component) => component.id).join(', ')}); using "${first.id}".`,
      );
    }
    cache.set(filePath, first);
    return first;
  };
}

function nodeLineRange(sourceFile: ts.SourceFile, node: ts.Node): { line: number; endLine: number } {
  const start = node.getStart(sourceFile);
  const end = Math.max(start, node.getEnd() - 1);
  const line = sourceFile.getLineAndCharacterOfPosition(start).line + 1;
  const endLine = sourceFile.getLineAndCharacterOfPosition(end).line + 1;
  return { line, endLine };
}

function isImportDeclarationTypeOnly(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (clause === undefined) return false;
  if (clause.isTypeOnly) return true;
  if (clause.name !== undefined) return false;
  const named = clause.namedBindings;
  if (named !== undefined && ts.isNamedImports(named) && named.elements.length > 0) {
    return named.elements.every((element) => element.isTypeOnly);
  }
  return false;
}

function isExportDeclarationTypeOnly(node: ts.ExportDeclaration): boolean {
  if (node.isTypeOnly) return true;
  const clause = node.exportClause;
  if (clause !== undefined && ts.isNamedExports(clause) && clause.elements.length > 0) {
    return clause.elements.every((element) => element.isTypeOnly);
  }
  return false;
}

function analyzeSourceFile(
  virtualPath: string,
  sourcePath: string,
  content: string,
  compilerOptions: ts.CompilerOptions,
): ParsedSourceAnalysis {
  const sourceFile = ts.createSourceFile(
    virtualPath,
    content,
    compilerOptions.target ?? ts.ScriptTarget.ES2022,
    true,
  );
  const syntaxDiagnostics: string[] = [];
  const parseDiagnostics = (
    sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }
  ).parseDiagnostics;
  if (parseDiagnostics !== undefined) {
    for (const diagnostic of parseDiagnostics) {
      syntaxDiagnostics.push(formatSyntaxDiagnostic(sourcePath, sourceFile, diagnostic));
    }
  }

  const references: ModuleReference[] = [];
  const unresolved: UnresolvedImport[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const specifierNode = node.moduleSpecifier;
      if (ts.isStringLiteral(specifierNode)) {
        const { line, endLine } = nodeLineRange(sourceFile, node);
        references.push({
          specifier: specifierNode.text,
          kind: isImportDeclarationTypeOnly(node) ? 'type-only' : 'value',
          line,
          endLine,
        });
      }
    } else if (ts.isExportDeclaration(node)) {
      const specifierNode = node.moduleSpecifier;
      if (specifierNode !== undefined && ts.isStringLiteral(specifierNode)) {
        const { line, endLine } = nodeLineRange(sourceFile, node);
        references.push({
          specifier: specifierNode.text,
          kind: isExportDeclarationTypeOnly(node) ? 'type-only' : 'value',
          line,
          endLine,
        });
      }
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const argument = node.arguments[0];
        const { line, endLine } = nodeLineRange(sourceFile, node);
        if (argument !== undefined && ts.isStringLiteralLike(argument)) {
          references.push({
            specifier: argument.text,
            kind: 'value',
            line,
            endLine,
          });
        } else {
          unresolved.push({
            sourceFile: sourcePath,
            line,
            endLine,
            specifier: argument === undefined ? '' : argument.getText(sourceFile),
            kind: 'value',
            reason: 'dynamic import() specifier cannot be statically resolved',
          });
        }
      } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        const argument = node.arguments[0];
        const { line, endLine } = nodeLineRange(sourceFile, node);
        if (argument !== undefined && ts.isStringLiteralLike(argument)) {
          references.push({
            specifier: argument.text,
            kind: 'value',
            line,
            endLine,
          });
        } else {
          unresolved.push({
            sourceFile: sourcePath,
            line,
            endLine,
            specifier: argument === undefined ? '' : argument.getText(sourceFile),
            kind: 'value',
            reason: 'dynamic require() specifier cannot be statically resolved',
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  ts.forEachChild(sourceFile, visit);
  return { references, unresolved, syntaxDiagnostics };
}

function countSourceLines(content: string): number {
  if (content.length === 0) return 0;
  const lines = content.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

function componentSourceRef(path: string, totalLines: number): SnapshotSourceRef {
  if (totalLines <= 0) return { path };
  return { path, line: 1, end_line: totalLines };
}

function sortAndDedupeSources(sources: readonly SnapshotSourceRef[]): readonly SnapshotSourceRef[] {
  const seen = new Set<string>();
  const unique: SnapshotSourceRef[] = [];
  for (const source of sources) {
    const key = `${source.path}\u0000${source.line ?? ''}\u0000${source.end_line ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(source);
  }
  unique.sort((left, right) =>
    compareStrings(left.path, right.path)
    || (left.line ?? 0) - (right.line ?? 0)
    || (left.end_line ?? 0) - (right.end_line ?? 0));
  return unique;
}

function compareUnresolvedImports(left: UnresolvedImport, right: UnresolvedImport): number {
  return compareStrings(left.sourceFile, right.sourceFile)
    || left.line - right.line
    || left.endLine - right.endLine
    || compareStrings(left.specifier, right.specifier)
    || compareStrings(left.kind, right.kind)
    || compareStrings(left.reason, right.reason);
}

function isBareExternalSpecifier(
  specifier: string,
  paths: ts.MapLike<string[]> | undefined,
): boolean {
  if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('#')) {
    return false;
  }
  if (paths !== undefined) {
    for (const pattern of Object.keys(paths)) {
      const starIndex = pattern.indexOf('*');
      if (starIndex < 0) {
        if (specifier === pattern) return false;
      } else {
        const prefix = pattern.slice(0, starIndex);
        const suffix = pattern.slice(starIndex + 1);
        if (specifier.startsWith(prefix) && specifier.endsWith(suffix)) return false;
      }
    }
  }
  return true;
}

function isIgnoredImportSpecifier(
  specifier: string,
  ignoreImportPatterns: readonly string[] | undefined,
): boolean {
  if (ignoreImportPatterns === undefined || ignoreImportPatterns.length === 0) return false;
  const normalized = specifier.replace(/\\/g, '/');
  return ignoreImportPatterns.some((pattern) => matchGlob(normalized, pattern));
}

/**
 * Extract an observed architecture snapshot from TypeScript source files using
 * the TypeScript Compiler API over either the local working tree or a pinned Git commit.
 */
export function extractTypeScriptArchitecture(
  options: ExtractTypeScriptOptions,
): ExtractionResult {
  const config = options.config;
  let resolvedRevision: string | undefined;
  let projectFs: VirtualProjectFs;

  if (options.revision !== undefined) {
    resolvedRevision = resolveGitRevision(options.repoRoot, options.revision);
    projectFs = createGitSourceSnapshot(options.repoRoot, resolvedRevision);
  } else {
    projectFs = createLocalProjectFs(options.repoRoot);
  }

  const diagnostics: string[] = [];
  const loaded = loadTsConfig(options, config, projectFs, diagnostics);
  const candidateFiles = [...new Set(loaded.filePaths)]
    .filter((filePath) => isInExtractionScope(filePath, config))
    .sort(compareStrings);

  const analyzedFiles = candidateFiles.length;
  const moduleResolutionHost = createModuleResolutionHost(projectFs);
  const mapFileToComponent = createComponentMapper(config.components, diagnostics);
  const componentById = new Map<string, ComponentMappingConfig>();
  for (const component of config.components) {
    if (!componentById.has(component.id)) componentById.set(component.id, component);
  }

  const componentSources = new Map<string, SnapshotSourceRef[]>();
  const connectionAggregates = new Map<string, ConnectionAggregate>();
  const unmappedFiles: string[] = [];
  const unresolvedImports: UnresolvedImport[] = [];
  let mappedFilesCount = 0;
  const ignoreExternal = config.ignoreExternalPackages !== false;

  for (const sourcePath of candidateFiles) {
    const content = projectFs.readFile(sourcePath);
    if (content === undefined) {
      diagnostics.push(`Unable to read source file "${sourcePath}".`);
      continue;
    }

    const sourceComponent = mapFileToComponent(sourcePath);
    if (sourceComponent === undefined) {
      unmappedFiles.push(sourcePath);
    } else {
      mappedFilesCount += 1;
      const sourceRef = componentSourceRef(sourcePath, countSourceLines(content));
      const existing = componentSources.get(sourceComponent.id);
      if (existing !== undefined) existing.push(sourceRef);
      else componentSources.set(sourceComponent.id, [sourceRef]);
    }

    const virtualSourcePath = projectFs.toVirtualPath(sourcePath);
    const analysis = analyzeSourceFile(
      virtualSourcePath,
      sourcePath,
      content,
      loaded.compilerOptions,
    );
    diagnostics.push(...analysis.syntaxDiagnostics);
    unresolvedImports.push(...analysis.unresolved);

    for (const reference of analysis.references) {
      if (reference.specifier.startsWith('node:')) continue;
      if (isIgnoredImportSpecifier(reference.specifier, config.ignoreImportPatterns)) continue;

      const resolution = ts.resolveModuleName(
        reference.specifier,
        virtualSourcePath,
        loaded.compilerOptions,
        moduleResolutionHost,
      );
      const resolvedModule = resolution.resolvedModule;

      if (resolvedModule?.isExternalLibraryImport === true && ignoreExternal) continue;
      if (resolvedModule === undefined) {
        if (ignoreExternal && isBareExternalSpecifier(reference.specifier, loaded.compilerOptions.paths)) {
          continue;
        }
        unresolvedImports.push({
          sourceFile: sourcePath,
          line: reference.line,
          endLine: reference.endLine,
          specifier: reference.specifier,
          kind: reference.kind,
          reason: 'module could not be resolved by TypeScript module resolution',
        });
        continue;
      }

      const targetPosix = projectFs.fromVirtualPath(resolvedModule.resolvedFileName);
      if (targetPosix === undefined) {
        if (ignoreExternal) continue;
        unresolvedImports.push({
          sourceFile: sourcePath,
          line: reference.line,
          endLine: reference.endLine,
          specifier: reference.specifier,
          kind: reference.kind,
          reason: `resolved module "${resolvedModule.resolvedFileName.replace(/\\/g, '/')}" is outside the repository root`,
        });
        continue;
      }
      if (targetPosix.startsWith('node_modules/') && ignoreExternal) continue;

      if (sourceComponent === undefined) continue;
      const targetComponent = mapFileToComponent(targetPosix);
      if (targetComponent === undefined) {
        unresolvedImports.push({
          sourceFile: sourcePath,
          line: reference.line,
          endLine: reference.endLine,
          specifier: reference.specifier,
          kind: reference.kind,
          reason: `resolved module "${targetPosix}" is not mapped to any configured component`,
        });
        continue;
      }
      if (sourceComponent.id === targetComponent.id) continue;

      const pairKey = `${sourceComponent.id}\u0000${targetComponent.id}`;
      let aggregate = connectionAggregates.get(pairKey);
      if (aggregate === undefined) {
        aggregate = {
          from: sourceComponent.id,
          to: targetComponent.id,
          kinds: new Set<'value' | 'type-only'>(),
          sources: [],
        };
        connectionAggregates.set(pairKey, aggregate);
      }
      aggregate.kinds.add(reference.kind);
      aggregate.sources.push({
        path: sourcePath,
        line: reference.line,
        end_line: reference.endLine,
      });
    }
  }

  const components: SnapshotComponent[] = [];
  const observedComponentIds = new Set<string>();
  for (const [id, sources] of componentSources) {
    const mapping = componentById.get(id);
    if (mapping === undefined) continue;
    observedComponentIds.add(id);
    const sortedSources = [...sources].sort((left, right) => compareStrings(left.path, right.path));
    components.push({
      id: mapping.id,
      type: mapping.type,
      label: mapping.label,
      ...(mapping.sublabel !== undefined ? { sublabel: mapping.sublabel } : {}),
      ...(mapping.tag !== undefined ? { tag: mapping.tag } : {}),
      ...(mapping.icon !== undefined ? { icon: mapping.icon } : {}),
      ...(mapping.pos !== undefined ? { pos: mapping.pos } : {}),
      ...(mapping.size !== undefined ? { size: mapping.size } : {}),
      ...(mapping.fields !== undefined ? { fields: mapping.fields } : {}),
      provenance: 'extracted',
      sources: sortedSources,
    });
  }
  components.sort((left, right) => compareStrings(left.id, right.id));

  const connections: SnapshotConnection[] = [];
  for (const aggregate of connectionAggregates.values()) {
    if (!observedComponentIds.has(aggregate.from) || !observedComponentIds.has(aggregate.to)) {
      continue;
    }
    const hasValue = aggregate.kinds.has('value');
    const hasTypeOnly = aggregate.kinds.has('type-only');
    const dependencyKind: DependencyKind = hasValue && hasTypeOnly
      ? 'mixed'
      : hasTypeOnly
        ? 'type-only'
        : 'value';
    const label = dependencyKind === 'mixed'
      ? 'static import (value + type)'
      : dependencyKind === 'type-only'
        ? 'static import (type-only)'
        : 'static import (value)';
    connections.push({
      id: `${aggregate.from}-to-${aggregate.to}`,
      from: aggregate.from,
      to: aggregate.to,
      label,
      dependencyKind,
      provenance: 'extracted',
      sources: sortAndDedupeSources(aggregate.sources),
    });
  }
  connections.sort((left, right) =>
    compareStrings(left.from, right.from)
    || compareStrings(left.to, right.to)
    || compareStrings(left.id, right.id));

  let boundaries: SnapshotBoundary[] | undefined;
  if (config.boundaries !== undefined) {
    boundaries = [];
    for (const boundary of config.boundaries) {
      const wraps = boundary.wraps.filter((id) => observedComponentIds.has(id));
      if (wraps.length === 0) continue;
      boundaries.push({
        kind: boundary.kind ?? 'region',
        label: boundary.label,
        wraps,
      });
    }
  }

  let perspectives: SnapshotPerspective[] | undefined;
  if (config.perspectives !== undefined) {
    perspectives = [];
    for (const perspective of config.perspectives) {
      const elements = perspective.elements.filter((id) => observedComponentIds.has(id));
      if (elements.length === 0) continue;
      perspectives.push({
        id: perspective.id,
        label: perspective.label,
        elements,
      });
    }
  }

  if (analyzedFiles === 0) {
    diagnostics.push('No TypeScript source files matched extraction scope.');
  }

  const sortedUnresolved = [...unresolvedImports].sort(compareUnresolvedImports);
  const sortedUnmapped = [...unmappedFiles].sort(compareStrings);
  const status: ExtractionMetadata['status'] = analyzedFiles === 0
    ? 'failed'
    : diagnostics.length > 0 && mappedFilesCount === 0
      ? 'failed'
      : diagnostics.length > 0 || sortedUnresolved.length > 0 || sortedUnmapped.length > 0
        ? 'incomplete'
        : 'complete';

  const metadata: ExtractionMetadata = {
    tool: EXTRACTOR_TOOL,
    method: EXTRACTOR_METHOD,
    status,
    ...(resolvedRevision !== undefined ? { revision: resolvedRevision } : {}),
    analyzedFiles,
    mappedFiles: mappedFilesCount,
    unmappedFiles: sortedUnmapped,
    unresolvedImports: sortedUnresolved,
    diagnostics,
    limitations: [...LIMITATIONS],
  };

  const snapshot: ArchitectureSnapshot = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: config.title ?? 'Extracted TypeScript Architecture',
      ...(config.subtitle !== undefined ? { subtitle: config.subtitle } : {}),
      extraction: metadata,
    },
    components,
    connections,
    ...(boundaries !== undefined ? { boundaries } : {}),
    ...(perspectives !== undefined ? { perspectives } : {}),
  };

  return { snapshot, metadata };
}
