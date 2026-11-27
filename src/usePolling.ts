import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLatest } from './internal/useLatest';
import { pollUntil, type PollOptions } from './poll';

export interface UsePollingOptions<T> extends PollOptions {
  /** Polling runs only while `true`. Toggling restarts from a fresh check. Default `true`. */
  enabled?: boolean;
  /** Stop polling once this returns `true` for a result (e.g. a job reached a final state). */
  until?: (data: T) => boolean;
}

export interface PollingState<T> {
  /** Most recent successful result. Kept while later checks fail. */
  readonly data: T | undefined;
  /** Error from the most recent failed check; cleared by the next success. */
  readonly error: unknown;
  /** A loop is active (it may be paused or backing off). */
  readonly isPolling: boolean;
  /** Paused because the document is hidden. */
  readonly isPaused: boolean;
  readonly consecutiveErrors: number;
  /** `Date.now()` of the last successful check. */
  readonly updatedAt: number | null;
}

const INITIAL: PollingState<never> = {
  data: undefined,
  error: undefined,
  isPolling: false,
  isPaused: false,
  consecutiveErrors: 0,
  updatedAt: null,
};

function createStateStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (patch: Partial<T>) => {
      value = { ...value, ...patch };
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Calls `fn` every `intervalMs` while enabled. Checks never overlap; failures back off
 * exponentially and reset on the next success; checks pause while the tab is hidden and run
 * immediately when it becomes visible again. Results that arrive after the loop was stopped
 * (unmount, `enabled: false`, option change) are discarded.
 */
export function usePolling<T>(
  fn: (context: { signal: AbortSignal }) => Promise<T>,
  options: UsePollingOptions<T> = {},
): PollingState<T> {
  const {
    enabled = true,
    intervalMs = 1000,
    maxConsecutiveErrors = Infinity,
    pauseWhenHidden = true,
  } = options;
  const { factor, maxDelayMs, jitter } = options.backoff ?? {};
  const latest = useLatest({ fn, until: options.until, isRetryable: options.isRetryable });

  const [store] = useState(() => createStateStore<PollingState<T>>(INITIAL));
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);

  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const update = (patch: Partial<PollingState<T>>) => {
      if (!signal.aborted) store.set(patch);
    };

    update({ isPolling: true, isPaused: false });
    const backoff: NonNullable<PollOptions['backoff']> = {};
    if (factor !== undefined) backoff.factor = factor;
    if (maxDelayMs !== undefined) backoff.maxDelayMs = maxDelayMs;
    if (jitter !== undefined) backoff.jitter = jitter;

    pollUntil(
      async (loopSignal) => {
        const data = await latest.current.fn({ signal: loopSignal });
        if (loopSignal.aborted) return { done: false };
        update({ data, error: undefined, consecutiveErrors: 0, updatedAt: Date.now() });
        const until = latest.current.until;
        return until?.(data) === true ? { done: true, value: data } : { done: false };
      },
      {
        signal,
        intervalMs,
        backoff,
        maxConsecutiveErrors,
        pauseWhenHidden,
        isRetryable: (error) => latest.current.isRetryable?.(error) ?? true,
        onPausedChange: (isPaused) => {
          update({ isPaused });
        },
        onError: (error, consecutiveErrors) => {
          update({ error, consecutiveErrors });
        },
      },
    ).then(
      () => {
        update({ isPolling: false });
      },
      () => {
        // Error details were already recorded by onError; aborts need no state change.
        update({ isPolling: false, isPaused: false });
      },
    );

    return () => {
      controller.abort();
      store.set({ isPolling: false, isPaused: false });
    };
  }, [
    store,
    latest,
    enabled,
    intervalMs,
    maxConsecutiveErrors,
    pauseWhenHidden,
    factor,
    maxDelayMs,
    jitter,
  ]);

  return state;
}
