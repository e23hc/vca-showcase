// Filesystem abstractions for local working trees and pinned Git revisions.
// The extractor runs the same TypeScript resolution pipeline against either source.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { isAbsolute, posix, relative, resolve, sep } from 'node:path';

const VIRTUAL_ROOT = '/repo';
const MAX_GIT_BUFFER = 64 * 1024 * 1024;

export interface VirtualProjectFs {
  readonly root: string;
  fileExists(posixPath: string): boolean;
  readFile(posixPath: string): string | undefined;
  directoryExists(posixPath: string): boolean;
  allFiles(): readonly string[];
  toVirtualPath(posixPath: string): string;
  fromVirtualPath(virtualPath: string): string | undefined;
}

export interface GitSourceSnapshot extends VirtualProjectFs {
  readonly revision: string;
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function normalizeRepoPosix(input: string): string | undefined {
  if (input === '' || input === '.') return '';
  const slashes = input.replace(/\\/g, '/');
  if (slashes.startsWith('/') || /^[A-Za-z]:/.test(slashes)) return undefined;
  const normalized = posix.normalize(slashes);
  if (normalized === '.' || normalized === '') return '';
  if (normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) return undefined;
  return normalized.replace(/\/+$/, '');
}

function toVirtualPosix(root: string, posixPath: string): string {
  const normalized = normalizeRepoPosix(posixPath);
  if (normalized === undefined) {
    throw new Error(`Path "${posixPath}" is not a repository-relative POSIX path.`);
  }
  return normalized === '' ? root : `${root}/${normalized}`;
}

function fromVirtualPosix(root: string, virtualPath: string): string | undefined {
  const normalized = posix.normalize(virtualPath.replace(/\\/g, '/'));
  if (normalized === root) return '';
  if (!normalized.startsWith(`${root}/`)) return undefined;
  const candidate = normalized.slice(root.length + 1).replace(/\/+$/, '');
  return normalizeRepoPosix(candidate);
}

function wrapVirtualFs(
  root: string,
  handlers: {
    readonly fileExists: (normalizedPosixPath: string) => boolean;
    readonly readFile: (normalizedPosixPath: string) => string | undefined;
    readonly directoryExists: (normalizedPosixPath: string) => boolean;
    readonly allFiles: () => readonly string[];
  },
): VirtualProjectFs {
  return {
    root,
    fileExists(posixPath) {
      const normalized = normalizeRepoPosix(posixPath);
      return normalized !== undefined && handlers.fileExists(normalized);
    },
    readFile(posixPath) {
      const normalized = normalizeRepoPosix(posixPath);
      return normalized === undefined ? undefined : handlers.readFile(normalized);
    },
    directoryExists(posixPath) {
      const normalized = normalizeRepoPosix(posixPath);
      return normalized !== undefined && handlers.directoryExists(normalized);
    },
    allFiles() {
      return handlers.allFiles();
    },
    toVirtualPath(posixPath) {
      return toVirtualPosix(root, posixPath);
    },
    fromVirtualPath(virtualPath) {
      return fromVirtualPosix(root, virtualPath);
    },
  };
}

/** Virtual filesystem backed by the local working tree at repoRoot. */
export function createLocalProjectFs(repoRoot: string): VirtualProjectFs {
  const absoluteRoot = resolve(repoRoot);

  const resolveInsideRoot = (normalizedPosixPath: string): string | undefined => {
    if (normalizedPosixPath === '') return absoluteRoot;
    const candidate = resolve(absoluteRoot, normalizedPosixPath);
    const rel = relative(absoluteRoot, candidate);
    if (
      rel === ''
      || isAbsolute(rel)
      || rel === '..'
      || rel.startsWith(`..${sep}`)
    ) {
      return undefined;
    }
    return candidate;
  };

  const fileExists = (normalizedPosixPath: string): boolean => {
    if (normalizedPosixPath === '') return false;
    const candidate = resolveInsideRoot(normalizedPosixPath);
    if (candidate === undefined) return false;
    try {
      return statSync(candidate).isFile();
    } catch {
      return false;
    }
  };

  const directoryExists = (normalizedPosixPath: string): boolean => {
    const candidate = resolveInsideRoot(normalizedPosixPath);
    if (candidate === undefined) return false;
    try {
      return statSync(candidate).isDirectory();
    } catch {
      return false;
    }
  };

  const readFileText = (normalizedPosixPath: string): string | undefined => {
    if (normalizedPosixPath === '') return undefined;
    const candidate = resolveInsideRoot(normalizedPosixPath);
    if (candidate === undefined) return undefined;
    try {
      return readFileSync(candidate, 'utf8');
    } catch {
      return undefined;
    }
  };

  const allFiles = (): readonly string[] => {
    const files: string[] = [];
    const walk = (directory: string, prefix: string): void => {
      let entries: Dirent[];
      try {
        entries = readdirSync(directory, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
        const full = resolve(directory, entry.name);
        if (entry.isDirectory()) {
          walk(full, rel);
        } else if (entry.isFile()) {
          files.push(rel);
        } else if (entry.isSymbolicLink()) {
          try {
            if (statSync(full).isFile()) files.push(rel);
          } catch {
            // Ignore broken or inaccessible links.
          }
        }
      }
    };
    walk(absoluteRoot, '');
    files.sort(compareStrings);
    return files;
  };

  return wrapVirtualFs(VIRTUAL_ROOT, { fileExists, readFile: readFileText, directoryExists, allFiles });
}

function runGit(repoRoot: string, args: readonly string[]): string {
  const output = execFileSync('git', ['--no-replace-objects', '-C', repoRoot, ...args], {
    encoding: 'utf8',
    maxBuffer: MAX_GIT_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return typeof output === 'string' ? output : String(output);
}

function gitErrorDetail(error: unknown): string {
  if (error !== null && typeof error === 'object') {
    const stderr = (error as { stderr?: unknown }).stderr;
    const stderrText = stderr === undefined ? '' : String(stderr).trim();
    if (stderrText.length > 0) return stderrText.split(/\r?\n/)[0] ?? stderrText;
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.length > 0) {
      return message.split(/\r?\n/)[0] ?? message;
    }
  }
  return String(error);
}

/** Resolve a Git revision to its full 40-character lowercase commit SHA. */
export function resolveGitRevision(repoRoot: string, revision: string): string {
  if (revision.trim().length === 0) {
    throw new Error('Git revision must be a non-empty string.');
  }
  let output: string;
  try {
    output = runGit(repoRoot, ['rev-parse', '--verify', `${revision}^{commit}`]);
  } catch (error) {
    throw new Error(
      `Unable to resolve Git revision "${revision}" in "${repoRoot}": ${gitErrorDetail(error)}`,
    );
  }
  const sha = output.trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error(
      `Unable to resolve Git revision "${revision}" in "${repoRoot}": git returned "${output.trim()}".`,
    );
  }
  return sha;
}

/** Snapshot a pinned Git commit with lazy, cached blob reads. */
export function createGitSourceSnapshot(repoRoot: string, fullRevision: string): GitSourceSnapshot {
  const revision = fullRevision.trim();
  if (revision.length === 0 || revision.startsWith('-')) {
    throw new Error(`Invalid Git revision "${fullRevision}".`);
  }

  let listing: string;
  try {
    listing = runGit(repoRoot, ['ls-tree', '-r', '--name-only', revision]);
  } catch (error) {
    throw new Error(
      `Unable to list files at Git revision "${revision}" in "${repoRoot}": ${gitErrorDetail(error)}`,
    );
  }

  const fileSet = new Set<string>();
  const directories = new Set<string>(['']);
  for (const line of listing.split(/\r?\n/)) {
    if (line.length === 0) continue;
    const normalized = normalizeRepoPosix(line);
    if (normalized === undefined || normalized === '') continue;
    fileSet.add(normalized);
    const segments = normalized.split('/');
    segments.pop();
    let prefix = '';
    for (const segment of segments) {
      prefix = prefix === '' ? segment : `${prefix}/${segment}`;
      directories.add(prefix);
    }
  }
  const files = [...fileSet].sort(compareStrings);
  const blobCache = new Map<string, string | undefined>();

  const readFile = (normalizedPosixPath: string): string | undefined => {
    if (normalizedPosixPath === '' || !fileSet.has(normalizedPosixPath)) return undefined;
    if (blobCache.has(normalizedPosixPath)) return blobCache.get(normalizedPosixPath);
    try {
      const output = runGit(repoRoot, ['cat-file', '-p', `${revision}:${normalizedPosixPath}`]);
      const content = typeof output === 'string' ? output : String(output);
      blobCache.set(normalizedPosixPath, content);
      return content;
    } catch {
      blobCache.set(normalizedPosixPath, undefined);
      return undefined;
    }
  };

  const base = wrapVirtualFs(VIRTUAL_ROOT, {
    fileExists: (normalizedPosixPath) => normalizedPosixPath !== '' && fileSet.has(normalizedPosixPath),
    readFile,
    directoryExists: (normalizedPosixPath) => directories.has(normalizedPosixPath),
    allFiles: () => files,
  });

  return { ...base, revision };
}
