import { Assignment, AssignmentStatus } from '../../../core/models/lawyer';

// Shared by the Workspace pages

// The four filters of the Assignments page, and how each status reads
export type AssignmentFilter = 'all' | 'new' | 'in_progress' | 'revision' | 'completed';

export const FILTERS: { key: AssignmentFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'new', label: 'New' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'revision', label: 'Revision requested' },
  { key: 'completed', label: 'Completed' },
];

const STATUS_LABELS: Record<AssignmentStatus, string> = {
  assigned: 'New',
  in_progress: 'In progress',
  submitted: 'Submitted',
  revision: 'Revision requested',
  done: 'Completed',
};

export const statusLabel = (status: AssignmentStatus) => STATUS_LABELS[status] ?? status;

// Submitted work waiting for approval counts as in progress
export function inFilter(a: Assignment, filter: AssignmentFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'new') return a.status === 'assigned';
  if (filter === 'in_progress') return a.status === 'in_progress' || a.status === 'submitted';
  if (filter === 'revision') return a.status === 'revision';
  return a.status === 'done';
}

export const isOpen = (a: Assignment) => a.status !== 'done';

// Past its deadline and still open
export const isLate = (a: Assignment) => isOpen(a) && !!a.dueAt && Date.parse(a.dueAt) < Date.now();

// Due within the given number of days (late ones included)
export const dueWithin = (a: Assignment, days: number) =>
  isOpen(a) && !!a.dueAt && Date.parse(a.dueAt) < Date.now() + days * 86_400_000;

// Open first (late, then by deadline), finished last (newest first)
export function byUrgency(x: Assignment, y: Assignment): number {
  if (isOpen(x) !== isOpen(y)) return isOpen(x) ? -1 : 1;
  if (!isOpen(x)) return y.completedAt.localeCompare(x.completedAt);
  const rank = { urgent: 0, high: 1, normal: 2 };
  const due = (a: Assignment) => (a.dueAt ? Date.parse(a.dueAt) : Number.MAX_SAFE_INTEGER);
  return due(x) - due(y) || rank[x.priority] - rank[y.priority];
}

// How each history event reads
const EVENTS: Record<string, string> = {
  assigned: 'Assigned',
  opened: 'Opened',
  uploaded: 'File uploaded',
  submitted: 'Submitted for approval',
  delivered: 'Delivered to the client',
  approved: 'Approved',
  revision: 'Revision requested',
  deadline: 'Deadline set',
  paid: 'Fee payment',
  cancelled: 'Closed',
  'step done': 'Step done',
  'step update': 'Step update',
  'step blocked': 'Step put on hold',
  'step unblocked': 'Step resumed',
};

export const eventLabel = (event: string) => EVENTS[event] ?? event;

// A notification's link (a full address) → the page inside this site
export function internalPath(link: string): string | null {
  if (!link) return null;
  try {
    const path = new URL(link).pathname;
    const at = path.indexOf('/workspace');
    return at >= 0 ? path.slice(at) : null;
  } catch {
    return null;
  }
}

// Saves a file the door sent as base64
export function saveBase64(file: { name: string; mimeType: string; data: string }): void {
  const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
