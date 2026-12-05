// ==========================================================
// Plugin: records (admin) — the Admin Panel's editing engine
// One set of actions for the five sections, each a Firestore collection:
//   services → Services   clients → Clients   orders → Orders
//   lawyers  → Staff      blog    → Blog
// The fields come from the database, not from code: every field found on
// the collection's records is a field here. DEFAULTS below give known
// fields a label, type and group; KINDS the table's columns.
// Actions:
//   records:fields     a section's fields, in order, with types and groups
//   records:list       every record of a section (archived ones on request)
//   records:get        one record, its fields, and what belongs to it
//   records:create     a new record (orders are placed with admin:createOrder)
//   records:update     changes to any editable fields
//   records:delete     services and blog: gone for good (a service only while
//                      no order uses it); clients, orders, lawyers: archived
//   records:purge      an order or a lawyer gone for good (superadmin only).
//                      Order: its record with everything under it, its
//                      Storage folder, its audit entries, and the link from
//                      a declarations client. Lawyer: the Staff record, their
//                      folder, audit entries and their lawyer login (past
//                      assignments on orders stay as order history); refused
//                      while they still have open assignments.
//                      Client: everything of theirs — every order (as above),
//                      their folder, 1% declarations record, chats, usage,
//                      audit entries and their website login.
//   records:archive    a service into the archive: off the site (inactive),
//                      its old status kept for when it is restored
//   records:restore    back from the archive
// Orders' rows also carry `lawyer`: the lead lawyer's name, or Unassigned.
// Read-only fields: ids, Storage paths, dates the system keeps, and fields
// with their own button (a service's picture, a client's verification, a
// lawyer's approval, an order's prices); `reason` says which.
// Admins are not clients: they have a collection of their own (accounts/admins).
// ==========================================================

import { unenrol } from '../services/declarations/data.js';
import { getAuth } from 'firebase-admin/auth';
import {
  ApiError,
  FieldValue,
  cleanKey,
  cleanText,
  db,
  iso,
  newCode,
  now,
  slugify,
  toDate,
  validEmail,
  colAt,
  docAt,
} from '../shared/app.js';
import { lawyerFolder, makeFolder, registrationFolder, removeFolder, serviceFolder } from '../shared/files.js';
import { requireSuperadmin } from '../doors/guard.js';
import { docs, forget, recordPrice, setting } from '../shared/records.js';
import { lawyerAuth } from '../doors/guard.js';
import { clientFolder } from '../accounts/clients.js';
import { activateLawyer } from '../accounts/lawyer-verification.js';
import { OPEN_STATUSES } from '../orders/assignment/assignment.js';
import { notify } from '../notifications/communications.js';

// ---------- The sections ----------

const KINDS = {
  services: {
    collection: 'Services',
    title: (r) => r.name || r.id,
    remove: 'hard',
    columns: ['name', 'category', 'price', 'status'],
    system: ['serviceId', 'number', 'folder', 'createdAt', 'updatedAt', 'workflow', 'cycle'],
    own: { image: 'Uploaded with the picture button' },
  },
  clients: {
    collection: 'Clients',
    title: (r) => r.displayName || [r.firstName, r.lastName].filter(Boolean).join(' ') || r.email || r.id,
    remove: 'archive',
    columns: ['displayName', 'email', 'type', 'status'],
    system: ['clientId', 'userId', 'folder', 'providers', 'emailVerified', 'createdAt', 'updatedAt', 'lastLoginAt', 'mergedInto', 'ownPhoto', 'photoHidden'],
    own: {
      type: 'Changed with Verify / Unverify',
    },
  },
  orders: {
    collection: 'Orders',
    title: (r) => r.orderNumber || r.id,
    remove: 'archive',
    // The order number is the row's own first cell (title)
    columns: ['customerName', 'serviceName', 'lawyer', 'total', 'orderStatus', 'paymentStatus'],
    system: [
      'lawyer', 'auction', 'orderId', 'orderNumber', 'clientId', 'userId', 'folder', 'internalFolder', 'agreement', 'conversationId',
      'createdAt', 'updatedAt', 'emailedAt', 'paidAt', 'completedAt', 'source', 'billing', 'rate', 'unitLabel',
      'referral', 'rating', 'ratingComment', 'ratedAt',
    ],
    own: {
      subtotal: 'Changed with Prices on the order',
      discountTotal: 'Changed with Prices on the order',
      taxTotal: 'Changed with Prices on the order',
      total: 'Changed with Prices on the order',
      currency: 'Set when the order is placed',
      serviceId: 'Set when the order is placed',
      serviceName: 'Set when the order is placed',
    },
  },
  lawyers: {
    collection: 'Staff',
    title: (r) => [r.firstName, r.lastName].filter(Boolean).join(' ') || r.email || r.id,
    remove: 'archive',
    columns: ['firstName', 'lastName', 'email', 'status'],
    system: ['lawyerId', 'userId', 'folder', 'appliedAt', 'verifiedAt', 'agreementSignedAt', 'createdAt', 'updatedAt', 'rating', 'ratingCount', 'notificationSettings'],
    own: { status: 'Changed with Approve / Reject' },
  },
  blog: {
    collection: 'Blog',
    title: (r) => r.title || r.id,
    remove: 'hard',
    columns: ['title', 'category', 'status', 'publishedAt'],
    system: ['slug', 'createdAt', 'updatedAt', 'views'],
    own: { cover: 'Uploaded with the cover button' },
  },
};

// Never shown or written here: the archive flag has its own buttons
const HIDDEN_ALWAYS = ['archived', 'archivedAt', 'archivedBy', 'statusBeforeArchive'];

// ---------- Field types ----------
//   text, longtext, email, number, money, boolean, choice, date, datetime,
//   list (of texts), object (anything nested, edited as JSON), picture,
//   link (the id of a record in another section: ref)
const TYPES = ['text', 'longtext', 'email', 'number', 'money', 'boolean', 'choice', 'date', 'datetime', 'list', 'object', 'picture', 'link'];

// Known fields: a starting label, type, group and choices
const DEFAULTS = {
  services: {
    name: { label: 'Name', group: 'Basic', order: 1 },
    category: { label: 'Category', type: 'choice', group: 'Basic', order: 2, optionsFrom: 'categories' },
    shortDescription: { label: 'Short description', type: 'longtext', group: 'Basic', order: 3 },
    description: { label: 'Description', type: 'longtext', group: 'Basic', order: 4 },
    status: { label: 'Status', type: 'choice', group: 'Basic', order: 5, options: ['active', 'inactive', 'draft'] },
    price: { label: 'Price', type: 'money', group: 'Pricing', order: 10 },
    currency: { label: 'Currency', type: 'choice', group: 'Pricing', order: 11, options: ['GEL', 'USD', 'EUR'] },
    discountedPrice: { label: 'Discounted price', type: 'money', group: 'Pricing', order: 12 },
    discountStart: { label: 'Discount from', type: 'date', group: 'Pricing', order: 13 },
    discountEnd: { label: 'Discount until', type: 'date', group: 'Pricing', order: 14 },
    billing: { label: 'Billing', type: 'choice', group: 'Pricing', order: 15, options: ['once', 'ongoing'] },
    unitLabel: { label: 'Unit (ongoing)', group: 'Pricing', order: 16 },
    lawyerFee: { label: 'Lawyer fee', type: 'money', group: 'Pricing', order: 17 },
    requires: { label: 'Who can order', type: 'choice', group: 'Ordering', order: 20, options: ['guest', 'user', 'verified'] },
    checkoutFields: { label: 'Checkout details', type: 'object', group: 'Ordering', order: 21 },
    deliveryDays: { label: 'Delivery time (days)', type: 'number', group: 'Ordering', order: 22 },
    channels: { label: 'Channels (email always)', type: 'list', group: 'Ordering', order: 23 },
    assignmentModel: { label: 'Assignment model', type: 'choice', group: 'Ordering', order: 24, options: ['order-based', 'service-based'] },
    lawyers: { label: 'Service lawyers (service-based)', type: 'list', group: 'Ordering', order: 25 },
    image: { label: 'Picture', type: 'picture', group: 'Website', order: 30 },
    link: { label: 'Link', group: 'Website', order: 31 },
    chatSummary: { label: 'Chat summary', type: 'longtext', group: 'Chat', order: 40 },
    whenToOffer: { label: 'When the chat offers it', type: 'longtext', group: 'Chat', order: 41 },
    plugin: { label: 'Service tool', group: 'System', order: 90 },
    serviceId: { label: 'Slug', group: 'System', order: 91 },
    number: { label: 'Number', type: 'number', group: 'System', order: 92 },
  },
  clients: {
    firstName: { label: 'First name', group: 'Personal', order: 1 },
    lastName: { label: 'Last name', group: 'Personal', order: 2 },
    displayName: { label: 'Full name', group: 'Personal', order: 3 },
    entityType: { label: 'Individual / company', type: 'choice', group: 'Personal', order: 4, options: ['individual', 'company'] },
    gender: { label: 'Gender', type: 'choice', group: 'Personal', order: 5, options: ['female', 'male', 'other'] },
    country: { label: 'Country', group: 'Personal', order: 6 },
    email: { label: 'Email', type: 'email', group: 'Contact', order: 10 },
    phone: { label: 'Phone', group: 'Contact', order: 11 },
    address: { label: 'Address', group: 'Contact', order: 12 },
    passport: { label: 'Passport', group: 'Identity', order: 20 },
    idNumber: { label: 'ID number', group: 'Identity', order: 21 },
    type: { label: 'Type', type: 'choice', group: 'Account', order: 30, options: ['guest', 'user', 'verified'] },
    status: { label: 'Status', type: 'choice', group: 'Account', order: 31, options: ['active', 'suspended', 'merged', 'deleted'] },
    source: { label: 'Came from', group: 'Account', order: 32 },
    permissions: { label: 'Admin permissions', type: 'object', group: 'Account', order: 35 },
    notes: { label: 'Internal notes', type: 'longtext', group: 'Notes', order: 40 },
    photoUrl: { label: 'Photo', type: 'picture', group: 'System', order: 90 },
    clientId: { label: 'Client code', group: 'System', order: 91 },
    userId: { label: 'Login id', group: 'System', order: 92 },
    folder: { label: 'Folder', group: 'System', order: 93 },
    providers: { label: 'Sign-in methods', type: 'list', group: 'System', order: 94 },
    telegram: { label: 'Telegram (connected)', type: 'object', group: 'Contact', order: 9 },
    emailVerified: { label: 'Email confirmed', type: 'boolean', group: 'System', order: 95 },
    createdAt: { label: 'Created', type: 'datetime', group: 'System', order: 96 },
    lastLoginAt: { label: 'Last login', type: 'datetime', group: 'System', order: 97 },
  },
  orders: {
    orderNumber: { label: 'Order number', group: 'Order', order: 1 },
    serviceName: { label: 'Service', group: 'Order', order: 2 },
    serviceId: { label: 'Service slug', type: 'link', ref: 'services', group: 'Order', order: 3 },
    orderStatus: { label: 'Order status', type: 'choice', group: 'Order', order: 4, options: ['placed', 'in_progress', 'completed', 'cancelled'] },
    dueAt: { label: 'Deadline', type: 'date', group: 'Order', order: 5 },
    referral: { label: 'Came from', group: 'Order', order: 8 },
    rating: { label: "Client's rating", type: 'number', group: 'Order', order: 9 },
    ratingComment: { label: "Client's comment", type: 'longtext', group: 'Order', order: 10 },
    customerNotes: { label: "Client's notes", type: 'longtext', group: 'Order', order: 6 },
    details: { label: 'Details', type: 'object', group: 'Order', order: 7 },
    lawyer: { label: 'Lawyer', group: 'Order', order: 4.5 },
    clientId: { label: 'Client ID', type: 'link', ref: 'clients', group: 'Client', order: 10 },
    customerName: { label: 'Client', group: 'Client', order: 11 },
    customerEmail: { label: 'Email', type: 'email', group: 'Client', order: 12 },
    customerPhone: { label: 'Phone', group: 'Client', order: 13 },
    passport: { label: 'Passport', group: 'Client', order: 14 },
    idNumber: { label: 'ID number', group: 'Client', order: 15 },
    address: { label: 'Address', group: 'Client', order: 16 },
    billingAddress: { label: 'Billing address', group: 'Client', order: 17 },
    paymentStatus: { label: 'Payment', type: 'choice', group: 'Payment', order: 20, options: ['unpaid', 'paid', 'refunded'] },
    paymentMethod: { label: 'Method', group: 'Payment', order: 21 },
    paymentReference: { label: 'Reference', group: 'Payment', order: 22 },
    currency: { label: 'Currency', group: 'Payment', order: 23 },
    subtotal: { label: 'Subtotal', type: 'money', group: 'Payment', order: 24 },
    discountTotal: { label: 'Discounts', type: 'money', group: 'Payment', order: 25 },
    taxTotal: { label: 'Tax', type: 'money', group: 'Payment', order: 26 },
    total: { label: 'Total', type: 'money', group: 'Payment', order: 27 },
    paidAt: { label: 'Paid', type: 'datetime', group: 'Payment', order: 28 },
    createdAt: { label: 'Placed', type: 'datetime', group: 'System', order: 90 },
    completedAt: { label: 'Completed', type: 'datetime', group: 'System', order: 91 },
  },
  lawyers: {
    firstName: { label: 'First name', group: 'Personal', order: 1 },
    lastName: { label: 'Last name', group: 'Personal', order: 2 },
    personalId: { label: 'Personal ID', group: 'Personal', order: 3 },
    photoUrl: { label: 'Photo', type: 'picture', group: 'Personal', order: 4 },
    email: { label: 'Email', type: 'email', group: 'Contact', order: 10 },
    phone: { label: 'Phone', group: 'Contact', order: 11 },
    address: { label: 'Address', group: 'Contact', order: 12 },
    barLicenseNumber: { label: 'Bar licence', group: 'Professional', order: 20 },
    licensedSince: { label: 'Licensed since', group: 'Professional', order: 21 },
    specializations: { label: 'Specializations', type: 'list', group: 'Professional', order: 22 },
    languages: { label: 'Languages', type: 'list', group: 'Professional', order: 23 },
    services: { label: 'Services', type: 'list', group: 'Professional', order: 24 },
    bio: { label: 'Bio', type: 'longtext', group: 'Professional', order: 25 },
    experience: { label: 'Experience', type: 'longtext', group: 'Professional', order: 26 },
    education: { label: 'Education', type: 'longtext', group: 'Professional', order: 27 },
    qualifications: { label: 'Qualifications', type: 'longtext', group: 'Professional', order: 28 },
    telegramChatId: { label: 'Telegram chat id (notifications)', group: 'Contact', order: 13 },
    status: { label: 'Status', type: 'choice', group: 'Work', order: 30, options: ['applied', 'approved', 'active', 'rejected', 'suspended'] },
    availability: { label: 'Availability', group: 'Work', order: 31 },
    maxOpenAssignments: { label: 'Max open assignments', type: 'number', group: 'Work', order: 32 },
    rating: { label: 'Rating', type: 'number', group: 'Work', order: 33 },
    ratingCount: { label: 'Ratings', type: 'number', group: 'Work', order: 34 },
    iban: { label: 'IBAN', group: 'Payment', order: 40 },
    notes: { label: 'Internal notes', type: 'longtext', group: 'Notes', order: 50 },
    appliedAt: { label: 'Applied', type: 'datetime', group: 'System', order: 90 },
    verifiedAt: { label: 'Approved', type: 'datetime', group: 'System', order: 91 },
  },
  blog: {
    title: { label: 'Title', group: 'Article', order: 1 },
    deck: { label: 'Subtitle', type: 'longtext', group: 'Article', order: 2 },
    body: { label: 'Text (Markdown)', type: 'longtext', group: 'Article', order: 3 },
    author: { label: 'Author', group: 'Article', order: 4 },
    category: { label: 'Category', group: 'Article', order: 5 },
    tags: { label: 'Tags', type: 'list', group: 'Article', order: 6 },
    cover: { label: 'Cover', type: 'picture', group: 'Article', order: 7 },
    status: { label: 'Status', type: 'choice', group: 'Publishing', order: 10, options: ['draft', 'published', 'scheduled'] },
    publishedAt: { label: 'Publish date', type: 'datetime', group: 'Publishing', order: 11 },
    featured: { label: 'Featured', type: 'boolean', group: 'Publishing', order: 12 },
    views: { label: 'Views', type: 'number', group: 'Publishing', order: 13 },
  },
};

const GROUP_ORDER = ['Basic', 'Personal', 'Article', 'Order', 'Client', 'Contact', 'Identity', 'Professional', 'Pricing', 'Payment', 'Ordering', 'Work', 'Publishing', 'Website', 'Chat', 'Account', 'Notes', 'Other', 'System'];

function kindOf(kind) {
  const k = KINDS[kind];
  if (!k) throw new ApiError('UNKNOWN_SECTION');
  return k;
}

// ---------- Values in and out ----------

// Firestore values → plain JSON for the panel (dates as ISO text)
function plain(value) {
  if (value == null) return null;
  if (typeof value.toDate === 'function' || value instanceof Date) return iso(value);
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
}

const isTimestamp = (v) => v instanceof Date || typeof v?.toDate === 'function';

// The type a field's existing values suggest
function guessType(key, values) {
  const present = values.filter((v) => v !== null && v !== undefined && v !== '');
  if (!present.length) return /email/i.test(key) ? 'email' : 'text';
  if (present.every(isTimestamp)) return 'datetime';
  if (present.every((v) => typeof v === 'boolean')) return 'boolean';
  if (present.every((v) => typeof v === 'number')) return 'number';
  if (present.every((v) => Array.isArray(v) && v.every((x) => typeof x === 'string'))) return 'list';
  if (present.some((v) => typeof v === 'object')) return 'object';
  if (/email/i.test(key)) return 'email';
  if (present.some((v) => String(v).length > 160 || String(v).includes('\n'))) return 'longtext';
  return 'text';
}

const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

// A value from the panel → what Firestore keeps, by the field's type
function toStored(field, value) {
  if (value === null || value === '') {
    return ['list'].includes(field.type) ? [] : ['object'].includes(field.type) ? {} : field.type === 'boolean' ? false : ['number', 'money', 'date', 'datetime'].includes(field.type) ? null : '';
  }
  const bad = () => new ApiError('INVALID_' + field.key.toUpperCase());
  switch (field.type) {
    case 'number':
    case 'money': {
      const n = Number(value);
      if (!Number.isFinite(n)) throw bad();
      return field.type === 'money' ? Math.round(n * 100) / 100 : n;
    }
    case 'boolean':
      return value === true || value === 'true';
    case 'date': {
      // A whole Tbilisi day; deadlines run to its end
      if (!DAY_TEXT.test(String(value))) throw bad();
      return new Date(value + (field.key === 'dueAt' ? 'T23:59:59+04:00' : 'T00:00:00+04:00'));
    }
    case 'datetime': {
      const date = toDate(value);
      if (!date) throw bad();
      return date;
    }
    case 'list': {
      const list = Array.isArray(value) ? value : String(value).split(',');
      return list.map((x) => cleanText(x, 200, bad().code)).filter(Boolean).slice(0, 200);
    }
    case 'object': {
      let obj = value;
      if (typeof value === 'string') {
        try {
          obj = JSON.parse(value);
        } catch {
          throw bad();
        }
      }
      if (!obj || typeof obj !== 'object') throw bad();
      return obj;
    }
    case 'email': {
      const email = String(value).trim().toLowerCase();
      if (!validEmail(email)) throw bad();
      return email;
    }
    case 'choice': {
      const text = cleanText(value, 200, bad().code);
      if (field.options?.length && !field.options.includes(text)) throw bad();
      return text;
    }
    case 'longtext':
      return cleanText(value, 200000, bad().code);
    default:
      return cleanText(value, 2000, bad().code);
  }
}

// ---------- Fields ----------

// kind → [{ key, label, type, group, order, column, hidden, options, ref,
//            readOnly, reason }]
async function fieldsOf(kind, records) {
  const k = kindOf(kind);
  const defaults = DEFAULTS[kind] || {};
  const found = new Map();
  for (const r of records) {
    for (const [key, value] of Object.entries(r)) {
      if (key === 'id' || HIDDEN_ALWAYS.includes(key)) continue;
      if (!found.has(key)) found.set(key, []);
      found.get(key).push(value);
    }
  }
  const keys = new Set([...Object.keys(defaults), ...found.keys()]);
  const categories = (await setting('categories')).list || [];

  const list = [...keys].map((key) => {
    const field = { key, ...(defaults[key] || {}) };
    field.label ||= labelOf(key);
    field.type = TYPES.includes(field.type) ? field.type : guessType(key, found.get(key) || []);
    field.group ||= 'Other';
    field.order = Number.isFinite(Number(field.order)) ? Number(field.order) : 500;
    field.column = k.columns.includes(key);
    field.hidden = false;
    if (field.optionsFrom === 'categories') field.options = categories.map((c) => c.name);
    delete field.optionsFrom;
    if (k.system.includes(key)) Object.assign(field, { readOnly: true, reason: 'Kept by the system' });
    else if (k.own[key]) Object.assign(field, { readOnly: true, reason: k.own[key] });
    return field;
  });
  return list.sort((a, b) => groupIndex(a.group) - groupIndex(b.group) || a.order - b.order || a.label.localeCompare(b.label));
}

const groupIndex = (g) => {
  const i = GROUP_ORDER.indexOf(g);
  return i === -1 ? GROUP_ORDER.length - 1.5 : i;
};

// "customerPhone" → "Customer phone"
const labelOf = (key) => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

async function allOf(kind) {
  return docs(await colAt(kindOf(kind).collection).get());
}

// ---------- Reading ----------

function row(kind, r) {
  return { id: r.id, title: kindOf(kind).title(r), archived: r.archived === true, values: plain(Object.fromEntries(Object.entries(r).filter(([key]) => key !== 'id'))) };
}

async function list(data) {
  const kind = data.kind;
  const records = await allOf(kind);
  const shown = records.filter((r) => (data.archived ? r.archived === true : r.archived !== true));
  const rows = shown.map((r) => row(kind, r));
  if (kind === 'orders') {
    const leads = await leadLawyers();
    for (const r of rows) r.values.lawyer = leads.get(r.id) || 'Unassigned';
  }
  if (kind === 'lawyers') await addWorkload(rows);
  return { fields: await fieldsOf(kind, records), records: rows };
}

// For the lawyers' cards: open lead assignments, and whether the lawyer can
// take an order now. Available means what the order auction and automatic
// assignment go by (orders/assignment/auction.js): approved or active, not archived,
// with a login; plus below their own maximum of open assignments, if set
async function addWorkload(rows) {
  for (const r of rows) {
    const snap = await db.collectionGroup('Assignments').where('lawyerId', '==', r.id).get();
    const open = snap.docs.filter((d) => d.data().role === 'lead' && OPEN_STATUSES.includes(d.data().status)).length;
    const v = r.values;
    const max = Number(v.maxOpenAssignments) || 0;
    r.values.openAssignments = open;
    r.values.available =
      ['approved', 'active'].includes(String(v.status)) && !r.archived && !!v.userId && (!max || open < max);
  }
}

// Order number → its lead lawyer's name (the one working on it now)
async function leadLawyers() {
  const snap = await db.collectionGroup('Assignments').get();
  const leads = new Map();
  for (const d of snap.docs) {
    const a = d.data();
    if (a.role === 'lead' && a.status !== 'cancelled') leads.set(d.ref.parent.parent.id, a.lawyerName || a.lawyerId);
  }
  return leads;
}

async function requireRecord(kind, id) {
  const snap = await docAt(`${kindOf(kind).collection}/${cleanKey(id, 'RECORD_NOT_FOUND')}`).get();
  if (!snap.exists) throw new ApiError('RECORD_NOT_FOUND');
  return { id: snap.id, ...snap.data() };
}

// What belongs to a record, for its page
async function related(kind, r) {
  if (kind === 'services') {
    const orders = docs(await colAt('Orders').where('serviceId', '==', r.id).get());
    const history = docs(await colAt(`Services/${r.id}/PriceHistory`).orderBy('at', 'desc').limit(50).get());
    return { orders: orders.map(orderLine), priceHistory: history.map((h) => ({ price: h.price, currency: h.currency || '', at: iso(h.at), by: h.by || '' })) };
  }
  if (kind === 'clients') {
    const orders = docs(await colAt('Orders').where('clientId', '==', r.id).get());
    return { orders: orders.map(orderLine), folder: r.folder || '' };
  }
  if (kind === 'orders') {
    const sub = async (name) => docs(await colAt(`Orders/${r.id}/${name}`).get()).map((d) => plain(d));
    const [items, steps, assignments] = await Promise.all([sub('Items'), sub('Steps'), sub('Assignments')]);
    steps.sort((a, b) => Number(a.stepNo) - Number(b.stepNo));
    return { items, steps, assignments, folder: r.folder || '', internalFolder: r.internalFolder || '' };
  }
  if (kind === 'lawyers') {
    const snap = await db.collectionGroup('Assignments').where('lawyerId', '==', r.id).get();
    return {
      assignments: snap.docs.map((d) => ({ orderNumber: d.ref.parent.parent.id, ...plain(d.data()) })),
      folder: r.folder || '',
    };
  }
  return {};
}

const orderLine = (o) => ({
  orderNumber: o.id,
  serviceName: o.serviceName || '',
  customerName: o.customerName || '',
  total: o.total ?? 0,
  currency: o.currency || 'GEL',
  orderStatus: o.orderStatus || '',
  paymentStatus: o.paymentStatus || '',
  createdAt: iso(o.createdAt),
  archived: o.archived === true,
});

async function get(data) {
  const kind = data.kind;
  const r = await requireRecord(kind, data.id);
  const fields = await fieldsOf(kind, await allOf(kind));
  return { fields, record: row(kind, r), related: await related(kind, r) };
}

// ---------- Changing ----------

// The checked changes for a record: only known, editable fields
async function changesFor(kind, input, records) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError('INVALID_REQUEST');
  const fields = await fieldsOf(kind, records);
  const byKey = Object.fromEntries(fields.map((f) => [f.key, f]));
  const changes = {};
  for (const [key, value] of Object.entries(input)) {
    const field = byKey[key];
    if (!field || HIDDEN_ALWAYS.includes(key)) throw new ApiError('UNKNOWN_FIELD');
    if (field.readOnly) throw new ApiError('READ_ONLY_FIELD');
    changes[key] = toStored(field, value);
  }
  return changes;
}

async function update(caller, data, env) {
  const kind = data.kind;
  const k = kindOf(kind);
  const r = await requireRecord(kind, data.id);
  const changes = await changesFor(kind, data.values, await allOf(kind));
  if (!Object.keys(changes).length) throw new ApiError('NOTHING_TO_CHANGE');
  if (kind === 'services') await checkServiceLawyers(changes);
  // A client's or lawyer's email is also their login: it moves first, so a
  // refused address (already someone's login) changes nothing
  const newEmail = changes.email && String(changes.email).toLowerCase() !== String(r.email || '').toLowerCase();
  if (newEmail) await moveLogin(kind, r, String(changes.email).toLowerCase());
  await docAt(`${k.collection}/${r.id}`).update({ ...changes, updatedAt: now() });
  await afterChange(kind, r, changes, caller);
  // A client with no password yet gets the set-password email at the new address
  if (newEmail && kind === 'clients' && r.userId && env) {
    const user = await getAuth().getUser(r.userId).catch(() => null);
    if (user && !user.providerData.some((p) => p.providerId === 'password' || p.providerId === 'google.com')) {
      await welcomeClient({ ...r, ...changes, id: r.id }, env);
    }
  }
  return get({ kind, id: r.id });
}

// The login behind a client or lawyer record takes the new email
async function moveLogin(kind, r, email) {
  if (!r.userId || !['clients', 'lawyers'].includes(kind)) return;
  const auth = kind === 'clients' ? getAuth() : lawyerAuth();
  try {
    await auth.updateUser(r.userId, { email, emailVerified: true });
  } catch (err) {
    if (err?.code === 'auth/email-already-exists') throw new ApiError('EMAIL_IN_USE');
    if (err?.code === 'auth/user-not-found') return;
    throw err;
  }
}

// A service's lawyers (service-based): Staff ids of lawyers who can work,
// each once, in the order given
async function checkServiceLawyers(changes) {
  if (!('lawyers' in changes)) return;
  const ids = [...new Set(changes.lawyers)];
  for (const id of ids) {
    const lawyer = (await docAt('Staff/' + id).get()).data();
    if (!lawyer || !['approved', 'active'].includes(lawyer.status)) throw new ApiError('LAWYER_NOT_AVAILABLE');
  }
  changes.lawyers = ids;
}

// What follows a change: price history, caches
async function afterChange(kind, before, changes, caller) {
  if (kind === 'services') {
    forget('services');
    if ('price' in changes && Number(changes.price) !== Number(before.price)) {
      await recordPrice(before.id, changes.price, changes.currency || before.currency, caller);
    }
  }
}

// ---------- Clients added by the admin ----------

// Their website login (the clients' own, not the lawyers' or admins'):
// an existing one with this email is used if no client record has it
async function clientLogin(email, name) {
  const auth = getAuth();
  try {
    const user = await auth.getUserByEmail(email);
    const linked = await colAt('Clients').where('userId', '==', user.uid).limit(1).get();
    if (!linked.empty) throw new ApiError('CLIENT_EXISTS');
    if (!user.emailVerified) await auth.updateUser(user.uid, { emailVerified: true });
    return user;
  } catch (err) {
    if (err?.code !== 'auth/user-not-found') throw err;
    // AI Law added them to this address: no confirmation needed
    return auth.createUser({ email, displayName: name, emailVerified: true });
  }
}

// The welcome email: a link to set their password, then the login page
async function welcomeClient(c, env) {
  const login = `${env.origin}/login`;
  let link;
  try {
    link = await getAuth().generatePasswordResetLink(c.email, { url: login });
  } catch (err) {
    if (err?.code !== 'auth/unauthorized-continue-uri') throw err;
    link = await getAuth().generatePasswordResetLink(c.email);
  }
  const first = c.firstName || c.displayName;
  await notify(
    {
      audience: 'client',
      to: c.id,
      type: 'general',
      title: 'Welcome to AI Law',
      body: 'Your AI Law account is ready.',
      link: login,
      emailSubject: 'Welcome to AI Law — your account is ready',
      emailText: [
        `Dear ${first},`,
        '',
        'AI Law has created an account for you on www.ailaw.llc.',
        '',
        'Set your password with this link:',
        link,
        '',
        `Then log in at ${login} with ${c.email} and that password.`,
        'You can also log in with Google if this email is a Google account.',
        '',
        `Your client ID: ${c.id}`,
        '',
        'AI Law LLC · www.ailaw.llc',
      ].join('\n'),
    },
    env,
  );
}

async function create(caller, data, env) {
  const kind = data.kind;
  const k = kindOf(kind);
  if (kind === 'orders') throw new ApiError('USE_ORDER_FORM');
  const records = await allOf(kind);
  const values = await changesFor(kind, data.values, records);
  const stamp = now();

  let id;
  let base = {};
  if (kind === 'services') {
    if (!values.name) throw new ApiError('MISSING_NAME');
    id = slugify(values.name);
    const number = Math.max(0, ...records.map((s) => Number(s.number) || 0)) + 1;
    base = { serviceId: id, number, status: 'draft', currency: 'GEL', price: 0, requires: 'user', billing: 'once', assignmentModel: 'order-based', lawyers: [] };
    await checkServiceLawyers(values);
    // Services/<id>/: its picture and documents
    base.folder = await makeFolder(serviceFolder(id));
  } else if (kind === 'blog') {
    if (!values.title) throw new ApiError('MISSING_TITLE');
    id = slugify(values.title);
    base = { slug: id, status: 'draft', author: caller.name || '', views: 0, body: '' };
  } else if (kind === 'clients') {
    // Added by the admin: a user straight away, with a login (no email
    // confirmation), a folder, and a welcome email to set their password
    const name = values.displayName || [values.firstName, values.lastName].filter(Boolean).join(' ');
    if (!name) throw new ApiError('MISSING_NAME');
    const email = String(values.email || '').trim().toLowerCase();
    if (!validEmail(email)) throw new ApiError('MISSING_EMAIL');
    if (records.some((c) => String(c.email || '').toLowerCase() === email)) throw new ApiError('CLIENT_EXISTS');
    id = await newCode('ID', 'Clients');
    const user = await clientLogin(email, name);
    values.email = email;
    base = {
      clientId: id,
      displayName: name,
      type: 'user',
      status: 'active',
      role: 'client',
      userId: user.uid,
      providers: ['password'],
      emailVerified: true,
      addedBy: caller.email || 'admin',
    };
    base.folder = await makeFolder(clientFolder(id, name));
  } else if (kind === 'lawyers') {
    if (!values.firstName || !values.lastName || !values.email) throw new ApiError('MISSING_NAME_OR_EMAIL');
    id = await newCode('LW', 'Staff');
    // Added by the admin: approved straight away (approval is only for
    // lawyers who apply themselves); the login and welcome email follow below
    const name = `${values.firstName} ${values.lastName}`.trim();
    const folder = await makeFolder(lawyerFolder(id, name));
    await makeFolder(registrationFolder(folder, stamp));
    base = { lawyerId: id, status: 'applied', appliedAt: stamp, userId: '', folder };
  }
  if (!id) throw new ApiError('INVALID_NAME');
  const ref = docAt(`${k.collection}/${id}`);
  if ((await ref.get()).exists) throw new ApiError('ALREADY_EXISTS');
  await ref.set({ ...base, ...values, createdAt: stamp, updatedAt: stamp });
  if (kind === 'services') {
    forget('services');
    await recordPrice(id, values.price ?? base.price, values.currency || base.currency, caller);
  }
  if (kind === 'lawyers') {
    await activateLawyer({ id, ...base, ...values }, env);
  }
  if (kind === 'clients') {
    await welcomeClient({ id, ...base, ...values }, env);
  }
  return get({ kind, id });
}

async function remove(caller, data) {
  const kind = data.kind;
  const k = kindOf(kind);
  const r = await requireRecord(kind, data.id);
  if (k.remove === 'hard') {
    if (kind === 'services') {
      const used = await colAt('Orders').where('serviceId', '==', r.id).limit(1).get();
      if (!used.empty) throw new ApiError('SERVICE_HAS_ORDERS');
    }
    await db.recursiveDelete(docAt(`${k.collection}/${r.id}`));
    if (kind === 'services') forget('services');
    return { deleted: true };
  }
  await docAt(`${k.collection}/${r.id}`).update({ archived: true, archivedAt: now(), archivedBy: caller.email || '', updatedAt: now() });
  return { archived: true };
}

// An order erased from the system: nothing of it is kept
async function purgeOrder(data) {
  const r = await requireRecord('orders', data.id);
  const usable = (path) => path && !String(path).startsWith('drive:');

  // Files: the order's folder holds its agreement, invoice and Internal/
  if (usable(r.folder)) await removeFolder(r.folder);
  if (usable(r.internalFolder) && !String(r.internalFolder).startsWith(r.folder + '/')) {
    await removeFolder(r.internalFolder);
  }

  // A 1% declarations client this order put on the list comes off it (with
  // their months); one who was on the list before stays, only unlinked
  await unenrol(r);

  await forgetAudit(r.id);

  // The record with Items, Steps, Assignments and anything else under it
  await db.recursiveDelete(docAt('Orders/' + r.id));
  return { deleted: true };
}

// A lawyer erased from the system
async function purgeLawyer(data) {
  const r = await requireRecord('lawyers', data.id);
  const work = await db.collectionGroup('Assignments').where('lawyerId', '==', r.id).get();
  const open = work.docs.filter((d) => !['done', 'cancelled'].includes(d.data().status));
  if (open.length) throw new ApiError('LAWYER_HAS_OPEN_WORK');

  if (r.folder && !String(r.folder).startsWith('drive:')) await removeFolder(r.folder);

  // Their lawyer login goes (a client login with the same email stays)
  if (r.userId) {
    try {
      await lawyerAuth().deleteUser(r.userId);
    } catch (error) {
      if (error?.code !== 'auth/user-not-found') throw error;
    }
  }

  await forgetAudit(r.id);
  await db.recursiveDelete(docAt('Staff/' + r.id));
  return { deleted: true };
}

// A client erased from the system, with everything that is theirs
async function purgeClient(data) {
  const r = await requireRecord('clients', data.id);

  // Their orders, each erased the way a single order is
  const orders = await colAt('Orders').where('clientId', '==', r.id).get();
  for (const o of orders.docs) await purgeOrder({ id: o.id });

  if (r.folder && !String(r.folder).startsWith('drive:')) await removeFolder(r.folder);

  // Their 1% declarations record with its months
  const declarations = await colAt('ServiceTools/SmallBusinessDeclarations/Clients')
    .where('clientId', '==', r.id)
    .get();
  for (const d of declarations.docs) await db.recursiveDelete(d.ref);

  // What their login left: chats (with messages), daily usage, the login itself
  if (r.userId) {
    await db.recursiveDelete(colAt(`Clients/${r.id}/Chats`));
    await db.recursiveDelete(colAt(`Clients/${r.id}/Notifications`));
    const chats = await colAt('VisitorChats').where('ownerId', '==', r.userId).get();
    for (const c of chats.docs) await db.recursiveDelete(c.ref);
    const usage = await colAt('Usage').where('ownerId', '==', r.userId).get();
    for (const u of usage.docs) await u.ref.delete();
    try {
      await getAuth().deleteUser(r.userId);
    } catch (error) {
      if (error?.code !== 'auth/user-not-found') throw error;
    }
  }

  await forgetAudit(r.id);
  await db.recursiveDelete(docAt('Clients/' + r.id));
  return { deleted: true };
}

async function purge(caller, data) {
  requireSuperadmin(caller);
  if (data.kind === 'orders') return purgeOrder(data);
  if (data.kind === 'clients') return purgeClient(data);
  if (data.kind === 'lawyers') return purgeLawyer(data);
  throw new ApiError('INVALID_REQUEST');
}

// Earlier audit entries about a record (its deletion is still recorded)
async function forgetAudit(id) {
  const audits = await colAt('AuditLog').where('target.id', '==', id).get();
  for (let i = 0; i < audits.docs.length; i += 400) {
    const batch = db.batch();
    audits.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

async function archiveService(caller, data) {
  if (data.kind !== 'services') throw new ApiError('INVALID_REQUEST');
  const r = await requireRecord('services', data.id);
  if (r.archived === true) return { archived: true };
  await docAt('Services/' + r.id).update({
    archived: true,
    archivedAt: now(),
    archivedBy: caller.email || '',
    statusBeforeArchive: r.status || 'draft',
    status: 'inactive',
    updatedAt: now(),
  });
  forget('services');
  return { archived: true };
}

async function restore(data) {
  const kind = data.kind;
  const r = await requireRecord(kind, data.id);
  const changes = {
    archived: FieldValue.delete(),
    archivedAt: FieldValue.delete(),
    archivedBy: FieldValue.delete(),
    updatedAt: now(),
  };
  // A service goes back to the status it had before
  if (kind === 'services') {
    changes.status = r.statusBeforeArchive || r.status || 'draft';
    changes.statusBeforeArchive = FieldValue.delete();
  }
  await docAt(`${kindOf(kind).collection}/${r.id}`).update(changes);
  if (kind === 'services') forget('services');
  return get({ kind, id: r.id });
}

export default {
  id: 'records',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    'records:fields': {
      says: "A section's fields, in order, with their kinds: what records_create and records_update accept",
      fields: { kind: 'services | clients | orders | lawyers | blog' },
      need: ['kind'],
    },
    'records:list': {
      says: 'Every record of a section (services, clients, orders, lawyers or blog), as the admin panel lists them',
      fields: { kind: 'services | clients | orders | lawyers | blog', archived: 'yes/no include archived ones' },
      need: ['kind'],
    },
    'records:get': {
      says: 'One record of a section in full, with everything that belongs to it',
      fields: { kind: 'services | clients | orders | lawyers | blog', id: "the record's id (client code, order number, …)" },
      need: ['kind', 'id'],
    },
    'records:create': {
      says: 'Creates a new record in a section: a client, a lawyer, a service or an article (orders are placed with order_create)',
      fields: { kind: 'clients | lawyers | services | blog', values: 'object the fields and their values (see records_fields)' },
      need: ['kind', 'values'],
      changes: true,
    },
    'records:update': {
      says: 'Changes fields of one record in a section',
      fields: {
        kind: 'services | clients | orders | lawyers | blog',
        id: "the record's id",
        values: 'object only the fields to change, with their new values',
      },
      need: ['kind', 'id', 'values'],
      changes: true,
    },
    'records:delete': {
      says: 'Deletes a service or article for good; a client, order or lawyer goes to the archive',
      fields: { kind: 'services | clients | orders | lawyers | blog', id: "the record's id" },
      need: ['kind', 'id'],
      changes: true,
      danger: true,
    },
    'records:restore': {
      says: 'Brings a record back from the archive',
      fields: { kind: 'services | clients | orders | lawyers | blog', id: "the record's id" },
      need: ['kind', 'id'],
      changes: true,
    },
  },
  sides: ['admin'],
  actions: {
    admin: {
      'records:fields': async (caller, data) => fieldsOf(data.kind, await allOf(data.kind)),
      'records:list': (caller, data) => list(data),
      'records:get': (caller, data) => get(data),
      'records:create': (caller, data, env) => create(caller, data, env),
      'records:update': (caller, data, env) => update(caller, data, env),
      'records:delete': (caller, data) => remove(caller, data),
      'records:archive': (caller, data) => archiveService(caller, data),
      'records:restore': (caller, data) => restore(data),
      'records:purge': (caller, data) => purge(caller, data),
    },
  },
};
