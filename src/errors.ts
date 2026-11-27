/**
 * Throw (or reject with) a `RetryableError` to tell the retry logic that an attempt failed for a
 * transient reason and may be repeated. Any error with `retryable: true` is treated the same way,
 * so your own error classes do not have to extend this one.
 */
export class RetryableError extends Error {
  readonly retryable = true;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'RetryableError';
  }
}

/**
 * Reported by `usePersistentOperation` when storage shows a submission was started but the page
 * went away before the server acknowledged it. The outcome on the server is unknown, so the hook
 * refuses to guess (and refuses to submit again on its own).
 */
export class InterruptedOperationError extends Error {
  constructor(message = 'The operation was interrupted before it was acknowledged.') {
    super(message);
    this.name = 'InterruptedOperationError';
  }
}

/** Default retry predicate: `true` for errors carrying `retryable: true`, never for aborts. */
export function isRetryableError(error: unknown): boolean {
  if (isAbortError(error)) return false;
  return (
    typeof error === 'object' && error !== null && 'retryable' in error && error.retryable === true
  );
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

export function createAbortError(message = 'The operation was aborted.'): Error {
  // DOMException is available in browsers, jsdom and Node >= 17.
  return new DOMException(message, 'AbortError');
}
