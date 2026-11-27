import { describe, expect, it } from 'vitest';
import { RetryableError, computeBackoffDelay, isRetryableError } from '../src';

describe('computeBackoffDelay', () => {
  it('grows exponentially from the base delay', () => {
    const options = { baseDelayMs: 100, factor: 2, maxDelayMs: 10_000 };
    expect([1, 2, 3, 4].map((n) => computeBackoffDelay(n, options))).toEqual([100, 200, 400, 800]);
  });

  it('is capped at maxDelayMs, including for huge attempt numbers', () => {
    const options = { baseDelayMs: 100, maxDelayMs: 1000 };
    expect(computeBackoffDelay(5, options)).toBe(1000);
    expect(computeBackoffDelay(10_000, options)).toBe(1000);
  });

  it('applies full jitter within [0, computed)', () => {
    const options = { baseDelayMs: 100, jitter: true };
    expect(computeBackoffDelay(3, options, () => 0)).toBe(0);
    expect(computeBackoffDelay(3, options, () => 0.5)).toBe(200);
    expect(computeBackoffDelay(3, options, () => 0.999)).toBeLessThan(400);
  });
});

describe('isRetryableError', () => {
  it('accepts RetryableError and any error flagged retryable', () => {
    expect(isRetryableError(new RetryableError('503'))).toBe(true);
    expect(isRetryableError(Object.assign(new Error('x'), { retryable: true }))).toBe(true);
  });

  it('rejects plain errors, non-errors and aborts', () => {
    expect(isRetryableError(new Error('400'))).toBe(false);
    expect(isRetryableError('retryable')).toBe(false);
    expect(isRetryableError(null)).toBe(false);
    const abort = Object.assign(new DOMException('stop', 'AbortError'), { retryable: true });
    expect(isRetryableError(abort)).toBe(false);
  });
});
