// ==========================================================
// Core: assignments (Orders/{AIL-…}/Assignments/{AS-…})
// One record per lawyer per order. Besides who, role, tasks and fee:
//   status    assigned (new) → in_progress → submitted (result waiting for
//             AI Law's approval) → done; revision (sent back, open again);
//             cancelled
//   dueAt     the lawyer's deadline (or none)
//   priority  normal | high | urgent
//   payout    { status: unpaid | paid, paidAt, reference }: the lawyer's fee
//   history   [{ at, event, note, by }]: the assignment's whole story, kept
//             inside it. Events: assigned, opened, uploaded, submitted,
//             delivered, approved, revision, deadline, paid, cancelled
// ==========================================================

import { ApiError, FieldValue, iso, now } from './app.js';

export const PRIORITIES = ['normal', 'high', 'urgent'];
export const OPEN_STATUSES = ['assigned', 'in_progress', 'revision', 'submitted'];
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

export function addHistory(ref, event, note = '', by = '') {
  return ref.update({
    history: FieldValue.arrayUnion({ at: now(), event, note: String(note || '').slice(0, 2000), by: String(by || '') }),
  });
}

// Oldest first
export function historyOf(assignment) {
  return (Array.isArray(assignment.history) ? assignment.history : [])
    .map((h) => ({ at: iso(h.at), event: h.event, note: h.note || '', by: h.by || '' }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

// "2026-12-05" → the end of that Tbilisi day; '' or null → no deadline
export function dueDate(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (!DAY_TEXT.test(String(value))) throw new ApiError('INVALID_DEADLINE');
  return new Date(value + 'T23:59:59+04:00');
}

export const priorityOf = (value) => (PRIORITIES.includes(value) ? value : 'normal');

export const payoutOf = (a) => ({
  status: a.payout?.status === 'paid' ? 'paid' : 'unpaid',
  paidAt: iso(a.payout?.paidAt),
  reference: a.payout?.reference || '',
});
