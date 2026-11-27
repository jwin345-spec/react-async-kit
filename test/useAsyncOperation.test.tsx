import { StrictMode, useEffect } from 'react';
import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RetryableError, useAsyncOperation, type OperationContext, type RunResult } from '../src';
import { deferred, flush, type Deferred } from './helpers';

afterEach(() => {
  vi.useRealTimers();
});

/** An async function whose calls are resolved manually. It deliberately ignores the abort signal. */
function controllable<TData, TInput = void>() {
  const calls: { input: TInput; signal: AbortSignal; result: Deferred<TData> }[] = [];
  const fn = (input: TInput, { signal }: OperationContext) => {
    const result = deferred<TData>();
    calls.push({ input, signal, result });
    return result.promise;
  };
  return { fn, calls };
}

describe('useAsyncOperation', () => {
  it('walks idle → pending → success and resolves run() with the outcome', async () => {
    const { fn, calls } = controllable<string, number>();
    const { result } = renderHook(() => useAsyncOperation(fn));
    expect(result.current.status).toBe('idle');

    let outcome!: Promise<RunResult<string>>;
    act(() => {
      outcome = result.current.run(7);
    });
    expect(result.current).toMatchObject({ status: 'pending', attempt: 1 });
    expect(calls[0]!.input).toBe(7);

    await act(async () => {
      calls[0]!.result.resolve('done');
      await outcome;
    });
    expect(result.current).toMatchObject({ status: 'success', data: 'done' });
    await expect(outcome).resolves.toEqual({ status: 'success', data: 'done' });
  });

  it('moves to error without retrying errors that are not retryable', async () => {
    const fn = vi.fn(() => Promise.reject(new Error('400 Bad Request')));
    const { result } = renderHook(() => useAsyncOperation(fn, { retry: 3 }));

    let outcome!: RunResult<unknown>;
    await act(async () => {
      outcome = await result.current.run();
    });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('error');
    expect((result.current.error as Error).message).toBe('400 Bad Request');
    expect(outcome.status).toBe('error');
  });

  describe('stale-response protection', () => {
    it('ignores an older response that arrives after a newer one', async () => {
      const { fn, calls } = controllable<string, string>();
      const { result } = renderHook(() => useAsyncOperation(fn));

      let first!: Promise<RunResult<string>>;
      act(() => {
        first = result.current.run('a');
        void result.current.run('ab');
      });
      expect(calls[0]!.signal.aborted).toBe(true);
      expect(calls[1]!.signal.aborted).toBe(false);

      await act(async () => {
        calls[1]!.result.resolve('results for ab');
        await flush();
      });
      expect(result.current.data).toBe('results for ab');

      // The slow first request finally lands; fn ignored the signal, so only the run id saves us.
      await act(async () => {
        calls[0]!.result.resolve('results for a');
        await first;
      });
      expect(result.current).toMatchObject({ status: 'success', data: 'results for ab' });
      await expect(first).resolves.toEqual({ status: 'cancelled' });
    });

    it('ignores a late rejection from a superseded run', async () => {
      const { fn, calls } = controllable<string, string>();
      const { result } = renderHook(() => useAsyncOperation(fn));
      act(() => {
        void result.current.run('a');
        void result.current.run('b');
      });
      await act(async () => {
        calls[1]!.result.resolve('b');
        calls[0]!.result.reject(new Error('a failed'));
        await flush();
      });
      expect(result.current).toMatchObject({ status: 'success', data: 'b', error: undefined });
    });
  });

  describe('cancellation', () => {
    it('aborts the signal, moves to cancelled and discards the late result', async () => {
      const { fn, calls } = controllable<string>();
      const { result } = renderHook(() => useAsyncOperation(fn));

      let outcome!: Promise<RunResult<string>>;
      act(() => {
        outcome = result.current.run();
      });
      act(() => {
        result.current.cancel();
      });
      expect(calls[0]!.signal.aborted).toBe(true);
      expect(result.current.status).toBe('cancelled');

      await act(async () => {
        calls[0]!.result.resolve('too late');
        await outcome;
      });
      expect(result.current.status).toBe('cancelled');
      expect(result.current.data).toBeUndefined();
      await expect(outcome).resolves.toEqual({ status: 'cancelled' });
    });

    it('is a no-op when nothing is pending', () => {
      const { fn } = controllable<string>();
      const { result } = renderHook(() => useAsyncOperation(fn));
      const before = result.current.status;
      act(() => {
        result.current.cancel();
      });
      expect(before).toBe('idle');
      expect(result.current.status).toBe('idle');
    });

    it('aborts the run in flight on unmount', () => {
      const { fn, calls } = controllable<string>();
      const { result, unmount } = renderHook(() => useAsyncOperation(fn));
      act(() => {
        void result.current.run();
      });
      unmount();
      expect(calls[0]!.signal.aborted).toBe(true);
    });

    it('reset() aborts and returns to idle', () => {
      const { fn, calls } = controllable<string>();
      const { result } = renderHook(() => useAsyncOperation(fn));
      act(() => {
        void result.current.run();
      });
      act(() => {
        result.current.reset();
      });
      expect(calls[0]!.signal.aborted).toBe(true);
      expect(result.current.status).toBe('idle');
    });
  });

  describe('retry with backoff', () => {
    it('retries retryable errors after exponentially growing delays', async () => {
      vi.useFakeTimers();
      const fn = vi.fn((attempt: number) =>
        attempt < 3 ? Promise.reject(new RetryableError('503')) : Promise.resolve('ok'),
      );
      const { result } = renderHook(() =>
        useAsyncOperation((_input, { attempt }) => fn(attempt), {
          retry: { retries: 3, baseDelayMs: 100, factor: 2 },
        }),
      );

      act(() => {
        void result.current.run();
      });
      await flush();
      expect(fn).toHaveBeenCalledTimes(1);
      expect(result.current).toMatchObject({ status: 'pending', attempt: 2 });
      expect(result.current.error).toBeInstanceOf(RetryableError);

      await act(() => vi.advanceTimersByTimeAsync(99));
      expect(fn).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(fn).toHaveBeenCalledTimes(2);
      expect(result.current.attempt).toBe(3);

      await act(() => vi.advanceTimersByTimeAsync(199));
      expect(fn).toHaveBeenCalledTimes(2);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(fn).toHaveBeenCalledTimes(3);
      expect(result.current).toMatchObject({ status: 'success', data: 'ok', attempt: 3 });
    });

    it('gives up after the configured number of retries', async () => {
      vi.useFakeTimers();
      const fn = vi.fn(() => Promise.reject(new RetryableError('503')));
      const { result } = renderHook(() =>
        useAsyncOperation(fn, { retry: { retries: 2, baseDelayMs: 10 } }),
      );
      act(() => {
        void result.current.run();
      });
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(fn).toHaveBeenCalledTimes(3);
      expect(result.current).toMatchObject({ status: 'error', attempt: 3 });
    });

    it('stops retrying when cancelled during the backoff delay', async () => {
      vi.useFakeTimers();
      const fn = vi.fn(() => Promise.reject(new RetryableError('503')));
      const { result } = renderHook(() =>
        useAsyncOperation(fn, { retry: { retries: 5, baseDelayMs: 100 } }),
      );
      act(() => {
        void result.current.run();
      });
      await flush();
      act(() => {
        result.current.cancel();
      });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(fn).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe('cancelled');
    });

    it('honours a custom isRetryable predicate', async () => {
      vi.useFakeTimers();
      const fn = vi.fn(() => Promise.reject(new Error('ETIMEDOUT')));
      const isRetryable = vi.fn((error: unknown) => (error as Error).message === 'ETIMEDOUT');
      const { result } = renderHook(() =>
        useAsyncOperation(fn, { retry: { retries: 1, baseDelayMs: 50 }, isRetryable }),
      );
      act(() => {
        void result.current.run();
      });
      await act(() => vi.advanceTimersByTimeAsync(50));
      expect(fn).toHaveBeenCalledTimes(2);
      expect(isRetryable).toHaveBeenCalledWith(expect.any(Error), 1);
      expect(result.current.status).toBe('error');
    });
  });

  describe('StrictMode', () => {
    it('aborts the first effect-triggered run and applies only the second', async () => {
      const { fn, calls } = controllable<string, string>();

      function Loader() {
        const { run, status, data } = useAsyncOperation(fn);
        useEffect(() => {
          void run('profile');
        }, [run]);
        return <p>{`${status}:${data ?? '-'}`}</p>;
      }

      render(
        <StrictMode>
          <Loader />
        </StrictMode>,
      );

      // React mounts, simulates an unmount, and mounts again: two calls, the first aborted.
      expect(calls).toHaveLength(2);
      expect(calls[0]!.signal.aborted).toBe(true);
      expect(calls[1]!.signal.aborted).toBe(false);
      expect(screen.getByText('pending:-')).toBeTruthy();

      await act(async () => {
        calls[1]!.result.resolve('second');
        calls[0]!.result.resolve('first');
        await flush();
      });
      expect(screen.getByText('success:second')).toBeTruthy();
    });

    it('keeps run() referentially stable across renders', () => {
      const { fn } = controllable<string>();
      const { result, rerender } = renderHook(() => useAsyncOperation(fn), {
        wrapper: StrictMode,
      });
      const first = result.current.run;
      rerender();
      expect(result.current.run).toBe(first);
    });
  });

  it('always calls the latest fn passed in', async () => {
    const { result, rerender } = renderHook(
      ({ value }: { value: string }) => useAsyncOperation(() => Promise.resolve(value)),
      { initialProps: { value: 'old' } },
    );
    rerender({ value: 'new' });
    await act(async () => {
      await result.current.run();
    });
    expect(result.current.data).toBe('new');
  });
});
