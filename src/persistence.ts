import { InterruptedOperationError } from './errors';
import type { OperationState } from './state';
import type { StorageAdapter } from './storage';

/**
 * What `usePersistentOperation` writes to storage under its key. Versioned so a future format
 * change can migrate or discard old records instead of misreading them.
 *
 * - `submitting`: `submit()` was called but has not resolved. If this is found on load, the page
 *   went away mid-request and the server-side outcome is unknown.
 * - `confirming`: the server acknowledged and returned `ref`; poll `check(ref)` to learn the
 *   outcome. This is the state that is resumed after a refresh.
 * - `success` / `error`: final outcome, kept so the result survives a refresh too.
 */
export type PersistedOperation<TRef, TData> =
  | { v: 1; phase: 'submitting'; startedAt: number }
  | { v: 1; phase: 'confirming'; startedAt: number; ref: TRef }
  | { v: 1; phase: 'success'; startedAt: number; settledAt: number; ref: TRef; data: TData }
  | {
      v: 1;
      phase: 'error';
      startedAt: number;
      settledAt: number;
      ref: TRef | null;
      error: SerializedError;
    };

export interface SerializedError {
  name: string;
  message: string;
}

const PHASES = new Set(['submitting', 'confirming', 'success', 'error']);

export function readRecord<TRef, TData>(
  storage: StorageAdapter,
  key: string,
): PersistedOperation<TRef, TData> | null {
  const raw = storage.getItem(key);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) return parsed as PersistedOperation<TRef, TData>;
  } catch {
    // Fall through: corrupt JSON is treated like a missing record.
  }
  storage.removeItem(key);
  return null;
}

function isRecord(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (record.v !== 1 || typeof record.phase !== 'string' || !PHASES.has(record.phase)) {
    return false;
  }
  if (typeof record.startedAt !== 'number') return false;
  if (record.phase === 'confirming' || record.phase === 'success') return 'ref' in record;
  if (record.phase === 'error') {
    const error = record.error as Partial<SerializedError> | undefined;
    return typeof error?.message === 'string' && typeof record.settledAt === 'number';
  }
  return true;
}

/** Writes a record; if it cannot be serialized or stored, removes the key instead of leaving a stale one. */
export function writeRecord<TRef, TData>(
  storage: StorageAdapter,
  key: string,
  record: PersistedOperation<TRef, TData>,
): void {
  try {
    storage.setItem(key, JSON.stringify(record));
  } catch {
    storage.removeItem(key);
  }
}

export function serializeError(error: unknown): SerializedError {
  if (error instanceof Error) return { name: error.name, message: error.message };
  return { name: 'Error', message: String(error) };
}

export function deserializeError(error: SerializedError): Error {
  if (error.name === 'InterruptedOperationError')
    return new InterruptedOperationError(error.message);
  const restored = new Error(error.message);
  restored.name = error.name;
  return restored;
}

export const INTERRUPTED_MESSAGE =
  'The page was closed or reloaded before the server acknowledged the submission. ' +
  'Its outcome is unknown; check before submitting again.';

/** Maps a stored record to the state the hook should render on its very first render. */
export function stateFromRecord<TRef, TData>(
  record: PersistedOperation<TRef, TData> | null,
  now: number,
): OperationState<TData> | undefined {
  if (!record) return undefined;
  switch (record.phase) {
    case 'confirming':
      return {
        status: 'pending',
        data: undefined,
        error: undefined,
        attempt: 1,
        startedAt: record.startedAt,
        settledAt: null,
      };
    case 'success':
      return {
        status: 'success',
        data: record.data,
        error: undefined,
        attempt: 1,
        startedAt: record.startedAt,
        settledAt: record.settledAt,
      };
    case 'error':
      return {
        status: 'error',
        data: undefined,
        error: deserializeError(record.error),
        attempt: 1,
        startedAt: record.startedAt,
        settledAt: record.settledAt,
      };
    case 'submitting':
      return {
        status: 'error',
        data: undefined,
        error: new InterruptedOperationError(INTERRUPTED_MESSAGE),
        attempt: 1,
        startedAt: record.startedAt,
        settledAt: now,
      };
  }
}
