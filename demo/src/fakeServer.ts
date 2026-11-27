/**
 * A pretend backend that lives in the browser. Its state is kept in localStorage so it survives
 * a page reload exactly like a real server would: a transfer submitted before the reload is
 * still being processed afterwards.
 */
import { RetryableError, type CheckResult } from 'react-async-kit';

export interface Receipt {
  id: string;
  amount: number;
  block: number;
  confirmedAt: number;
}

interface ServerTransfer {
  id: string;
  amount: number;
  completesAt: number;
  outcome: 'confirmed' | 'failed';
}

const DB_KEY = 'react-async-kit-demo:server';

/** Probability that a status check fails with a (retryable) network error. */
const NETWORK_FLAKINESS = 0.25;
/** Probability that a submitted transfer eventually fails on the server. */
const FAILURE_RATE = 0.25;

function load(): Record<string, ServerTransfer> {
  try {
    return JSON.parse(localStorage.getItem(DB_KEY) ?? '{}') as Record<string, ServerTransfer>;
  } catch {
    return {};
  }
}

function save(db: Record<string, ServerTransfer>): void {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
}

function latency(signal: AbortSignal, min: number, max: number): Promise<void> {
  const ms = min + Math.random() * (max - min);
  return new Promise((resolve, reject) => {
    const aborted = () => new DOMException('Request aborted', 'AbortError');
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function submitTransfer(amount: number, signal: AbortSignal): Promise<string> {
  await latency(signal, 700, 1400);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount must be positive.');
  if (amount > 1000) throw new Error('Insufficient funds (the demo balance is 1000).');
  const id = `tx_${Math.random().toString(36).slice(2, 10)}`;
  const db = load();
  db[id] = {
    id,
    amount,
    completesAt: Date.now() + 8000 + Math.random() * 6000,
    outcome: Math.random() < FAILURE_RATE ? 'failed' : 'confirmed',
  };
  save(db);
  return id;
}

export async function checkTransfer(
  id: string,
  signal: AbortSignal,
): Promise<CheckResult<Receipt>> {
  await latency(signal, 200, 600);
  if (Math.random() < NETWORK_FLAKINESS) {
    throw new RetryableError('Network error while checking status');
  }
  const transfer = load()[id];
  if (!transfer) return { status: 'error', error: new Error(`Unknown transfer ${id}`) };
  if (Date.now() < transfer.completesAt) return { status: 'pending' };
  if (transfer.outcome === 'failed') {
    return { status: 'error', error: new Error('Rejected by the server: nonce too low.') };
  }
  return {
    status: 'success',
    data: {
      id,
      amount: transfer.amount,
      block: Math.floor(transfer.completesAt / 1000) % 1_000_000,
      confirmedAt: transfer.completesAt,
    },
  };
}

const WORDS = ['alpha', 'albatross', 'algebra', 'alpine', 'beta', 'bravo', 'binary', 'byte'];

/** Random latency, so typing quickly produces out-of-order responses. Fails 30% of the time. */
export async function search(query: string, signal: AbortSignal): Promise<string[]> {
  await latency(signal, 150, 1600);
  if (Math.random() < 0.3) throw new RetryableError('503 Service Unavailable');
  return WORDS.filter((word) => word.startsWith(query.toLowerCase()));
}

export async function fetchQueueDepth(signal: AbortSignal): Promise<number> {
  await latency(signal, 100, 300);
  if (Math.random() < 0.2) throw new Error('502 Bad Gateway');
  return Object.values(load()).filter((transfer) => transfer.completesAt > Date.now()).length;
}
