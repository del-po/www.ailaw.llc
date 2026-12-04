import { ChatMessage } from './chat';
import { ProgressSummary, ProgressView } from './progress';

// Lawyers (Firestore → Staff), as the lawyer and admin doors return them

export type LawyerStatus = 'applied' | 'approved' | 'active' | 'suspended' | 'left';

// One application on the admin Lawyers page
export interface AdminLawyer {
  lawyerId: string; // LW-XXXXXX
  status: LawyerStatus;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  barLicenseNumber: string;
  licensedSince: string; // yyyy-mm
  specializations: string;
  languages: string;
  bio: string;
  folderUrl: string; // their documents (Firebase console → Storage)
  appliedAt: string; // ISO date
  verifiedAt: string;
  hasLogin: boolean;
}

// The signed-in lawyer, for the Workspace
export interface StaffMe {
  lawyerId: string;
  firstName: string;
  lastName: string;
  email: string;
  photoUrl: string;
  status: LawyerStatus;
  unread: number; // unread notifications
}

// assigned = new; submitted = waiting for AI Law's approval; revision = sent back
export type AssignmentStatus = 'assigned' | 'in_progress' | 'submitted' | 'revision' | 'done';
export type AssignmentPriority = 'normal' | 'high' | 'urgent';

export interface Payout {
  status: 'unpaid' | 'paid';
  paidAt: string;
  reference: string;
}

// One line of an assignment's history
export interface AssignmentEvent {
  at: string; // ISO date
  event: string; // assigned, opened, uploaded, submitted, delivered, approved, revision, deadline, paid, cancelled
  note: string;
  by: string;
}

// A service-based service given to the lawyer as a whole (Assignments page)
export interface ServiceCard {
  slug: string;
  name: string;
  tool: string; // the service's plugin, e.g. small-business-declarations
  clients: number | null; // their active clients, where the tool counts them
}

// One of the lawyer's assignments (Firestore → Orders → Assignments)
export interface Assignment {
  assignmentId: string; // AS-XXXXXXXX
  orderNumber: string; // AIL-…
  service: string;
  client: string;
  role: 'lead' | 'reviewer';
  status: AssignmentStatus;
  tasks: string; // one per line
  fee: number | null;
  currency: string;
  assignedAt: string; // ISO date
  completedAt: string;
  dueAt: string; // '' = no deadline
  priority: AssignmentPriority;
  payout: Payout;
  rating: number | null; // the client's, 1–5
  progress: ProgressSummary; // the order's progress bar
  revisionNote: string; // why it was sent back, while status is revision
  orderStatus: string;
  paymentStatus: string;
}

// ---------- One case, opened in the Workspace ----------

export interface CaseFile {
  path: string; // inside the order's folder
  name: string;
  type: string;
  size: number;
  updatedAt: string;
}

// The client's files, then each lawyer's working folder
export interface CaseFolder {
  title: string;
  files: CaseFile[];
}

export interface CaseStep {
  label: string;
  owner: string; // chat | lawyer
  status: 'waiting' | 'active' | 'review' | 'done' | 'skipped';
  task: string;
}

export interface CaseView {
  assignment: Assignment;
  history: AssignmentEvent[];
  details: Record<string, string | number>;
  notes: string;
  items: { name: string; quantity: number }[];
  steps: CaseStep[];
  progress: ProgressView; // the order's tracker
  documents: CaseFolder[];
  chat: { id: string; messages: ChatMessage[] };
}

// ---------- The lawyer's own profile ----------

export interface LawyerProfile {
  lawyerId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  address: string;
  photoUrl: string;
  barLicenseNumber: string;
  licensedSince: string; // yyyy-mm
  specializations: string; // comma-separated
  languages: string;
  experience: string;
  education: string;
  qualifications: string;
  availability: string;
  bio: string;
  iban: string; // only the last four characters, e.g. "•••• 1234"
  telegramConnected: boolean;
  status: LawyerStatus;
  verifiedAt: string;
}

// One kind of notification and the channels it goes out through
export interface NotificationSetting {
  type: string;
  label: string;
  channels: Record<string, boolean>; // email, telegram
}

export interface EarningRow {
  assignmentId: string;
  orderNumber: string;
  service: string;
  fee: number;
  currency: string;
  status: AssignmentStatus;
  state: 'paid' | 'awaiting' | 'in_progress';
  completedAt: string;
  paidAt: string;
  reference: string;
}

export interface Earnings {
  paid: number; // received
  awaiting: number; // finished, not paid yet
  inProgress: number; // open assignments
  earned: number; // paid + awaiting
  pending: number; // in progress
  currency: string;
  rows: EarningRow[];
}

export interface Performance {
  workload: {
    total: number;
    completed: number;
    open: number;
    revisions: number;
    onTime: number | null; // % of finished work with a deadline done in time
    months: { month: string; completed: number }[]; // last 12
  };
  rating: { average: number; count: number };
  reviews: {
    rating: number;
    comment: string;
    service: string;
    orderNumber: string;
    ratedAt: string;
  }[];
  ranking: { position: number | null; of: number };
  revenue: { total: number; currency: string };
  earnings: Earnings;
}

// ---------- Notifications ----------

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string;
  read: boolean;
  createdAt: string;
}
