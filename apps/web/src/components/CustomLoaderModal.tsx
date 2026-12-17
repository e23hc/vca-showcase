// Accessible modal for loading custom JSON snapshots and evaluating them in the browser.

import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, RefObject } from 'react';
import type {
  ArchitectureSnapshot,
  EvaluationInput,
  PolicyRule,
} from '@vca/engine';

export interface CustomLoaderModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (input: EvaluationInput, label: string) => void;
}

type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseJsonField(text: string, fieldName: string): ParseResult<unknown> {
  if (text.trim() === '') {
    return { ok: false, error: `${fieldName} is required.` };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Malformed JSON in ${fieldName}: ${message}` };
  }
}

function validateSnapshot(value: unknown, fieldName: string): ParseResult<ArchitectureSnapshot> {
  if (!isPlainObject(value)) {
    return { ok: false, error: `${fieldName} must be a JSON object.` };
  }
  if (!Array.isArray(value['components']) || !Array.isArray(value['connections'])) {
    return {
      ok: false,
      error: `${fieldName} must contain "components" and "connections" arrays.`,
    };
  }
  return { ok: true, value: value as unknown as ArchitectureSnapshot };
}

function parseSnapshotText(text: string, fieldName: string): ParseResult<ArchitectureSnapshot> {
  const parsed = parseJsonField(text, fieldName);
  if (!parsed.ok) return parsed;
  return validateSnapshot(parsed.value, fieldName);
}

function parsePolicyText(text: string): ParseResult<readonly PolicyRule[]> {
  const parsed = parseJsonField(text, 'policy.json');
  if (!parsed.ok) return parsed;
  const raw = isPlainObject(parsed.value) ? parsed.value['rules'] : parsed.value;
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      error: 'policy.json must be an array of rules or an object with a "rules" array.',
    };
  }
  return { ok: true, value: raw as readonly PolicyRule[] };
}

function parseChangedFilesText(text: string): ParseResult<readonly string[]> {
  const parsed = parseJsonField(text, 'changed-files.json');
  if (!parsed.ok) return parsed;
  const raw = isPlainObject(parsed.value) ? parsed.value['files'] : parsed.value;
  if (!Array.isArray(raw) || !raw.every((entry): entry is string => typeof entry === 'string')) {
    return {
      ok: false,
      error: 'changed-files.json must be an array of file paths or an object with a "files" array of strings.',
    };
  }
  return { ok: true, value: raw };
}

function snapshotTitle(snapshot: ArchitectureSnapshot): string | undefined {
  const title = snapshot.meta?.title;
  return typeof title === 'string' && title.trim().length > 0 ? title.trim() : undefined;
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('file could not be read'));
    reader.readAsText(file);
  });
}

interface JsonFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onFile: (event: ChangeEvent<HTMLInputElement>) => void;
  readonly rows: number;
  readonly placeholder: string;
  readonly inputRef?: RefObject<HTMLTextAreaElement | null>;
}

function JsonField({
  id,
  label,
  value,
  onChange,
  onFile,
  rows,
  placeholder,
  inputRef,
}: JsonFieldProps) {
  return (
    <div className="flex flex-col">
      <label htmlFor={id} className="text-small font-medium text-ink">
        {label}
      </label>
      <textarea
        id={id}
        ref={inputRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        spellCheck={false}
        placeholder={placeholder}
        className="mt-1 w-full resize-y rounded-sm border border-control bg-surface p-2 font-mono text-caption leading-5 text-ink"
      />
      <input
        type="file"
        accept=".json,application/json"
        aria-label={`Load ${label} from file`}
        onChange={onFile}
        className="mt-1 max-w-full text-caption text-ink-muted"
      />
    </div>
  );
}

export function CustomLoaderModal({ open, onClose, onSubmit }: CustomLoaderModalProps) {
  const [currentText, setCurrentText] = useState('');
  const [proposedText, setProposedText] = useState('');
  const [observedText, setObservedText] = useState('');
  const [policyText, setPolicyText] = useState('');
  const [changedFilesText, setChangedFilesText] = useState('');
  const [titleText, setTitleText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const firstFieldRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (open) firstFieldRef.current?.focus();
  }, [open]);

  if (!open) return null;

  const loadInto =
    (setter: (value: string) => void) => (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) return;
      void readFileText(file)
        .then((text) => {
          setter(text);
          setError(null);
        })
        .catch((readError: unknown) => {
          setError(
            `Could not read ${file.name}: ${readError instanceof Error ? readError.message : String(readError)}`,
          );
        });
    };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const currentResult = parseSnapshotText(currentText, 'current.json');
    if (!currentResult.ok) {
      setError(currentResult.error);
      return;
    }
    const proposedResult = parseSnapshotText(proposedText, 'proposed.json');
    if (!proposedResult.ok) {
      setError(proposedResult.error);
      return;
    }
    const observedResult = parseSnapshotText(observedText, 'observed.json');
    if (!observedResult.ok) {
      setError(observedResult.error);
      return;
    }

    let policy: readonly PolicyRule[] | undefined;
    if (policyText.trim() !== '') {
      const policyResult = parsePolicyText(policyText);
      if (!policyResult.ok) {
        setError(policyResult.error);
        return;
      }
      policy = policyResult.value;
    }

    let changedFiles: readonly string[] | undefined;
    if (changedFilesText.trim() !== '') {
      const changedFilesResult = parseChangedFilesText(changedFilesText);
      if (!changedFilesResult.ok) {
        setError(changedFilesResult.error);
        return;
      }
      changedFiles = changedFilesResult.value;
    }

    const trimmedTitle = titleText.trim();
    const input: EvaluationInput = {
      ...(trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
      current: currentResult.value,
      proposed: proposedResult.value,
      observed: observedResult.value,
      ...(policy !== undefined ? { policy } : {}),
      ...(changedFiles !== undefined ? { changedFiles } : {}),
    };

    const label =
      trimmedTitle ||
      snapshotTitle(observedResult.value) ||
      snapshotTitle(proposedResult.value) ||
      snapshotTitle(currentResult.value) ||
      'Custom JSON Scenario';

    onSubmit(input, label);
    setCurrentText('');
    setProposedText('');
    setObservedText('');
    setPolicyText('');
    setChangedFilesText('');
    setTitleText('');
    setError(null);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[var(--sv-overlay-scrim)] p-4"
      role="presentation"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="custom-loader-title"
        className="my-6 w-full max-w-4xl rounded-md border border-line-strong bg-surface p-5 shadow-overlay"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="custom-loader-title" className="text-heading font-semibold text-ink">
              Load custom JSON scenario
            </h2>
            <p className="mt-1 text-small leading-5 text-ink-muted">
              Paste architecture snapshots (or load JSON files). Evaluation runs live in your
              browser with the shared @vca/engine — nothing is uploaded. Source citations remain
              marked Not verified locally; use <code>vca check --repo-root &lt;path&gt;</code>{' '}
              for live verification against a repository.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 shrink-0 rounded-sm border border-control bg-surface px-2.5 text-small font-medium text-ink hover:bg-hover"
          >
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3" noValidate>
          {error ? (
            <div
              role="alert"
              data-testid="custom-error"
              className="rounded-sm border border-fail-line bg-fail-tint px-3 py-2 text-small leading-5 text-fail"
            >
              {error}
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2">
            <JsonField
              id="custom-current"
              label="current.json"
              value={currentText}
              onChange={setCurrentText}
              onFile={loadInto(setCurrentText)}
              rows={7}
              placeholder='{ "schema_version": 1, "diagram_type": "architecture", "components": [], "connections": [] }'
              inputRef={firstFieldRef}
            />
            <JsonField
              id="custom-proposed"
              label="proposed.json"
              value={proposedText}
              onChange={setProposedText}
              onFile={loadInto(setProposedText)}
              rows={7}
              placeholder='{ "schema_version": 1, "diagram_type": "architecture", "components": [], "connections": [] }'
            />
            <JsonField
              id="custom-observed"
              label="observed.json"
              value={observedText}
              onChange={setObservedText}
              onFile={loadInto(setObservedText)}
              rows={7}
              placeholder='{ "schema_version": 1, "diagram_type": "architecture", "components": [], "connections": [] }'
            />
            <div className="grid gap-3">
              <JsonField
                id="custom-policy"
                label="policy.json (optional)"
                value={policyText}
                onChange={setPolicyText}
                onFile={loadInto(setPolicyText)}
                rows={3}
                placeholder='[ { "id": "...", "kind": "forbid-connection", ... } ]'
              />
              <JsonField
                id="custom-changed-files"
                label="changed-files.json (optional)"
                value={changedFilesText}
                onChange={setChangedFilesText}
                onFile={loadInto(setChangedFilesText)}
                rows={2}
                placeholder='[ "packages/cli/src/run.ts" ]'
              />
            </div>
          </div>

          <div className="flex flex-col">
            <label htmlFor="custom-title" className="text-small font-medium text-ink">
              Scenario title (optional)
            </label>
            <input
              id="custom-title"
              type="text"
              value={titleText}
              onChange={(event) => setTitleText(event.target.value)}
              placeholder="Derived from snapshot metadata when left blank"
              className="mt-1 w-full rounded-sm border border-control bg-surface px-2 py-1.5 text-small text-ink"
            />
          </div>

          <div className="mt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-sm border border-control bg-surface px-3 text-small font-medium text-ink hover:bg-hover"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-8 rounded-sm border border-inverse bg-inverse px-3 text-small font-semibold text-ink-inverse hover:bg-inverse-hover"
            >
              Evaluate scenario
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default CustomLoaderModal;
