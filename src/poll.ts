import { computeBackoffDelay, type BackoffOptions } from './backoff';
import { isDocumentHidden, sleep, throwIfAborted, waitUntilVisible } from './internal/timing';

export type PollStep<T> = { readonly done: true; readonly value: T } | { readonly done: false };

export interface PollOptions {
  /** Delay between successful checks, in milliseconds. Default `1000`. */
  intervalMs?: number;
  /**
   * Growth applied to the delay after consecutive *failed* checks. The base delay is
   * `intervalMs`, so with the default factor of 2 the delays after 1, 2, 3 failures are
   * 2×, 4×, 8× the interval, capped at `maxDelayMs` (default 30 s).
   */
  backoff?: Omit<BackoffOptions, 'baseDelayMs'>;
  /** Give up after this many consecutive failed checks. Default `Infinity`. */
  maxConsecutiveErrors?: number;
  /** Do not issue checks while `document.visibilityState === 'hidden'`. Default `true`. */
  pauseWhenHidden?: boolean;
  /** Return `false` to stop immediately on an error instead of backing off. Default: all errors are retried. */
  isRetryable?: (error: unknown) => boolean;
}

export interface PollLoopOptions extends PollOptions {
  signal: AbortSignal;
  onPausedChange?: (paused: boolean) => void;
  onError?: (error: unknown, consecutiveErrors: number) => void;
}

/**
 * Calls `check` until it reports `done`, one call at a time (never overlapping), then resolves
 * with the value. Rejects with the abort reason when `signal` aborts, or with the last error when
 * an error is not retryable or `maxConsecutiveErrors` is reached.
 *
 * Framework-agnostic; `usePolling` and `usePersistentOperation` are thin wrappers around it.
 */
export async function pollUntil<T>(
  check: (signal: AbortSignal) => Promise<PollStep<T>>,
  options: PollLoopOptions,
): Promise<T> {
  const {
    signal,
    intervalMs = 1000,
    backoff = {},
    maxConsecutiveErrors = Infinity,
    pauseWhenHidden = true,
    isRetryable = () => true,
    onPausedChange,
    onError,
  } = options;

  let consecutiveErrors = 0;
  for (;;) {
    throwIfAborted(signal);
    if (pauseWhenHidden && isDocumentHidden()) {
      onPausedChange?.(true);
      try {
        await waitUntilVisible(signal);
      } finally {
        onPausedChange?.(false);
      }
    }

    let delay = intervalMs;
    try {
      const step = await check(signal);
      throwIfAborted(signal);
      if (step.done) return step.value;
      consecutiveErrors = 0;
    } catch (error) {
      throwIfAborted(signal);
      consecutiveErrors += 1;
      onError?.(error, consecutiveErrors);
      if (!isRetryable(error) || consecutiveErrors >= maxConsecutiveErrors) throw error;
      delay = computeBackoffDelay(consecutiveErrors + 1, { ...backoff, baseDelayMs: intervalMs });
    }
    await sleep(delay, signal);
  }
}
