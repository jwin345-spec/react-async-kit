import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useLatest } from './internal/useLatest';
import type { OperationState } from './state';
import {
  createOperationStore,
  type OperationContext,
  type OperationStore,
  type RetryPolicy,
  type RunResult,
} from './store';

export interface OperationActions {
  /** Aborts the run in flight and moves to `cancelled`. */
  cancel: () => void;
  /** Aborts the run in flight and returns to `idle`. */
  reset: () => void;
}

/** Subscribes to a store created with `createOperationStore`. */
export function useOperation<TData>(
  store: OperationStore<TData>,
): OperationState<TData> & OperationActions {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const cancel = useCallback(() => {
    store.cancel();
  }, [store]);
  return { ...state, cancel, reset: store.reset };
}

export type AsyncFunction<TInput, TData> = (
  input: TInput,
  context: OperationContext,
) => Promise<TData>;

export interface AsyncOperationOptions<TData> extends RetryPolicy {
  /**
   * Share state through an external store instead of keeping it local to this component. Every
   * component using the same store sees the same state, and a run started from any of them
   * supersedes runs started from the others.
   */
  store?: OperationStore<TData>;
  /**
   * Abort the run in flight when this component unmounts. Defaults to `true` for local state and
   * `false` when a shared `store` is passed (other subscribers may still care about the result).
   */
  cancelOnUnmount?: boolean;
}

export type AsyncOperation<TInput, TData> = OperationState<TData> &
  OperationActions & {
    /** Starts a run with `input`. Never rejects; resolves with the outcome. */
    run: (input: TInput) => Promise<RunResult<TData>>;
  };

/**
 * Runs `fn` on demand and tracks it through `idle → pending → success | error | cancelled`.
 *
 * - Calling `run` again aborts the previous call and ignores its result, even if `fn` ignores
 *   the abort signal, so a slow early response can never overwrite a newer one.
 * - Errors marked retryable are retried with exponential backoff (see `retry`).
 * - The run in flight is aborted on unmount, which also makes StrictMode's
 *   mount → unmount → mount sequence behave: the first run is aborted and discarded.
 * - `fn` and the retry options are read at call time, so inline functions are fine.
 */
export function useAsyncOperation<TInput = void, TData = unknown>(
  fn: AsyncFunction<TInput, TData>,
  options: AsyncOperationOptions<TData> = {},
): AsyncOperation<TInput, TData> {
  const [localStore] = useState(() => createOperationStore<TData>());
  const store = options.store ?? localStore;
  const cancelOnUnmount = options.cancelOnUnmount ?? options.store === undefined;
  const latest = useLatest({ fn, retry: options.retry, isRetryable: options.isRetryable });

  const operation = useOperation(store);

  const run = useCallback(
    (input: TInput) => {
      const { fn: currentFn, retry, isRetryable } = latest.current;
      const policy: RetryPolicy = {};
      if (retry !== undefined) policy.retry = retry;
      if (isRetryable !== undefined) policy.isRetryable = isRetryable;
      return store.run((context) => currentFn(input, context), policy);
    },
    [store, latest],
  );

  useEffect(() => {
    if (!cancelOnUnmount) return undefined;
    return () => {
      store.cancel();
    };
  }, [store, cancelOnUnmount]);

  return { ...operation, run };
}
