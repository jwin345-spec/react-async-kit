/**
 * The operation state machine.
 *
 *            start            resolve
 *   idle ──────────▶ pending ─────────▶ success
 *    ▲                │  ▲ │  reject
 *    │ reset          │  └─┘─────────▶ error
 *    │                │ retry
 *    └── (any) ◀──────┴──────────────▶ cancelled
 *                       cancel
 *
 * `start` is accepted from every state (a new run replaces whatever came before). `retry`,
 * `resolve`, `reject` and `cancel` are only accepted while pending; anywhere else they are
 * ignored and the *same state object* is returned, so subscribers are not notified.
 */

export type OperationStatus = 'idle' | 'pending' | 'success' | 'error' | 'cancelled';

export interface IdleState {
  readonly status: 'idle';
  readonly data: undefined;
  readonly error: undefined;
  readonly attempt: 0;
  readonly startedAt: null;
  readonly settledAt: null;
}

export interface PendingState<TData> {
  readonly status: 'pending';
  /** Data from the previous successful run, kept so the UI does not flash empty. */
  readonly data: TData | undefined;
  /** While retrying: the error from the previous attempt. Otherwise `undefined`. */
  readonly error: unknown;
  /** 1-based attempt number of the call currently in flight. */
  readonly attempt: number;
  readonly startedAt: number;
  readonly settledAt: null;
}

export interface SuccessState<TData> {
  readonly status: 'success';
  readonly data: TData;
  readonly error: undefined;
  readonly attempt: number;
  readonly startedAt: number;
  readonly settledAt: number;
}

export interface ErrorState<TData> {
  readonly status: 'error';
  readonly data: TData | undefined;
  readonly error: unknown;
  readonly attempt: number;
  readonly startedAt: number;
  readonly settledAt: number;
}

export interface CancelledState<TData> {
  readonly status: 'cancelled';
  readonly data: TData | undefined;
  readonly error: undefined;
  readonly attempt: number;
  readonly startedAt: number;
  readonly settledAt: number;
}

export type OperationState<TData> =
  IdleState | PendingState<TData> | SuccessState<TData> | ErrorState<TData> | CancelledState<TData>;

export type OperationEvent<TData> =
  | { readonly type: 'start'; readonly at: number }
  | { readonly type: 'retry'; readonly attempt: number; readonly error: unknown }
  | { readonly type: 'resolve'; readonly data: TData; readonly at: number }
  | { readonly type: 'reject'; readonly error: unknown; readonly at: number }
  | { readonly type: 'cancel'; readonly at: number }
  | { readonly type: 'reset' };

export const IDLE_STATE: IdleState = Object.freeze({
  status: 'idle',
  data: undefined,
  error: undefined,
  attempt: 0,
  startedAt: null,
  settledAt: null,
});

/** Pure transition function. Unknown or invalid transitions return `state` unchanged. */
export function transition<TData>(
  state: OperationState<TData>,
  event: OperationEvent<TData>,
): OperationState<TData> {
  switch (event.type) {
    case 'start':
      return {
        status: 'pending',
        data: state.data,
        error: undefined,
        attempt: 1,
        startedAt: event.at,
        settledAt: null,
      };
    case 'reset':
      return state.status === 'idle' ? state : IDLE_STATE;
    case 'retry':
    case 'resolve':
    case 'reject':
    case 'cancel':
      if (state.status !== 'pending') return state;
      return settlePending(state, event);
  }
}

function settlePending<TData>(
  state: PendingState<TData>,
  event: Exclude<OperationEvent<TData>, { type: 'start' } | { type: 'reset' }>,
): OperationState<TData> {
  switch (event.type) {
    case 'retry':
      return { ...state, attempt: event.attempt, error: event.error };
    case 'resolve':
      return {
        status: 'success',
        data: event.data,
        error: undefined,
        attempt: state.attempt,
        startedAt: state.startedAt,
        settledAt: event.at,
      };
    case 'reject':
      return {
        status: 'error',
        data: state.data,
        error: event.error,
        attempt: state.attempt,
        startedAt: state.startedAt,
        settledAt: event.at,
      };
    case 'cancel':
      return {
        status: 'cancelled',
        data: state.data,
        error: undefined,
        attempt: state.attempt,
        startedAt: state.startedAt,
        settledAt: event.at,
      };
  }
}
