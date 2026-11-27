import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StatusBadge } from '../../demo/src/components/StatusBadge';

describe('demo StatusBadge', () => {
  it('is a polite, atomic live region whose text names the subject and status', () => {
    const { rerender } = render(<StatusBadge status="pending" subject="Transfer" />);
    const badge = screen.getByRole('status');
    expect(badge.getAttribute('aria-live')).toBe('polite');
    expect(badge.getAttribute('aria-atomic')).toBe('true');
    expect(badge.textContent).toBe('Transfer: Pending');

    rerender(<StatusBadge status="error" subject="Transfer" />);
    // Same element, new text: this is what makes screen readers announce the change.
    expect(screen.getByRole('status')).toBe(badge);
    expect(badge.textContent).toBe('Transfer: Failed');
  });

  it('accepts a more specific label', () => {
    render(<StatusBadge status="pending" subject="Transfer" label="Confirming" />);
    expect(screen.getByRole('status').textContent).toBe('Transfer: Confirming');
  });
});
