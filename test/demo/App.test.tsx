import { StrictMode } from 'react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../../demo/src/App';

function renderApp() {
  return render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

describe('demo App', () => {
  it('mounts all panels with idle operations', () => {
    renderApp();
    const transfer = screen.getByRole('region', { name: /transfer/i });
    expect(within(transfer).getByRole('status').textContent).toBe('Transfer: Idle');
    expect(screen.getByRole('region', { name: /search/i })).toBeTruthy();
    expect(screen.getByRole('region', { name: /server queue/i })).toBeTruthy();
  });

  it('picks up a transfer that was still confirming when the page was reloaded', () => {
    localStorage.setItem(
      'react-async-kit:demo-transfer',
      JSON.stringify({ v: 1, phase: 'confirming', startedAt: Date.now(), ref: 'tx_reloaded' }),
    );
    renderApp();
    const transfer = screen.getByRole('region', { name: /transfer/i });
    expect(within(transfer).getByRole('status').textContent).toBe('Transfer: Confirming');
    expect(within(transfer).getByText('tx_reloaded')).toBeTruthy();
    expect(within(transfer).getByText(/resumed after reload/i)).toBeTruthy();
  });
});
