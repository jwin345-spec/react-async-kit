import { usePolling } from 'react-async-kit';
import { fetchQueueDepth } from '../fakeServer';

export function QueuePanel() {
  const queue = usePolling(({ signal }) => fetchQueueDepth(signal), {
    intervalMs: 2000,
    backoff: { maxDelayMs: 16_000 },
  });

  const state = queue.isPaused
    ? 'Paused while this tab is hidden'
    : queue.consecutiveErrors > 0
      ? `Backing off after ${queue.consecutiveErrors} failed check(s)`
      : 'Polling every 2 s';

  return (
    <section className="card" aria-labelledby="queue-title">
      <header className="card-header">
        <h2 id="queue-title">Server queue (visibility-aware polling)</h2>
      </header>
      <p className="hint">
        Switch to another tab and come back: no requests are made while the page is hidden, and a
        fresh check runs as soon as it is visible again. 20% of checks fail to show the backoff.
      </p>
      <dl className="facts">
        <dt>Transfers in flight</dt>
        <dd>{queue.data ?? '—'}</dd>
        <dt>Poller</dt>
        <dd>{state}</dd>
        <dt>Last update</dt>
        <dd>{queue.updatedAt ? new Date(queue.updatedAt).toLocaleTimeString() : '—'}</dd>
      </dl>
    </section>
  );
}
