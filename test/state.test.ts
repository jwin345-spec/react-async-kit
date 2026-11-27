import { describe, expect, it } from 'vitest';
import { IDLE_STATE, transition, type OperationState } from '../src';

const pending: OperationState<string> = transition<string>(IDLE_STATE, { type: 'start', at: 10 });

describe('transition', () => {
  it('moves idle → pending → success', () => {
    expect(pending).toMatchObject({ status: 'pending', attempt: 1, startedAt: 10 });
    const done = transition(pending, { type: 'resolve', data: 'ok', at: 20 });
    expect(done).toEqual({
      status: 'success',
      data: 'ok',
      error: undefined,
      attempt: 1,
      startedAt: 10,
      settledAt: 20,
    });
  });

  it('keeps the previous data while a new run is pending and after it fails', () => {
    const done = transition(pending, { type: 'resolve', data: 'first', at: 20 });
    const again = transition(done, { type: 'start', at: 30 });
    expect(again).toMatchObject({ status: 'pending', data: 'first', attempt: 1 });
    const failed = transition(again, { type: 'reject', error: 'boom', at: 40 });
    expect(failed).toMatchObject({ status: 'error', data: 'first', error: 'boom' });
  });

  it('records the attempt and last error on retry', () => {
    const retrying = transition(pending, { type: 'retry', attempt: 2, error: 'flaky' });
    expect(retrying).toMatchObject({ status: 'pending', attempt: 2, error: 'flaky' });
  });

  it('returns the same object for transitions that are invalid in the current state', () => {
    const done = transition(pending, { type: 'resolve', data: 'ok', at: 20 });
    expect(transition(done, { type: 'resolve', data: 'late', at: 30 })).toBe(done);
    expect(transition(done, { type: 'reject', error: 'late', at: 30 })).toBe(done);
    expect(transition(done, { type: 'cancel', at: 30 })).toBe(done);
    expect(transition(IDLE_STATE, { type: 'cancel', at: 30 })).toBe(IDLE_STATE);
    expect(transition(IDLE_STATE, { type: 'reset' })).toBe(IDLE_STATE);
  });

  it('cancels only a pending operation and resets from anywhere', () => {
    const cancelled = transition(pending, { type: 'cancel', at: 15 });
    expect(cancelled).toMatchObject({ status: 'cancelled', settledAt: 15 });
    expect(transition(cancelled, { type: 'reset' })).toBe(IDLE_STATE);
  });
});
