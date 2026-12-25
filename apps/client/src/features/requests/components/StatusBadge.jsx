import { getStatusLabel, REQUEST_STATUS } from '../requestConstants.js';

const STATUS_CLASS = {
  [REQUEST_STATUS.OPEN]: 'status-open',
  [REQUEST_STATUS.FULFILLED]: 'status-fulfilled',
  [REQUEST_STATUS.CLOSED]: 'status-closed',
};

/** Text + color status indicator (never color-only). */
export function StatusBadge({ status }) {
  const statusClass = STATUS_CLASS[status] || 'status-closed';
  return <span className={`status-badge ${statusClass}`}>{getStatusLabel(status)}</span>;
}
