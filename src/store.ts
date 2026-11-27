import { computeBackoffDelay, resolveRetry, type RetryOptions } from './backoff';
import { createAbortError, isRetryableError } from './errors';
import { sleep } from './internal/timing';
import { IDLE_STATE, transition, type OperationEvent, type OperationState } from './state';

export interface OperationContext {
  /** Aborted when the run is cancelled, superseded by a newer run, or its owner unmounts. */
  readonly signal: AbortSignal;
  /** 1-based attempt number; greater than 1 on retries. */
  readonly attempt: number;
}

export type OperationTask<TData> = (context: OperationContext) => Promise<TData>;

export type RunResult<TData> =
  | { readonly status: 'success'; readonly data: TData }
  | { readonly status: 'error'; readonly error: unknown }
  /** Cancelled explicitly, superseded by a newer run, or aborted on unmount. */
  | { readonly status: 'cancelled' };

export interface RetryPolicy {
  /** Retry count shorthand or full backoff options. Default: no retries. */
  retry?: RetryOptions | number;
  /** Decides whether a failed attempt is retried. Default: {@link isRetryableError}. */
  isRetryable?: (error: unknown, attempt: number) => boolean;
}

export interface OperationStoreOptions<TData> extends RetryPolicy {
  initialState?: OperationState<TData>;
  /** Clock used for `startedAt` / `settledAt`. Injectable for tests. */
  now?: () => number;
}

export interface OperationStore<TData> {
  getSnapshot: () => OperationState<TData>;
  subscribe: (listener: () => void) => () => void;
  /**
   * Starts a run. Any run already in flight is aborted and its eventual result discarded, so
   * results can never arrive out of order. The returned promise never rejects.
   */
  run: (task: OperationTask<TData>, policy?: RetryPolicy) => Promise<RunResult<TData>>;
  /** Aborts the run in flight (if any) and moves to `cancelled`. No-op when nothing is pending. */
  cancel: (reason?: unknown) => void;
  /** Aborts any run in flight and returns to `idle`. */
  reset: () => void;
}

interface ActiveRun {
  readonly id: number;
  readonly controller: AbortController;
}

/**
 * A tiny external store holding one operation's state. Read it from React with
 * `useOperation(store)` or pass it to `useAsyncOperation(fn, { store })`; every subscriber sees
 * the same state, and stale-response protection applies across all of them because there is
 * exactly one "current run" per store.
 */
export function createOperationStore<TData>(
  options: OperationStoreOptions<TData> = {},
): OperationStore<TData> {
  const now = options.now ?? Date.now;
  const listeners = new Set<() => void>();
  let state: OperationState<TData> = options.initialState ?? IDLE_STATE;
  let active: ActiveRun | null = null;
  let nextRunId = 0;

  const dispatch = (event: OperationEvent<TData>) => {
    const next = transition(state, event);
    if (next === state) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const abortActive = (reason: unknown) => {
    if (!active) return false;
    active.controller.abort(reason);
    active = null;
    return true;
  };

  const run: OperationStore<TData>['run'] = async (task, policy = {}) => {
    abortActive(createAbortError('Superseded by a newer run.'));
    const self: ActiveRun = { id: ++nextRunId, controller: new AbortController() };
    active = self;
    const { signal } = self.controller;
    const isCurrent = () => active?.id === self.id && !signal.aborted;

    const retry = resolveRetry(policy.retry ?? options.retry);
    const isRetryable = policy.isRetryable ?? options.isRetryable ?? isRetryableError;

    dispatch({ type: 'start', at: now() });

    for (let attempt = 1; ; attempt += 1) {
      try {
        const data = await task({ signal, attempt });
        if (!isCurrent()) return { status: 'cancelled' };
        active = null;
        dispatch({ type: 'resolve', data, at: now() });
        return { status: 'success', data };
      } catch (error) {
        if (!isCurrent()) return { status: 'cancelled' };
        if (attempt <= retry.retries && isRetryable(error, attempt)) {
          dispatch({ type: 'retry', attempt: attempt + 1, error });
          try {
            await sleep(computeBackoffDelay(attempt, retry), signal);
          } catch {
            return { status: 'cancelled' };
          }
          continue;
        }
        active = null;
        dispatch({ type: 'reject', error, at: now() });
        return { status: 'error', error };
      }
    }
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    run,
    cancel: (reason) => {
      if (abortActive(reason ?? createAbortError('Cancelled.'))) {
        dispatch({ type: 'cancel', at: now() });
      }
    },
    reset: () => {
      abortActive(createAbortError('Reset.'));
      dispatch({ type: 'reset' });
    },
  };
}
