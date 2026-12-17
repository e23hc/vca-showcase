// Adapted from prior personal architecture-workbench code (Apache-2.0, see NOTICE.md).
/** V2 response guards: plain TypeScript, no library. Unknown extra keys are ignored; missing or mistyped keys throw ContractError. */

export class ContractError extends Error {
  constructor(readonly path: string, readonly expected: string) {
    super(`${path}: expected ${expected}`);
    this.name = 'ContractError';
  }
}

export function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ContractError(path, 'an object');
  return value as Record<string, unknown>;
}

export function text(value: unknown, path: string): string {
  if (typeof value !== 'string') throw new ContractError(path, 'a string');
  return value;
}

export function textOrNull(value: unknown, path: string): string | null {
  if (value === null) return null;
  return text(value, path);
}

export function integer(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new ContractError(path, 'an integer');
  return value;
}

export function integerOrNull(value: unknown, path: string): number | null {
  if (value === null) return null;
  return integer(value, path);
}

export function numberOrNull(value: unknown, path: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ContractError(path, 'a finite number or null');
  return value;
}

export function bool(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') throw new ContractError(path, 'a boolean');
  return value;
}

export function list<T>(value: unknown, path: string, item: (entry: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) throw new ContractError(path, 'an array');
  return value.map((entry, index) => item(entry, `${path}[${index}]`));
}

export function oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new ContractError(path, `one of ${allowed.join(', ')}`);
  }
  return value as T;
}

export function isoInstant(value: unknown, path: string): string {
  if (
    typeof value !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(value)
    || Number.isNaN(Date.parse(value))
  ) {
    throw new ContractError(path, 'an ISO 8601 instant with a time zone');
  }
  return value;
}

export function isoInstantOrNull(value: unknown, path: string): string | null {
  if (value === null) return null;
  return isoInstant(value, path);
}

export function optional<T>(value: unknown, path: string, read: (entry: unknown, path: string) => T): T | undefined {
  if (value === undefined) return undefined;
  return read(value, path);
}

export interface ApiErrorBody {
  error: { code: string; message: string; details: Record<string, unknown> };
}

export function parseApiErrorBody(value: unknown): ApiErrorBody {
  const body = record(value, 'body');
  const error = record(body['error'], 'error');
  const code = text(error['code'], 'error.code');
  const message = text(error['message'], 'error.message');
  const details: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(error)) {
    if (key !== 'code' && key !== 'message') details[key] = entry;
  }
  return { error: { code, message, details } };
}
