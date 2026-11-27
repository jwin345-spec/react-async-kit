import { afterEach, describe, expect, it } from 'vitest';
import { createLocalStorage, createMemoryStorage } from '../src';

afterEach(() => {
  localStorage.clear();
});

describe('createMemoryStorage', () => {
  it('stores, reads and removes values', () => {
    const storage = createMemoryStorage({ a: '1' });
    expect(storage.getItem('a')).toBe('1');
    storage.setItem('b', '2');
    expect(storage.getItem('b')).toBe('2');
    storage.removeItem('a');
    expect(storage.getItem('a')).toBeNull();
  });
});

describe('createLocalStorage', () => {
  it('namespaces keys in window.localStorage', () => {
    const storage = createLocalStorage({ prefix: 'app:' });
    storage.setItem('op', 'x');
    expect(localStorage.getItem('app:op')).toBe('x');
    expect(storage.getItem('op')).toBe('x');
    storage.removeItem('op');
    expect(localStorage.getItem('app:op')).toBeNull();
  });

  it('falls back to memory when the backing storage throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    } as unknown as Storage;
    const storage = createLocalStorage({ storage: broken });
    expect(() => {
      storage.setItem('op', 'x');
    }).not.toThrow();
    expect(storage.getItem('op')).toBe('x');
  });
});
