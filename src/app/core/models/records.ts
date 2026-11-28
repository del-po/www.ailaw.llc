// The Admin Panel's editing engine (records:*), Analytics (analytics:get)
// and admins (admins:*): the shapes the admin door sends back.

// The five sections run by the editing engine
export type RecordKind = 'services' | 'clients' | 'orders' | 'lawyers' | 'blog';

export type FieldType =
  | 'text'
  | 'longtext'
  | 'email'
  | 'number'
  | 'money'
  | 'boolean'
  | 'choice'
  | 'date'
  | 'datetime'
  | 'list'
  | 'object'
  | 'picture'
  | 'link';

// One field of a section: found on its records or added in the panel
export interface Field {
  key: string;
  label: string;
  type: FieldType;
  group: string;
  order: number;
  column: boolean;
  hidden: boolean;
  custom: boolean;
  options?: string[];
  ref?: RecordKind;
  readOnly?: boolean;
  reason?: string;
}

export type FieldValue = string | number | boolean | null | string[] | Record<string, unknown>;

export interface RecordRow {
  id: string;
  title: string;
  archived: boolean;
  values: Record<string, FieldValue>;
}

export interface RecordList {
  fields: Field[];
  records: RecordRow[];
}

export interface OrderLine {
  orderNumber: string;
  serviceName: string;
  customerName: string;
  total: number;
  currency: string;
  orderStatus: string;
  paymentStatus: string;
  createdAt: string;
  archived: boolean;
}

// What belongs to a record (records:get → related), by section
export interface RecordRelated {
  orders?: OrderLine[];
  priceHistory?: { price: number; currency: string; at: string; by: string }[];
  items?: Record<string, FieldValue>[];
  steps?: Record<string, FieldValue>[];
  assignments?: Record<string, FieldValue>[];
  folder?: string;
  internalFolder?: string;
}

export interface RecordDetail {
  fields: Field[];
  record: RecordRow;
  related: RecordRelated;
}

// How a field looks (records:setField / records:addField)
export interface FieldLook {
  label?: string;
  type?: FieldType;
  group?: string;
  order?: number;
  column?: boolean;
  hidden?: boolean;
  options?: string[];
}

// ---------- Analytics ----------

export type AnalyticsTab = 'services' | 'clients' | 'orders' | 'lawyers' | 'blog' | 'website';
export type AnalyticsRange = '30d' | '3m' | '6m' | '1y';

export interface Ranked {
  label: string;
  value: number;
}

export interface Trend {
  unit: 'day' | 'week' | 'month';
  points: ({ key: string } & Record<string, number | string>)[];
}

// Every tab sends its own figures; these are common to all
export interface AnalyticsResult {
  tab: AnalyticsTab;
  period: { from: string; to: string };
  unit: 'day' | 'week' | 'month';
  currency: string;
  waiting: string[];
  [figure: string]: unknown;
}

// ---------- Admins ----------

export interface AdminAccount {
  clientId: string;
  firstName: string;
  lastName: string;
  displayName: string;
  email: string;
  phone: string;
  photoUrl: string;
  role: 'admin' | 'client';
  adminLevel: '' | 'admin' | 'superadmin';
  permissions: Record<string, boolean>;
  status: string;
  lastLoginAt: string;
  createdAt: string;
}

export interface Permission {
  key: string;
  label: string;
}
