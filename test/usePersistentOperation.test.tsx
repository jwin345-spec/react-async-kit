import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  InterruptedOperationError,
  createLocalStorage,
  createMemoryStorage,
  usePersistentOperation,
  type CheckResult,
  type PersistentOperationOptions,
  type RunResult,
  type StorageAdapter,
} from '../src';
import { deferred, flush } from './helpers';

interface Receipt {
  block: number;
}
type Options = PersistentOperationOptions<number, string, Receipt>;

const KEY = 'transfer';
const pending: CheckResult<Receipt> = { status: 'pending' };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function stored(storage: StorageAdapter): Record<string, unknown> | null {
  const raw = storage.getItem(KEY);
  return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
}

/** Renders the hook as a "page". Unmount + mount again with the same storage = a refresh. */
function mountPage(storage: StorageAdapter, overrides: Partial<Options> = {}) {
  const submit = vi.fn<Options['submit']>(() => Promise.resolve('tx-1'));
  const check = vi.fn<Options['check']>(() => Promise.resolve(pending));
  const options: Options = { key: KEY, storage, submit, check, poll: { intervalMs: 1000 } };
  const page = renderHook(() => usePersistentOperation({ ...options, ...overrides }));
  return { ...page, submit, check };
}

describe('usePersistentOperation', () => {
  it('persists each step: submitting → confirming(ref) → success(data)', async () => {
    const storage = createMemoryStorage();
    const ack = deferred<string>();
    const check = vi
      .fn<Options['check']>()
      .mockResolvedValueOnce(pending)
      .mockResolvedValue({ status: 'success', data: { block: 7 } });
    const { result } = mountPage(storage, { submit: () => ack.promise, check });

    act(() => {
      void result.current.start(5);
    });
    expect(result.current).toMatchObject({
      status: 'pending',
      phase: 'submitting',
      ref: undefined,
    });
    expect(stored(storage)).toMatchObject({ v: 1, phase: 'submitting' });

    await act(async () => {
      ack.resolve('tx-1');
      await flush();
    });
    expect(result.current).toMatchObject({ phase: 'confirming', ref: 'tx-1', resumed: false });
    expect(stored(storage)).toMatchObject({ phase: 'confirming', ref: 'tx-1' });
    expect(check).toHaveBeenCalledWith('tx-1', expect.anything());

    await advance(1000);
    expect(result.current).toMatchObject({
      status: 'success',
      data: { block: 7 },
      phase: undefined,
    });
    expect(stored(storage)).toMatchObject({ phase: 'success', ref: 'tx-1', data: { block: 7 } });
  });

  it('resumes polling a still-pending operation after a refresh, without resubmitting', async () => {
    const storage = createMemoryStorage();

    // Page 1: submit, server acknowledges, confirmation still pending... then the user refreshes.
    const first = mountPage(storage);
    await act(async () => {
      void first.result.current.start(5);
      await flush();
    });
    expect(first.check).toHaveBeenCalledTimes(1);
    const firstSignal = first.check.mock.calls[0]![1].signal;
    first.unmount();
    expect(firstSignal.aborted).toBe(true);
    expect(stored(storage)).toMatchObject({ phase: 'confirming', ref: 'tx-1' });

    // Page 2: a fresh mount reading the same storage.
    const check = vi
      .fn<Options['check']>()
      .mockResolvedValueOnce(pending)
      .mockResolvedValue({ status: 'success', data: { block: 9 } });
    const second = mountPage(storage, { check });
    expect(second.result.current).toMatchObject({
      status: 'pending',
      phase: 'confirming',
      ref: 'tx-1',
      resumed: true,
    });

    await flush();
    expect(check).toHaveBeenCalledWith('tx-1', expect.anything());
    await advance(1000);
    expect(second.result.current).toMatchObject({ status: 'success', data: { block: 9 } });
    expect(second.submit).not.toHaveBeenCalled();
    expect(first.submit).toHaveBeenCalledTimes(1);
    expect(stored(storage)).toMatchObject({ phase: 'success', data: { block: 9 } });
  });

  it('shows a settled outcome after a refresh without polling again', async () => {
    const storage = createMemoryStorage();
    const first = mountPage(storage, {
      check: () => Promise.resolve({ status: 'success', data: { block: 3 } }),
    });
    await act(async () => {
      await first.result.current.start(1);
    });
    first.unmount();

    const second = mountPage(storage);
    await flush();
    expect(second.result.current).toMatchObject({ status: 'success', data: { block: 3 } });
    expect(second.check).not.toHaveBeenCalled();
  });

  it('reports an interrupted submission instead of guessing or resubmitting', async () => {
    const storage = createMemoryStorage();
    const first = mountPage(storage, { submit: () => deferred<string>().promise });
    act(() => {
      void first.result.current.start(1);
    });
    first.unmount(); // closed before the server acknowledged

    const second = mountPage(storage);
    expect(second.result.current.status).toBe('error');
    expect(second.result.current.error).toBeInstanceOf(InterruptedOperationError);
    await flush();
    expect(second.submit).not.toHaveBeenCalled();
    expect(stored(storage)).toMatchObject({
      phase: 'error',
      error: { name: 'InterruptedOperationError' },
    });

    // And it stays an error across further refreshes.
    second.unmount();
    const third = mountPage(storage);
    expect(third.result.current.error).toBeInstanceOf(InterruptedOperationError);
  });

  it('persists a failed operation and restores the error after a refresh', async () => {
    const storage = createMemoryStorage();
    const first = mountPage(storage, {
      check: () => Promise.resolve({ status: 'error', error: new Error('reverted') }),
    });
    let outcome!: RunResult<Receipt>;
    await act(async () => {
      outcome = await first.result.current.start(1);
    });
    expect(outcome.status).toBe('error');
    expect(first.result.current).toMatchObject({ status: 'error', ref: 'tx-1' });
    first.unmount();

    const second = mountPage(storage);
    expect(second.result.current.status).toBe('error');
    expect((second.result.current.error as Error).message).toBe('reverted');
  });

  it('records a rejected submission as an error with no ref', async () => {
    const storage = createMemoryStorage();
    const { result } = mountPage(storage, {
      submit: () => Promise.reject(new Error('insufficient funds')),
    });
    await act(async () => {
      await result.current.start(1);
    });
    expect(result.current).toMatchObject({ status: 'error', ref: undefined });
    expect(stored(storage)).toMatchObject({ phase: 'error', ref: null });
  });

  it('retries a check that throws, with backoff, until it gets an answer', async () => {
    const storage = createMemoryStorage();
    const check = vi
      .fn<Options['check']>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ status: 'success', data: { block: 1 } });
    const { result } = mountPage(storage, { check });
    await act(async () => {
      void result.current.start(1);
      await flush();
    });
    expect(check).toHaveBeenCalledTimes(1);
    await advance(2000); // first backoff: 2 × interval
    expect(check).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('pending');
    await advance(4000);
    expect(check).toHaveBeenCalledTimes(3);
    expect(result.current.status).toBe('success');
  });

  it('cancel() stops polling and forgets the operation', async () => {
    const storage = createMemoryStorage();
    const first = mountPage(storage);
    await act(async () => {
      void first.result.current.start(1);
      await flush();
    });
    act(() => {
      first.result.current.cancel();
    });
    expect(first.result.current.status).toBe('cancelled');
    expect(storage.getItem(KEY)).toBeNull();
    await advance(10_000);
    expect(first.check).toHaveBeenCalledTimes(1);
    first.unmount();

    const second = mountPage(storage);
    await flush();
    expect(second.result.current.status).toBe('idle');
    expect(second.check).not.toHaveBeenCalled();
  });

  it('ignores repeated start() calls while an operation is pending', async () => {
    const storage = createMemoryStorage();
    const { result, submit } = mountPage(storage);
    let a!: Promise<RunResult<Receipt>>;
    let b!: Promise<RunResult<Receipt>>;
    act(() => {
      a = result.current.start(1);
      b = result.current.start(1);
    });
    expect(b).toBe(a);
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('resumes exactly once under StrictMode double mounting', async () => {
    const storage = createMemoryStorage();
    storage.setItem(KEY, JSON.stringify({ v: 1, phase: 'confirming', startedAt: 1, ref: 'tx-9' }));
    const answers = [deferred<CheckResult<Receipt>>(), deferred<CheckResult<Receipt>>()];
    let calls = 0;
    const check = vi.fn<Options['check']>(() => answers[calls++]!.promise);

    const { result } = renderHook(
      () =>
        usePersistentOperation<number, string, Receipt>({
          key: KEY,
          storage,
          check,
          submit: vi.fn(),
        }),
      { wrapper: StrictMode },
    );
    expect(check).toHaveBeenCalledTimes(2);
    expect(check.mock.calls[0]![1].signal.aborted).toBe(true);
    expect(check.mock.calls[1]![1].signal.aborted).toBe(false);

    await act(async () => {
      answers[0]!.resolve({ status: 'error', error: new Error('stale') });
      await flush();
    });
    expect(result.current.status).toBe('pending');

    await act(async () => {
      answers[1]!.resolve({ status: 'success', data: { block: 2 } });
      await flush();
    });
    expect(result.current).toMatchObject({ status: 'success', data: { block: 2 } });
    expect(stored(storage)).toMatchObject({ phase: 'success', ref: 'tx-9' });
  });

  it('discards a corrupt record', () => {
    const storage = createMemoryStorage({ [KEY]: '{not json' });
    const { result } = mountPage(storage);
    expect(result.current.status).toBe('idle');
    expect(storage.getItem(KEY)).toBeNull();
  });

  it('works with the localStorage adapter', async () => {
    const storage = createLocalStorage({ prefix: 'test:' });
    const { result } = mountPage(storage);
    await act(async () => {
      void result.current.start(1);
      await flush();
    });
    expect(JSON.parse(localStorage.getItem('test:transfer') ?? 'null')).toMatchObject({
      phase: 'confirming',
      ref: 'tx-1',
    });
  });
});
