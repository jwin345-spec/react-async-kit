import { act } from '@testing-library/react';

export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Flushes pending microtasks (promise callbacks) inside act(). */
export async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

let visibility: DocumentVisibilityState = 'visible';

/** Overrides document.visibilityState for the current test and fires visibilitychange. */
export function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Removes the override installed by setVisibility (restores jsdom's own getter). */
export function resetVisibility(): void {
  visibility = 'visible';
  Reflect.deleteProperty(document, 'visibilityState');
}
