// An order's progress (functions/core/progress.js): the same tracker for
// the client, the order's lawyers and admins; each sees what is theirs

export type ProgressStatus =
  | 'not_started'
  | 'in_progress'
  | 'in_review' // a lawyer's result waiting for AI Law's approval
  | 'completed'
  | 'blocked'
  | 'skipped';

export interface ProgressUpdate {
  at: string; // ISO date
  by: string; // '' for clients
  role: string; // lawyer | admin
  text: string;
  visible: boolean; // the client sees it
}

export interface ProgressStep {
  stepNo: number;
  label: string;
  status: ProgressStatus;
  owner: string; // chat | lawyer; '' for clients
  weight: number;
  optional: boolean;
  needsFile: boolean;
  startedAt: string;
  completedAt: string;
  dueAt: string;
  blockedReason: string;
  updates: ProgressUpdate[];
}

export interface ProgressView {
  percent: number; // by weight, worked out by the backend
  done: number;
  total: number;
  blocked: boolean;
  deadline: string; // the order's deadline, '' = none
  estimatedCompletion: string; // expected, never a promise; '' = unknown
  updatedAt: string;
  steps: ProgressStep[];
  // An ongoing service: the month these steps are for ('yyyy-MM'), and earlier months
  cycle: string;
  cycles: { cycle: string; done: number; total: number; completedAt: string }[];
  // Every step is done; the order closes once it is paid
  awaitingPayment: boolean;
}

// The short form kept on the order, for lists
export interface ProgressSummary {
  percent: number;
  done: number;
  total: number;
  blocked: boolean;
}

// What a lawyer or admin does to a step
export interface ProgressAction {
  stepNo: number;
  op: 'block' | 'unblock' | 'update' | 'complete';
  text: string;
  visible: boolean;
}
