import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  createOperationStore,
  useAsyncOperation,
  useOperation,
  type OperationContext,
} from '../src';
import { deferred, flush } from './helpers';

describe('createOperationStore', () => {
  it('works without React and only notifies on real transitions', async () => {
    const store = createOperationStore<number>({ now: () => 42 });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    store.cancel(); // nothing pending: no transition, no notification
    expect(listener).not.toHaveBeenCalled();

    const result = await store.run(() => Promise.resolve(1));
    expect(result).toEqual({ status: 'success', data: 1 });
    expect(store.getSnapshot()).toMatchObject({ status: 'success', startedAt: 42, settledAt: 42 });
    expect(listener).toHaveBeenCalledTimes(2); // pending, success

    unsubscribe();
    store.reset();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().status).toBe('idle');
  });

  it('shares one operation between components without prop drilling', async () => {
    const store = createOperationStore<string>();
    const gate = deferred<string>();

    function SubmitButton() {
      const { run, status } = useAsyncOperation(() => gate.promise, { store });
      return (
        <button type="button" disabled={status === 'pending'} onClick={() => void run()}>
          submit
        </button>
      );
    }
    function HeaderBadge() {
      const { status, data } = useOperation(store);
      return <span data-testid="badge">{`${status}:${data ?? '-'}`}</span>;
    }

    render(
      <>
        <HeaderBadge />
        <SubmitButton />
      </>,
    );
    expect(screen.getByTestId('badge').textContent).toBe('idle:-');

    act(() => {
      screen.getByRole('button').click();
    });
    expect(screen.getByTestId('badge').textContent).toBe('pending:-');
    expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(true);

    await act(async () => {
      gate.resolve('0xabc');
      await flush();
    });
    expect(screen.getByTestId('badge').textContent).toBe('success:0xabc');
  });

  it('applies stale-response protection across components sharing a store', async () => {
    const store = createOperationStore<string>();
    const slow = deferred<string>();
    const fast = deferred<string>();
    const runners: Record<string, () => void> = {};

    function Runner({ name, promise }: { name: string; promise: Promise<string> }) {
      const { run } = useAsyncOperation(() => promise, { store });
      runners[name] = () => void run();
      return null;
    }
    function View() {
      return <output>{useOperation(store).data ?? '-'}</output>;
    }

    render(
      <>
        <Runner name="slow" promise={slow.promise} />
        <Runner name="fast" promise={fast.promise} />
        <View />
      </>,
    );
    act(() => {
      runners.slow!();
      runners.fast!();
    });
    await act(async () => {
      fast.resolve('fast');
      await flush();
      slow.resolve('slow');
      await flush();
    });
    expect(screen.getByRole('status').textContent).toBe('fast');
  });

  it('does not cancel a shared run when one consumer unmounts', () => {
    const store = createOperationStore<string>();
    let signal: AbortSignal | undefined;
    const fn = (context: OperationContext) => {
      signal = context.signal;
      return deferred<string>().promise;
    };
    function Starter() {
      const { run } = useAsyncOperation((_input, context) => fn(context), { store });
      return (
        <button type="button" onClick={() => void run()}>
          go
        </button>
      );
    }
    const { unmount } = render(<Starter />);
    act(() => {
      screen.getByRole('button').click();
    });
    unmount();
    expect(signal?.aborted).toBe(false);
    expect(store.getSnapshot().status).toBe('pending');
  });
});
