# react-async-kit

[![CI](https://github.com/jwin345-spec/react-async-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/jwin345-spec/react-async-kit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

React hooks for long-running async operations whose state has to stay consistent across
re-renders, page refreshes and interrupted sessions. Small, dependency-free (React is a peer
dependency), written in TypeScript.

- **`useAsyncOperation`**: an explicit state machine (`idle → pending → success | error`, plus
  `cancelled`) with `AbortController` cancellation, stale-response protection and retry with
  backoff.
- **`usePersistentOperation`**: writes the operation's identity to storage, so after a refresh the
  page resumes confirming a still-pending operation instead of forgetting it.
- **`usePolling`**: non-overlapping polling that pauses while the tab is hidden and backs off
  exponentially on errors.
- **`createOperationStore`**: a tiny external store (read with `useSyncExternalStore`) so several
  components can share one operation without prop drilling.

## Why

The usual way to load or submit something in React is a `useEffect` with a `fetch` and two or
three `useState` calls. It works in the demo and fails in a handful of predictable ways:

| Bug                                      | What happens                                                                                                                                                                           |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Out-of-order responses**               | The user types `a`, then `ab`. The request for `a` is slower and lands last, so the screen shows results for `a` under an input that says `ab`.                                        |
| **Updates after the user moved on**      | A request finishes after the component unmounted or the user navigated away, and its result is applied anyway, or its error shows up somewhere unrelated.                              |
| **Impossible state combinations**        | `isLoading`, `error` and `data` are separate booleans/values, so "loading with an error from last time" or "success with no data" are representable and eventually rendered.           |
| **StrictMode double effects**            | In development React mounts, unmounts and remounts every component. An effect without cleanup fires its request twice and both responses race.                                         |
| **Transient failures are final**         | A single 503 or dropped connection becomes a permanent error, or the retry is a hand-rolled `setTimeout` that nobody cancels.                                                          |
| **Refresh loses an in-flight operation** | The user submits a payment or a transaction and refreshes while it is confirming. The app has no idea anything is in flight, so it shows a blank form and invites a second submission. |
| **Polling hidden tabs**                  | A dashboard left open in a background tab polls every second all day.                                                                                                                  |

Each hook in this library exists to remove one or more of those. The patterns come from working
on wallet-connection and transaction flows, where "the user refreshed while the transaction was
pending" is an everyday case rather than an edge case.

## Install

```sh
npm install react-async-kit
```

Requires React 18 or 19. Ships ESM and CommonJS builds with type declarations. The bundle is
marked `"use client"` for React Server Components frameworks.

## `useAsyncOperation`

```tsx
import { RetryableError, useAsyncOperation } from 'react-async-kit';

function SearchBox() {
  const search = useAsyncOperation(
    async (query: string, { signal }) => {
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal });
      if (res.status >= 500) throw new RetryableError(`HTTP ${res.status}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as string[];
    },
    { retry: { retries: 2, baseDelayMs: 300 } },
  );

  return (
    <>
      <input onChange={(e) => void search.run(e.target.value)} />
      {search.status === 'pending' && <Spinner />}
      {search.status === 'error' && <ErrorText error={search.error} />}
      <Results items={search.data ?? []} />
    </>
  );
}
```

Signature: `useAsyncOperation<TInput, TData>(fn, options?)` where
`fn(input: TInput, context: { signal: AbortSignal; attempt: number }) => Promise<TData>`.

It returns the current state plus actions:

| Field                    | Description                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `status`                 | `'idle' \| 'pending' \| 'success' \| 'error' \| 'cancelled'`                                                                       |
| `data`                   | Result of the latest successful run. Kept while a new run is pending, so the UI does not flash.                                    |
| `error`                  | The failure (in `error`), or the previous attempt's error while retrying (in `pending`).                                           |
| `attempt`                | 1-based attempt number; greater than 1 while retrying.                                                                             |
| `startedAt`, `settledAt` | Timestamps (`Date.now()`), `null` when not applicable.                                                                             |
| `run(input)`             | Starts a run. Resolves with `{ status: 'success', data } \| { status: 'error', error } \| { status: 'cancelled' }`. Never rejects. |
| `cancel()`               | Aborts the run in flight and moves to `cancelled`. No-op when nothing is pending.                                                  |
| `reset()`                | Aborts and returns to `idle`.                                                                                                      |

The state is a discriminated union, so `if (op.status === 'success')` narrows `op.data` to
`TData`.

Behaviour:

- **Latest call wins.** `run` aborts the previous call's signal _and_ remembers which run is
  current, so a late result from an older call is discarded even if your function ignores the
  signal. Late rejections are discarded too.
- **Retries are opt-in and explicit.** Only errors the predicate accepts are retried. By default
  that is any error with `retryable: true` (`RetryableError`, or your own class with that
  property); aborts never are. Pass `isRetryable: (error, attempt) => boolean` to change it.
  `retry` takes a count (`retry: 3`) or
  `{ retries, baseDelayMs = 500, factor = 2, maxDelayMs = 30_000, jitter = false }`. The delay
  after the n-th failed attempt is `min(maxDelayMs, baseDelayMs * factor ** (n - 1))`.
  Cancelling during a backoff delay stops the retry loop.
- **Unmount cancels.** The run in flight is aborted on unmount. Under StrictMode, a run started
  from a mount effect is therefore started, aborted and started again; only the second one can
  update state. `run` is referentially stable, so `useEffect(() => { run(x) }, [run, x])` is
  safe.
- **Fresh closures.** `fn` and the retry options are read when `run` is called, so inline
  functions do not cause stale closures or re-subscriptions.

Options: `retry`, `isRetryable`, `store` (see below) and `cancelOnUnmount` (default `true`, or
`false` when a shared `store` is passed).

## `createOperationStore` and `useOperation`

When a header indicator, a form and a toast all care about the same operation, keep its state in
a store instead of passing props through every layer:

```tsx
import { createOperationStore, useAsyncOperation, useOperation } from 'react-async-kit';

export const saveProfileOp = createOperationStore<Profile>();

function SaveButton({ profile }: { profile: Profile }) {
  const save = useAsyncOperation((p: Profile, { signal }) => api.saveProfile(p, signal), {
    store: saveProfileOp,
  });
  return (
    <button disabled={save.status === 'pending'} onClick={() => void save.run(profile)}>
      Save
    </button>
  );
}

function HeaderStatus() {
  const { status } = useOperation(saveProfileOp); // no props, no context provider
  return status === 'pending' ? <span>Saving…</span> : null;
}
```

There is exactly one "current run" per store, so stale-response protection holds across every
component that uses it: a run started from one component supersedes a run started from another.
A store passed to `useAsyncOperation` is not cancelled when one consumer unmounts.

The store also works outside React:

```ts
const store = createOperationStore<number>({ retry: 2 });
const unsubscribe = store.subscribe(() => console.log(store.getSnapshot().status));
const result = await store.run(({ signal, attempt }) => fetchCount(signal));
store.cancel();
store.reset();
```

`transition(state, event)`, the pure state-machine function the store is built on, is exported
too. Invalid transitions (for example `resolve` when nothing is pending) return the _same_ state
object, so subscribers are not notified and React does not re-render.

## `usePersistentOperation`

For operations that outlive the page: submit a transfer, get back an id, then poll until the
server says it is confirmed or failed.

```tsx
import { usePersistentOperation } from 'react-async-kit';

function TransferForm() {
  const transfer = usePersistentOperation<TransferInput, string, Receipt>({
    key: 'transfer',
    submit: (input, { signal }) => api.submitTransfer(input, signal), // resolves with an id
    check: async (id, { signal }) => {
      const tx = await api.getTransfer(id, signal);
      if (tx.state === 'confirmed') return { status: 'success', data: tx.receipt };
      if (tx.state === 'failed') return { status: 'error', error: new Error(tx.reason) };
      return { status: 'pending' };
    },
    poll: { intervalMs: 2000 },
  });

  if (transfer.phase === 'confirming') {
    return (
      <p>
        Waiting for confirmation of {transfer.ref}…{transfer.resumed && ' (resumed)'}
      </p>
    );
  }
  // ...
}
```

Returns everything `useAsyncOperation` does, plus:

| Field          | Description                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start(input)` | Submits and tracks to completion. While an operation is pending it returns the in-flight promise instead of submitting again (double-click safe). |
| `ref`          | The handle `submit` resolved with, also restored from storage.                                                                                    |
| `phase`        | While pending: `'submitting'` (waiting for `submit`) or `'confirming'` (polling `check`).                                                         |
| `resumed`      | `true` when the current operation was restored from storage after a reload.                                                                       |
| `cancel()`     | Stops tracking and deletes the stored record. It cannot undo work the server already accepted.                                                    |
| `reset()`      | Like `cancel()`, but returns to `idle`.                                                                                                           |

`check` distinguishes two kinds of failure on purpose: _return_ `{ status: 'error' }` when the
operation itself failed; _throw_ when the check could not be made (network down, 502). Thrown
errors are retried with backoff, up to `poll.maxConsecutiveErrors` (default 10) in a row.
`submit` is never retried automatically, because re-sending a submission could duplicate it.

### Persistence and resume design

The hook writes a small versioned JSON record under `key` at every step:

```text
start()          submit resolves          check: success / error
   │                    │                          │
   ▼                    ▼                          ▼
{ phase: 'submitting' } → { phase: 'confirming', ref } → { phase: 'success', ref, data }
                                                     └→ { phase: 'error', ref, error: { name, message } }
```

On mount, the record decides what happens:

| Stored phase | On mount                                                                                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| none         | `idle`.                                                                                                                                                                                                 |
| `confirming` | First render is already `pending` (no idle flash); polling `check(ref)` resumes in an effect. `submit` is not called.                                                                                   |
| `success`    | Renders the stored result. No network calls.                                                                                                                                                            |
| `error`      | Renders the stored error (as an `Error` with the original name and message).                                                                                                                            |
| `submitting` | The page went away _before_ the server acknowledged. Whether the server received the request is unknown, so the hook reports an `InterruptedOperationError` instead of guessing, and does not resubmit. |

Some details that matter for correctness:

- **Unmount is not cancel.** Unmounting (a refresh, navigation, or StrictMode's simulated
  unmount) aborts polling but leaves the record in place so the next mount resumes. Only an
  explicit `cancel()` or `reset()` deletes it.
- **Superseded or cancelled runs never write.** Writes happen only for the current run, checked
  after every `await`, so a stale poll cannot overwrite a newer outcome in storage.
- **Storage is synchronous** (the Web Storage shape: `getItem` / `setItem` / `removeItem`). That
  is what lets the first render already show the resumed operation. Two adapters are included:
  `createLocalStorage({ prefix?, storage? })` (the default; falls back to memory if
  `localStorage` is unavailable or throws, e.g. quota exceeded or blocked storage) and
  `createMemoryStorage()` (tests, or state that should survive remounts but not reloads).
  `window.sessionStorage` also satisfies the interface.
- `ref` and `data` must be JSON-serializable. If a record cannot be written, the key is removed
  rather than left stale.

## `usePolling`

```tsx
import { usePolling } from 'react-async-kit';

function BuildStatus({ id }: { id: string }) {
  const build = usePolling(({ signal }) => api.getBuild(id, signal), {
    intervalMs: 2000,
    until: (b) => b.state === 'passed' || b.state === 'failed', // stop when final
    backoff: { factor: 2, maxDelayMs: 30_000 },
  });
  return (
    <p>
      {build.data?.state ?? 'loading'} {build.isPaused && '(paused while tab is hidden)'}
    </p>
  );
}
```

- Checks never overlap: the next interval starts after the previous check settles.
- After `n` consecutive failures the delay is `min(maxDelayMs, intervalMs * factor ** n)`; one
  success resets it. `maxConsecutiveErrors` (default `Infinity`) stops the loop.
- With `pauseWhenHidden` (default `true`) no checks run while `document.visibilityState` is
  `hidden`, and one runs immediately when the tab becomes visible again.
- `enabled: false` stops the loop; changing `intervalMs` or backoff options restarts it. The
  in-flight check is aborted on unmount or restart and its result discarded.

Returns `{ data, error, isPolling, isPaused, consecutiveErrors, updatedAt }`.

The loop itself is exported as `pollUntil(check, { signal, ...options })` for use outside React.

## Demo

```sh
npm install
npm run demo        # http://127.0.0.1:5173
```

The demo simulates a slow, unreliable server entirely in the browser (its "database" lives in
`localStorage`, so it survives reloads like a real backend would):

- **Transfer**: submit a transfer, then reload the page while it says _Confirming_. The new page
  shows the same operation id, marks it as resumed, and keeps polling until the simulated server
  confirms or rejects it (about 8 to 14 seconds; 25% are rejected). Status checks fail 25% of the
  time to show backoff.
- **Search**: type quickly. Requests take a random 150 to 1600 ms and fail 30% of the time; the log
  shows responses that arrived late being discarded and failures being retried. The header badge
  reads the same `createOperationStore` as the panel.
- **Server queue**: polled every 2 s; switch tabs to see it pause.

Status badges are `role="status"` live regions with text labels, so changes are announced by
screen readers and never conveyed by colour alone. The demo runs under `StrictMode`.

`npm run build:demo` produces a static build in `demo/dist`.

## Development

```sh
npm test            # Vitest + Testing Library on jsdom
npm run lint        # ESLint (type-aware, react-hooks) + Prettier check
npm run typecheck
npm run build       # tsup: ESM + CJS + type declarations
```

The tests cover the cases this library exists for: out-of-order responses (including functions
that ignore the abort signal), cancellation, StrictMode double mounting, resume after a
simulated refresh (unmount, then mount again with the same storage), interrupted submissions,
visibility pausing, and backoff timings with fake timers.

## Limitations

- **One tab.** Two tabs using the same key each resume and poll independently, and the last
  write wins. There is no cross-tab coordination (`storage` events, `BroadcastChannel`, locks).
- **Synchronous storage only.** IndexedDB or other async storage would need an adapter that
  loads before render; that is not provided.
- **SSR.** On the server there is no `localStorage`, so a server render shows `idle` while the
  client's first render may show a resumed operation. Render persistent operations client-side
  only (or accept the hydration mismatch warning).
- **`key` and `storage` are read once** per mount. To switch to a different operation, give the
  component a different React `key`.
- **The submission window.** If the page closes between sending `submit` and receiving its
  response, the hook can only report that the outcome is unknown. Closing that gap needs server
  support, e.g. a client-generated idempotency key you can pass to `submit` and look up later.
- **No request deduplication or caching.** This is not a data-fetching cache; for cached server
  state across many components, use a library such as TanStack Query and keep this for
  operations with a lifecycle.
- Version 0.1. The API may still change before 1.0.

## License

[MIT](./LICENSE)
