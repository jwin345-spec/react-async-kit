import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePolling } from '../src';
import { deferred, flush, setVisibility } from './helpers';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('usePolling', () => {
  it('checks immediately, then once per interval', async () => {
    let n = 0;
    const fn = vi.fn(() => Promise.resolve(++n));
    const { result } = renderHook(() => usePolling(fn, { intervalMs: 1000 }));

    await flush();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ data: 1, isPolling: true, consecutiveErrors: 0 });

    await advance(999);
    expect(fn).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(result.current.data).toBe(2);
  });

  it('never overlaps checks: the interval starts after the previous check settles', async () => {
    const gate = deferred<string>();
    const fn = vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValue('next');
    renderHook(() => usePolling(fn, { intervalMs: 100 }));

    await advance(5000);
    expect(fn).toHaveBeenCalledTimes(1);

    await act(async () => {
      gate.resolve('first');
      await flush();
    });
    await advance(99);
    expect(fn).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('backs off exponentially after consecutive failures and resets on success', async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('502'))
      .mockRejectedValueOnce(new Error('502'))
      .mockRejectedValueOnce(new Error('502'))
      .mockResolvedValue('ok');
    const { result } = renderHook(() =>
      usePolling(fn, { intervalMs: 1000, backoff: { factor: 2, maxDelayMs: 60_000 } }),
    );

    await flush();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(result.current.consecutiveErrors).toBe(1);

    // Delays after 1, 2, 3 failures: 2 s, 4 s, 8 s.
    await advance(1999);
    expect(fn).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(result.current.consecutiveErrors).toBe(2);

    await advance(3999);
    expect(fn).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(fn).toHaveBeenCalledTimes(3);

    await advance(7999);
    expect(fn).toHaveBeenCalledTimes(3);
    await advance(1);
    expect(fn).toHaveBeenCalledTimes(4);
    expect(result.current).toMatchObject({ data: 'ok', error: undefined, consecutiveErrors: 0 });

    // Back to the normal interval.
    await advance(1000);
    expect(fn).toHaveBeenCalledTimes(5);
  });

  it('caps the backoff delay at maxDelayMs', async () => {
    const fn = vi.fn(() => Promise.reject(new Error('down')));
    renderHook(() => usePolling(fn, { intervalMs: 1000, backoff: { maxDelayMs: 3000 } }));
    await flush();
    await advance(2000); // 2 s after the first failure
    await advance(3000); // capped (would be 4 s)
    await advance(3000); // capped (would be 8 s)
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it('stops after maxConsecutiveErrors and keeps the last error', async () => {
    const fn = vi.fn(() => Promise.reject(new Error('down')));
    const { result } = renderHook(() =>
      usePolling(fn, { intervalMs: 100, maxConsecutiveErrors: 2 }),
    );
    await advance(10_000);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(result.current.isPolling).toBe(false);
    expect((result.current.error as Error).message).toBe('down');
  });

  describe('visibility', () => {
    it('pauses while the document is hidden and checks immediately when visible again', async () => {
      const fn = vi.fn(() => Promise.resolve('tick'));
      const { result } = renderHook(() => usePolling(fn, { intervalMs: 1000 }));
      await flush();
      expect(fn).toHaveBeenCalledTimes(1);

      act(() => {
        setVisibility('hidden');
      });
      await advance(60_000);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(result.current.isPaused).toBe(true);

      act(() => {
        setVisibility('visible');
      });
      await flush();
      expect(fn).toHaveBeenCalledTimes(2);
      expect(result.current.isPaused).toBe(false);
    });

    it('does not start checking while mounted in a hidden tab', async () => {
      setVisibility('hidden');
      const fn = vi.fn(() => Promise.resolve('tick'));
      const { result } = renderHook(() => usePolling(fn, { intervalMs: 1000 }));
      await advance(5000);
      expect(fn).not.toHaveBeenCalled();
      expect(result.current).toMatchObject({ isPolling: true, isPaused: true });
    });

    it('keeps polling in the background when pauseWhenHidden is false', async () => {
      setVisibility('hidden');
      const fn = vi.fn(() => Promise.resolve('tick'));
      renderHook(() => usePolling(fn, { intervalMs: 1000, pauseWhenHidden: false }));
      await advance(3000);
      expect(fn).toHaveBeenCalledTimes(4);
    });
  });

  it('stops once `until` is satisfied', async () => {
    const statuses = ['queued', 'running', 'done'];
    const fn = vi.fn(() => Promise.resolve(statuses.shift() ?? 'done'));
    const { result } = renderHook(() =>
      usePolling(fn, { intervalMs: 100, until: (status) => status === 'done' }),
    );
    await advance(10_000);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(result.current).toMatchObject({ data: 'done', isPolling: false });
  });

  it('does nothing while disabled and starts when enabled', async () => {
    const fn = vi.fn(() => Promise.resolve(1));
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => usePolling(fn, { intervalMs: 100, enabled }),
      { initialProps: { enabled: false } },
    );
    await advance(1000);
    expect(fn).not.toHaveBeenCalled();
    expect(result.current.isPolling).toBe(false);

    rerender({ enabled: true });
    await flush();
    expect(fn).toHaveBeenCalledTimes(1);

    rerender({ enabled: false });
    await advance(1000);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(result.current.isPolling).toBe(false);
  });

  it('aborts the in-flight check on unmount and discards its result', async () => {
    const gate = deferred<string>();
    let signal: AbortSignal | undefined;
    const fn = vi.fn((context: { signal: AbortSignal }) => {
      signal = context.signal;
      return gate.promise;
    });
    const { result, unmount } = renderHook(() => usePolling(fn, { intervalMs: 100 }));
    await flush();
    const before = result.current;
    unmount();
    expect(signal?.aborted).toBe(true);
    gate.resolve('late');
    await advance(1000);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(before.data).toBeUndefined();
  });
});
