import type { OperationStatus } from 'react-async-kit';

const LABELS: Record<OperationStatus, string> = {
  idle: 'Idle',
  pending: 'Pending',
  success: 'Succeeded',
  error: 'Failed',
  cancelled: 'Cancelled',
};

interface StatusBadgeProps {
  status: OperationStatus;
  /** What the status refers to, e.g. "Transfer". Included in the announcement. */
  subject: string;
  /** Overrides the default label, e.g. "Confirming". */
  label?: string | undefined;
}

/**
 * Shows an operation's status as text plus colour (never colour alone). The element is a polite
 * live region, so screen readers announce changes ("Transfer: Confirming") without the user
 * having to move focus.
 */
export function StatusBadge({ status, subject, label }: StatusBadgeProps) {
  const text = label ?? LABELS[status];
  return (
    <span className="badge" data-status={status} role="status" aria-live="polite" aria-atomic>
      <span className="visually-hidden">{subject}: </span>
      <span className="badge-dot" aria-hidden="true" />
      {text}
    </span>
  );
}
