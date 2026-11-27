import { useId, useState } from 'react';
import { createOperationStore, useAsyncOperation, useOperation } from 'react-async-kit';
import { search } from '../fakeServer';
import { StatusBadge } from './StatusBadge';

/** Shared between the search panel and the header indicator, with no props or context. */
export const searchStore = createOperationStore<string[]>();

interface LogEntry {
  id: number;
  query: string;
  outcome: string;
}

let nextLogId = 0;

export function SearchPanel() {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const [log, setLog] = useState<LogEntry[]>([]);
  const results = useAsyncOperation((q: string, { signal }) => search(q, signal), {
    store: searchStore,
    retry: { retries: 2, baseDelayMs: 300 },
  });

  const onChange = (value: string) => {
    setQuery(value);
    void results.run(value).then((outcome) => {
      const text =
        outcome.status === 'cancelled'
          ? 'superseded: response discarded'
          : outcome.status === 'success'
            ? `applied (${outcome.data.length} results)`
            : 'failed after retries';
      setLog((entries) =>
        [{ id: nextLogId++, query: value, outcome: text }, ...entries].slice(0, 8),
      );
    });
  };

  return (
    <section className="card" aria-labelledby="search-title">
      <header className="card-header">
        <h2 id="search-title">Search (out-of-order responses)</h2>
        <StatusBadge
          status={results.status}
          subject="Search"
          label={
            results.status === 'pending' && results.attempt > 1
              ? `Retrying (attempt ${results.attempt})`
              : undefined
          }
        />
      </header>
      <p className="hint">
        Type quickly. Each request takes a random 150–1600 ms and fails 30% of the time, so
        responses arrive out of order. Only the latest query can update the results; failures are
        retried with backoff.
      </p>
      <div className="row">
        <label htmlFor={inputId}>Query</label>
        <input
          id={inputId}
          value={query}
          placeholder="try: a, al, alp"
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      </div>
      <p>
        Results: <strong>{results.data?.join(', ') ?? '—'}</strong>
      </p>
      <h3>Responses</h3>
      <ol className="log">
        {log.map((entry) => (
          <li key={entry.id}>
            <code>{JSON.stringify(entry.query)}</code> {entry.outcome}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Lives in the page header; reads the same store as SearchPanel. */
export function SearchActivity() {
  const { status } = useOperation(searchStore);
  return <StatusBadge status={status} subject="Search" />;
}
