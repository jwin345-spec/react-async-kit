import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { resetVisibility } from './helpers';

// Vitest runs without globals, so Testing Library cannot register its automatic cleanup.
afterEach(() => {
  cleanup();
  localStorage.clear();
  resetVisibility();
});
