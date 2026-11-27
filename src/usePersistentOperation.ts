import { useCallback, useEffect, useRef, useState } from 'react';
import { createAbortError } from './errors';
import { useLatest } from './internal/useLatest';
import { throwIfAborted } from './internal/timing';
import {
  INTERRUPTED_MESSAGE,
  readRecord,
  serializeError,
  stateFromRecord,
  writeRecord,
  type PersistedOperation,
} from './persistence';
import { pollUntil, type PollOptions } from './poll';
import type { OperationState } from './state';
import { createLocalStorage, type StorageAdapter } from './storage';
import { createOperationStore, type OperationContext, type RunResult } from './store';
import { useOperation } from './useAsyncOperation';

export type CheckResult<TData> =
  | { readonly status: 'pending' }
  | { readonly status: 'success'; readonly data: TData }
  | { readonly status: 'error'; readonly error: unknown };

export interface PersistentOperationOptions<TInput, TRef, TData> {
  /** Storage key. Read once on mount; remount (e.g. with a React `key`) to switch operations. */
  key: string;
  /**
   * Starts the operation on the server and resolves with a JSON-serializable handle (an id, a
   * transaction hash). Never retried automatically: re-sending a submission could duplicate it.
   */
  submit: (input: TInput, context: OperationContext) => Promise<TRef>;
  /**
   * Asks the server where `ref` stands. *Return* `{ status: 'error' }` when the operation itself
   * failed; *throw* when the check could not be made (network down) and should be retried with
   * backoff.
   */
  check: (ref: TRef, context: { signal: AbortSignal }) => Promise<CheckResult<TData>>;
  /** Defaults to `createLocalStorage()`. Read once on mount. */
  storage?: StorageAdapter;
  /** Polling for `check`. Defaults: 1000 ms interval, give up after 10 consecutive failed checks. */
  poll?: PollOptions;
}

export type PersistentPhase = 'submitting' | 'confirming';

export type PersistentOperation<TInput, TRef, TData> = OperationState<TData> & {
  /** Server handle once `submit` resolved (also restored from storage). */
  readonly ref: TRef | undefined;
  /** While pending: whether we are waiting for `submit` or polling `check`. */
  readonly phase: PersistentPhase | undefined;
  /** `true` when the current operation was restored from storage rather than started here. */
  readonly resumed: boolean;
  /** Submits and tracks to completion. While already pending, returns the in-flight promise. */
  start: (input: TInput) => Promise<RunResult<TData>>;
  /**
   * Stops tracking and forgets the stored operation. This cannot undo work the server has
   * already accepted.
   */
  cancel: () => void;
  /** Like `cancel`, but returns to `idle`. */
  reset: () => void;
};

let defaultStorage: StorageAdapter | undefined;
function getDefaultStorage(): StorageAdapter {
  defaultStorage ??= createLocalStorage();
  return defaultStorage;
}

const DEFAULT_POLL: PollOptions = { intervalMs: 1000, maxConsecutiveErrors: 10 };

/**
 * `useAsyncOperation` for operations that outlive the page: "transaction submitted, then the user
 * refreshed". The operation's identity is written to storage at each step, and on mount a stored
 * operation that was still being confirmed is resumed by polling `check(ref)`, without calling
 * `submit` again.
 */
export function usePersistentOperation<TInput, TRef, TData>(
  options: PersistentOperationOptions<TInput, TRef, TData>,
): PersistentOperation<TInput, TRef, TData> {
  const [setup] = useState(() => {
    const storage = options.storage ?? getDefaultStorage();
    const record = readRecord<TRef, TData>(storage, options.key);
    const initialState = stateFromRecord(record, Date.now());
    const store = createOperationStore<TData>(initialState ? { initialState } : {});
    const ref = record && 'ref' in record && record.ref !== null ? record.ref : undefined;
    return { key: options.key, storage, store, record, ref };
  });
  const { key, storage, store } = setup;

  const latest = useLatest({
    submit: options.submit,
    check: options.check,
    poll: options.poll,
  });

  const [ref, setRef] = useState<TRef | undefined>(setup.ref);
  const [resumed, setResumed] = useState(setup.record?.phase === 'confirming');
  const inFlight = useRef<Promise<RunResult<TData>> | null>(null);
  const operation = useOperation(store);

  const write = useCallback(
    (record: PersistedOperation<TRef, TData>) => {
      writeRecord(storage, key, record);
    },
    [storage, key],
  );

  /** Polls `check(ref)` until a final outcome; throws the operation's error on failure. */
  const confirm = useCallback(
    async (handle: TRef, signal: AbortSignal): Promise<TData> => {
      const outcome = await pollUntil<Exclude<CheckResult<TData>, { status: 'pending' }>>(
        async (loopSignal) => {
          const result = await latest.current.check(handle, { signal: loopSignal });
          return result.status === 'pending' ? { done: false } : { done: true, value: result };
        },
        { ...DEFAULT_POLL, ...latest.current.poll, signal },
      );
      if (outcome.status === 'error') throw outcome.error;
      return outcome.data;
    },
    [latest],
  );

  const persistOutcome = useCallback(
    (result: RunResult<TData>, handle: TRef | undefined, startedAt: number) => {
      // Cancelled runs (superseded, user cancel, unmount) leave storage alone: a user cancel
      // clears it explicitly, and an unmount must keep it so the next mount can resume.
      if (result.status === 'cancelled') return;
      const settledAt = Date.now();
      if (result.status === 'success' && handle !== undefined) {
        write({ v: 1, phase: 'success', startedAt, settledAt, ref: handle, data: result.data });
      } else if (result.status === 'error') {
        const error = serializeError(result.error);
        write({ v: 1, phase: 'error', startedAt, settledAt, ref: handle ?? null, error });
      }
    },
    [write],
  );

  const track = useCallback((promise: Promise<RunResult<TData>>) => {
    inFlight.current = promise;
    void promise.finally(() => {
      if (inFlight.current === promise) inFlight.current = null;
    });
    return promise;
  }, []);

  const resumeFrom = useCallback(
    (handle: TRef, startedAt: number) =>
      track(
        store
          .run(({ signal }) => confirm(handle, signal), { retry: 0 })
          .then((result) => {
            persistOutcome(result, handle, startedAt);
            return result;
          }),
      ),
    [store, confirm, persistOutcome, track],
  );

  const start = useCallback(
    (input: TInput): Promise<RunResult<TData>> => {
      if (inFlight.current && store.getSnapshot().status === 'pending') return inFlight.current;
      const startedAt = Date.now();
      let handle: TRef | undefined;
      setRef(undefined);
      setResumed(false);
      write({ v: 1, phase: 'submitting', startedAt });
      return track(
        store
          .run(
            async (context) => {
              const acknowledged = await latest.current.submit(input, context);
              throwIfAborted(context.signal);
              handle = acknowledged;
              write({ v: 1, phase: 'confirming', startedAt, ref: acknowledged });
              setRef(acknowledged);
              return confirm(acknowledged, context.signal);
            },
            { retry: 0 },
          )
          .then((result) => {
            persistOutcome(result, handle, startedAt);
            return result;
          }),
      );
    },
    [store, latest, write, confirm, persistOutcome, track],
  );

  useEffect(() => {
    const record = readRecord<TRef, TData>(storage, key);
    if (record?.phase === 'confirming') {
      void resumeFrom(record.ref, record.startedAt);
    } else if (record?.phase === 'submitting') {
      write({
        v: 1,
        phase: 'error',
        startedAt: record.startedAt,
        settledAt: Date.now(),
        ref: null,
        error: { name: 'InterruptedOperationError', message: INTERRUPTED_MESSAGE },
      });
    }
    // Unmount (or StrictMode's simulated unmount) stops polling but keeps the stored record.
    return () => {
      store.cancel(createAbortError('Unmounted.'));
    };
  }, [storage, key, store, resumeFrom, write]);

  const cancel = useCallback(() => {
    store.cancel();
    storage.removeItem(key);
  }, [store, storage, key]);

  const reset = useCallback(() => {
    store.reset();
    storage.removeItem(key);
    setRef(undefined);
    setResumed(false);
  }, [store, storage, key]);

  const phase: PersistentPhase | undefined =
    operation.status === 'pending' ? (ref === undefined ? 'submitting' : 'confirming') : undefined;

  return { ...operation, ref, phase, resumed, start, cancel, reset };
}
