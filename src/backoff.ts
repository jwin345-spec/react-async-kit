export interface BackoffOptions {
  /** Delay before the first retry, in milliseconds. Default `500`. */
  baseDelayMs?: number;
  /** Multiplier applied per additional attempt. Default `2`. */
  factor?: number;
  /** Upper bound for any single delay. Default `30_000`. */
  maxDelayMs?: number;
  /**
   * "Full jitter": pick a uniformly random delay in `[0, computed]`. Spreads out retries from many
   * clients that failed at the same moment. Default `false` so behaviour is deterministic unless
   * you opt in.
   */
  jitter?: boolean;
}

export interface RetryOptions extends BackoffOptions {
  /** Retries after the first attempt. `0` disables retrying. */
  retries: number;
}

export type ResolvedBackoff = Required<BackoffOptions>;
export type ResolvedRetry = Required<RetryOptions>;

export const DEFAULT_BACKOFF: ResolvedBackoff = Object.freeze({
  baseDelayMs: 500,
  factor: 2,
  maxDelayMs: 30_000,
  jitter: false,
});

export function resolveBackoff(options: BackoffOptions = {}): ResolvedBackoff {
  return {
    baseDelayMs: options.baseDelayMs ?? DEFAULT_BACKOFF.baseDelayMs,
    factor: options.factor ?? DEFAULT_BACKOFF.factor,
    maxDelayMs: options.maxDelayMs ?? DEFAULT_BACKOFF.maxDelayMs,
    jitter: options.jitter ?? DEFAULT_BACKOFF.jitter,
  };
}

/** Accepts a retry count shorthand (`retry: 3`) or a full options object. */
export function resolveRetry(options: RetryOptions | number | undefined): ResolvedRetry {
  if (options === undefined) return { ...DEFAULT_BACKOFF, retries: 0 };
  if (typeof options === 'number') return { ...DEFAULT_BACKOFF, retries: options };
  return { ...resolveBackoff(options), retries: options.retries };
}

/**
 * Delay to wait after the `attempt`-th failure (1-based):
 * `min(maxDelayMs, baseDelayMs * factor ** (attempt - 1))`, optionally with full jitter.
 */
export function computeBackoffDelay(
  attempt: number,
  options: BackoffOptions = {},
  random: () => number = Math.random,
): number {
  const { baseDelayMs, factor, maxDelayMs, jitter } = resolveBackoff(options);
  const exponent = Math.max(0, attempt - 1);
  const raw = Math.min(maxDelayMs, baseDelayMs * factor ** exponent);
  const capped = Number.isFinite(raw) ? raw : maxDelayMs;
  return jitter ? Math.floor(random() * capped) : capped;
}
