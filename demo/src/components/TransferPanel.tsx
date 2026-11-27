import { useId, useState } from 'react';
import { usePersistentOperation } from 'react-async-kit';
import { checkTransfer, submitTransfer, type Receipt } from '../fakeServer';
import { StatusBadge } from './StatusBadge';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function TransferPanel() {
  const amountId = useId();
  const [amount, setAmount] = useState('250');
  const transfer = usePersistentOperation<number, string, Receipt>({
    key: 'demo-transfer',
    submit: (value, { signal }) => submitTransfer(value, signal),
    check: (ref, { signal }) => checkTransfer(ref, signal),
    poll: { intervalMs: 1500, backoff: { maxDelayMs: 10_000 }, maxConsecutiveErrors: 8 },
  });

  const label =
    transfer.phase === 'submitting'
      ? 'Submitting'
      : transfer.phase === 'confirming'
        ? 'Confirming'
        : undefined;

  return (
    <section className="card" aria-labelledby="transfer-title">
      <header className="card-header">
        <h2 id="transfer-title">Transfer (survives a reload)</h2>
        <StatusBadge status={transfer.status} subject="Transfer" label={label} />
      </header>
      <p className="hint">
        Submit a transfer, then <strong>reload the page</strong> while it is confirming. The
        operation id was written to localStorage, so the new page picks up polling where the old one
        stopped instead of losing track of it.
      </p>

      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          void transfer.start(Number(amount));
        }}
      >
        <label htmlFor={amountId}>Amount</label>
        <input
          id={amountId}
          inputMode="numeric"
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
          }}
        />
        <button type="submit" disabled={transfer.status === 'pending'}>
          Send
        </button>
        <button
          type="button"
          onClick={transfer.cancel}
          disabled={transfer.status !== 'pending'}
          title="Stops tracking locally. It cannot undo a submission the server accepted."
        >
          Stop tracking
        </button>
        <button type="button" onClick={transfer.reset}>
          Clear
        </button>
        <button
          type="button"
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload page
        </button>
      </form>

      <dl className="facts">
        <dt>Operation id</dt>
        <dd>
          <code>{transfer.ref ?? '—'}</code>
        </dd>
        <dt>Restored from storage</dt>
        <dd>{transfer.resumed ? 'Yes: resumed after reload' : 'No'}</dd>
        {transfer.status === 'success' && (
          <>
            <dt>Receipt</dt>
            <dd>
              {transfer.data.amount} confirmed in block {transfer.data.block}
            </dd>
          </>
        )}
        {transfer.status === 'error' && (
          <>
            <dt>Error</dt>
            <dd className="error-text">{describeError(transfer.error)}</dd>
          </>
        )}
      </dl>
    </section>
  );
}
