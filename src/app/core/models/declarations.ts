// 1% small business declarations, as the admin door returns them
// (functions/plugins/small-business-declarations)

export interface DeclarationMonth {
  month: string; // 2026-10
  income: number | null;
  tax: number | null; // typed in from rs.ge when filing
  serviceFee: number | null;
  source: string; // telegram, chat, website, manual, sheet-import
  reportedAt: string;
  declarationFile: string;
  deliveredAt: string;
  deliveredVia: string;
  remindedOn: string[]; // days a reminder went out, yyyy-MM-dd
  lastRemindedAt: string;
  lawyerToldAt: string;
}

export interface DeclarationClient {
  key: string; // the registration ID, or the ID-… code when there is none
  registrationId: string;
  name: string;
  clientId: string;
  status: 'active' | 'pending' | 'ended';
  telegramId: string;
  telegramUsername: string;
  email: string;
  deliveryMethod: 'telegram' | 'email';
  serviceStart: string;
  endedAt: string;
  // Another record has the same registration ID: to sort out by hand
  duplicateOf: string;
  // The client's lawyer: one of the service's lawyers ('' = none)
  lawyerId: string;
  lawyerName: string;
  outstandingDebt: number;
  months: DeclarationMonth[];
}

// A lawyer of the service (Services → Assignment model: Service-Based)
export interface DeclarationLawyer {
  lawyerId: string;
  name: string;
}

export interface DeclarationsList {
  year: string;
  reportingMonth: string;
  sending: 'test' | 'live';
  lawyers: DeclarationLawyer[];
  clients: DeclarationClient[];
}

// ---------- The lawyer's side (Workspace) ----------

// One of the lawyer's own clients: figures only, contacts stay with AI Law
export type LawyerDeclarationClient = Pick<
  DeclarationClient,
  'key' | 'name' | 'registrationId' | 'status' | 'serviceStart' | 'outstandingDebt' | 'months'
>;

export interface LawyerDeclarations {
  year: string;
  reportingMonth: string;
  sending: 'test' | 'live';
  clients: LawyerDeclarationClient[];
}

export interface DeclarationSettings {
  sending: 'test' | 'live';
  feePerDeclaration: number;
  bankAccount: string;
  testTelegramId: string;
  testEmail: string;
  notifyEmail: string;
  // Income reminders: daily from reminderFrom to reminderTo, lawyer on lawyerDay
  reminders: boolean;
  reminderFrom: number;
  reminderTo: number;
  lawyerDay: number;
}

export interface DeliveryResult {
  month: string;
  declarationFile: string;
  deliveredVia: string;
}

// ---------- The client's side ----------

// One payment received, as the client enters it
export interface IncomeEntry {
  date: string; // 2026-10-12
  currency: string; // GEL, USD, EUR, GBP
  amount: number;
}

export interface MyDeclarationMonth {
  month: string;
  income: number | null;
  tax: number | null; // AI Law's, from rs.ge: the client can't change it
  reportedAt: string;
  deliveredAt: string;
  fileId: string; // inside the client's documents ('' = no file)
  entries: IncomeEntry[]; // the payments as reported ([] = none or typed in by AI Law)
}

// An order of the service: its agreement and documents
export interface MyDeclarationOrder {
  orderId: string;
  orderNumber: string;
  current: boolean; // the one the service runs on now
}

export interface MyDeclarations {
  reportingMonth: string; // the latest month that can be reported
  serviceStart: string; // the first month covered ('' = not set)
  status: 'active' | 'ended';
  // Ended: the first month not covered. Active: the month a cancellation
  // would take effect from (the first one not yet delivered)
  endsFrom: string;
  name: string;
  registrationId: string;
  outstandingDebt: number;
  feePerDeclaration: number;
  orders: MyDeclarationOrder[];
  months: MyDeclarationMonth[];
}

export interface IncomeSaved {
  month: string;
  income: number;
}

// What the admin's "Add client" form sends
export interface NewDeclarationClient {
  name: string;
  registrationId: string;
  clientId: string; // an existing ID-… record, or '' for a new one
  telegramId: string;
  email: string;
  serviceStart: string; // yyyy-MM
  deliveryMethod: 'telegram' | 'email';
}
