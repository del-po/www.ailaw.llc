// ==========================================================
// Small business declarations: the data
// Everything lives in ServiceTools/SmallBusinessDeclarations:
//   (the document itself)   settings: tax rate, fee, bank account, sending
//   Clients/{key}   the key is the registration ID, or the client's ID-…
//                   code when they enrolled on the website without one
//       name, registrationId (may be filled in later), clientId (ID-… of
//       the client record), telegramId, telegramUsername, email,
//       status (active | pending | ended), serviceStart, endedAt,
//       outstandingDebt, orderNumber (the enrolment order, if any),
//       deliveryMethod (telegram | email: how declarations are sent),
//       lawyerId, lawyerName (the client's lawyer: see below)
//   Clients/{…}/Months/{yyyy-MM}
//       income, entries (one per income received), source, note,
//       reportedAt; tax (typed in by AI Law from rs.ge when filing),
//       serviceFee, declarationFile, deliveredAt, deliveredVia
//   BotState/{telegram chat id}    where a Telegram conversation is
//   Drafts/{id}    income the website chat read from a client's message,
//                  saved only when the client presses Confirm
// Clients report income through any channel (Telegram, the website chat,
// later email or WhatsApp); every channel ends up in reportIncome().
// The service is service-based (orders/assignment/assignment.js): it belongs to the
// lawyers on its Services record, and each client has one of them as
// their lawyer (pickLawyer: the one with the fewest active clients). AI Law
// can move a client to another of the service's lawyers (setLawyer).
// Files: a client who ordered on the website gets their declarations in
// the enrolment order's folder,
//   Clients/ID-…_Name/yyyy/<date> - 1% Declarations/Declarations/yyyy.MM.pdf
// next to the agreement; a client without an order (Telegram, added by
// hand) in Clients/ID-…_Name/SmallBusinessDeclarations (delivery.js).
// ==========================================================

import { ApiError, cleanText, db, formatDate, newCode, now, docAt } from '../../shared/app.js';
import { clientFolder, makeFolder, removeFolder } from '../../shared/files.js';
import { lawyerName, serviceLawyers } from '../../orders/assignment/assignment.js';
import { services } from '../../shared/records.js';

export const TOOL = docAt('ServiceTools/SmallBusinessDeclarations');
export const FOLDER = 'SmallBusinessDeclarations';
// Inside the enrolment order's folder
export const ORDER_FOLDER = 'Declarations';
export const PLUGIN = 'small-business-declarations';

// What the settings fall back to when the tool document leaves them out
const DEFAULTS = {
  feePerDeclaration: 50,
  bankAccount: 'GE33BG0000000538123818',
  // test: every message goes to testTelegramId / testEmail; live: to clients
  sending: 'test',
  testTelegramId: '5226827780',
  testEmail: 'gochaokreshidze@gmail.com',
  // The client the test chat acts as, so real records stay untouched
  testRegistrationId: '000000000',
  // Who hears about new registrations
  notifyEmail: 'gochaokreshidze@gmail.com',
  // Income reminders (reminders.js): daily from reminderFrom to reminderTo
  // until reported; the lawyer hears on lawyerDay
  reminders: true,
  reminderFrom: 1,
  reminderTo: 15,
  lawyerDay: 13,
};

export async function settings() {
  return { ...DEFAULTS, ...((await TOOL.get()).data() || {}) };
}

// ---------- Small helpers ----------

export const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
export const clientRef = (key) => TOOL.collection('Clients').doc(String(key));
export const monthRef = (key, month) => clientRef(key).collection('Months').doc(month);

const one = (snap) => (snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() });

export function checkMonth(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) throw new ApiError('INVALID_MONTH');
  return month;
}

// The month clients may report: always the previous one (Tbilisi time)
export function reportingMonth(date = now()) {
  const [y, m] = formatDate(date, 'yyyy-MM').split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export const lastDay = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

// ---------- Finding a client ----------

// By whatever the channel knows about the sender; client.id is the key
export async function findClient({ key, registrationId, telegramId, clientId, email }) {
  const clients = TOOL.collection('Clients');
  if (key) {
    const snap = await clientRef(key).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  }
  if (registrationId) {
    const found = one(await clients.where('registrationId', '==', String(registrationId)).limit(1).get());
    return found || findClient({ key: registrationId });
  }
  if (telegramId) return one(await clients.where('telegramId', '==', String(telegramId)).limit(1).get());
  if (clientId) return one(await clients.where('clientId', '==', String(clientId)).limit(1).get());
  if (email) return one(await clients.where('email', '==', String(email).toLowerCase()).limit(1).get());
  return null;
}

// Only active clients may report or receive (not pending, not ended)
export function requireActive(client) {
  if (!client) throw new ApiError('NOT_A_DECLARATIONS_CLIENT');
  if (client.status === 'pending') throw new ApiError('VERIFICATION_PENDING');
  if (client.status === 'ended') throw new ApiError('SERVICE_ENDED');
  return client;
}

// ---------- The client's lawyer ----------

// The service's record (Services/{slug} with this plugin)
export async function declarationsService() {
  return (await services()).find((x) => x.plugin === PLUGIN) || null;
}

// The service's lawyers who can work now: [{ lawyerId, name }]
export async function lawyersOfService() {
  return (await serviceLawyers(await declarationsService())).map((l) => ({ lawyerId: l.id, name: lawyerName(l) }));
}

// A lawyer for a client: the one they have, while still on the service;
// else the service's lawyer with the fewest active clients (on a tie, the
// one listed first). { lawyerId: '', lawyerName: '' } when there is none.
export async function pickLawyer(current = '') {
  const lawyers = await lawyersOfService();
  const kept = lawyers.find((l) => l.lawyerId === current);
  if (kept) return { lawyerId: kept.lawyerId, lawyerName: kept.name };
  if (!lawyers.length) return { lawyerId: '', lawyerName: '' };
  const load = new Map(lawyers.map((l) => [l.lawyerId, 0]));
  for (const c of await allClients()) {
    if (c.status === 'ended' || !load.has(c.lawyerId)) continue;
    load.set(c.lawyerId, load.get(c.lawyerId) + 1);
  }
  const best = lawyers.reduce((a, b) => (load.get(b.lawyerId) < load.get(a.lawyerId) ? b : a));
  return { lawyerId: best.lawyerId, lawyerName: best.name };
}

// AI Law moves a client to another of the service's lawyers ('' = none)
export async function setLawyer(key, lawyerId) {
  const client = await findClient({ key });
  if (!client) throw new ApiError('CLIENT_NOT_FOUND');
  let changes = { lawyerId: '', lawyerName: '' };
  if (lawyerId) {
    const lawyer = (await lawyersOfService()).find((l) => l.lawyerId === lawyerId);
    if (!lawyer) throw new ApiError('LAWYER_NOT_ON_SERVICE');
    changes = { lawyerId: lawyer.lawyerId, lawyerName: lawyer.name };
  }
  await clientRef(client.id).update({ ...changes, updatedAt: now() });
  return { ...client, ...changes };
}

// ---------- The client ends the service ----------

const nextMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

// The first month not covered once they cancel: the first month from the
// service's start (up to the month reported now) whose declaration hasn't
// been delivered; with every one delivered, the month after.
export async function endsFrom(client) {
  const latest = reportingMonth();
  const done = new Set(
    (await months(client.id))
      .filter((m) => m.deliveredAt || m.declarationFile)
      .map((m) => m.month),
  );
  let month = client.serviceStart || latest;
  while (month <= latest && done.has(month)) month = nextMonth(month);
  return month;
}

// The client cancels (their agreement lets them, any time): the service
// ends from that month; declarations already delivered stay theirs, and the
// enrolment order is cancelled. → the client with status, endsFrom
export async function cancelByClient(client) {
  requireActive(client);
  const from = await endsFrom(client);
  const changes = { status: 'ended', endedAt: now(), endedBy: 'client', endsFrom: from, updatedAt: now() };
  await clientRef(client.id).update(changes);
  if (client.orderNumber) {
    const ref = docAt('Orders/' + client.orderNumber);
    const order = (await ref.get()).data();
    if (order && !['completed', 'cancelled'].includes(order.orderStatus)) {
      await ref.update({ orderStatus: 'cancelled', cancelledAt: now(), cancelledBy: 'client', updatedAt: now() });
    }
  }
  return { ...client, ...changes };
}

// ---------- A month's figures, typed in ----------

const amountOf = (value) => {
  if (value === '' || value === null) return null;
  const n = Number(value);
  if (!(n >= 0)) throw new ApiError('INVALID_AMOUNT');
  return round2(n);
};

// By AI Law or the client's lawyer: income and/or tax for one month; ''
// or null clears a figure. by: who typed it (email or id)
export async function saveMonth(client, month, figures, by = '') {
  checkMonth(month);
  const ref = monthRef(client.id, month);
  if (figures.income !== undefined) {
    const income = amountOf(figures.income);
    if (income === null) await ref.set({ month, income: null }, { merge: true });
    else {
      const entries = [{ date: `${month}-01`, currency: 'GEL', amount: income, rate: 1, gel: income, manual: true }];
      await ref.set({ month, income, entries, source: 'manual', reportedBy: by, reportedAt: now() }, { merge: true });
    }
  }
  if (figures.tax !== undefined) {
    await ref.set({ month, tax: amountOf(figures.tax), taxUpdatedAt: now(), taxBy: by }, { merge: true });
  }
  return { month, ...(await ref.get()).data() };
}

// ---------- Reporting income ----------

// entries: [{ date: 'yyyy-MM-dd', currency, amount, rate, gel }] (already in GEL),
// or [] for a zero-income month. The month's total is replaced, as the
// Telegram bot always did ("Finish" saves the month's total). The tax is
// not touched: AI Law types it in from rs.ge when filing.
// note: the client's own words, kept with the report (e.g. the chat message)
export async function reportIncome(client, { month, entries = [], source, by = '', note = '' }) {
  requireActive(client);
  checkMonth(month);
  const income = round2(entries.reduce((sum, e) => sum + Number(e.gel || 0), 0));
  const ref = monthRef(client.id, month);
  const before = (await ref.get()).data() || {};
  const record = {
    month,
    income,
    entries,
    source,
    reportedBy: by,
    note: String(note || '').slice(0, 2000),
    reportedAt: now(),
  };
  await ref.set(record, { merge: true });
  return { ...before, ...record, previousIncome: before.income ?? null };
}

// ---------- Reading ----------

export async function months(key, year) {
  let query = clientRef(key).collection('Months');
  if (year) query = query.where('month', '>=', `${year}-01`).where('month', '<=', `${year}-12`);
  return (await query.get()).docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function allClients() {
  return (await TOOL.collection('Clients').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
}

// ---------- Registering ----------

// From the Telegram bot: an existing registration ID gets the Telegram
// account linked; a new one becomes a pending client until it is verified
export async function register({ registrationId, name, telegramId, telegramUsername }) {
  const rid = cleanText(registrationId, 20, 'INVALID_REGISTRATION_ID').replace(/\s+/g, '');
  if (!/^\d{9,11}$/.test(rid)) throw new ApiError('INVALID_REGISTRATION_ID');
  const existing = await findClient({ registrationId: rid });
  const link = { telegramId: String(telegramId || ''), telegramUsername: telegramUsername || '', updatedAt: now() };
  if (existing) {
    await clientRef(existing.id).update(link);
    return { ...existing, ...link, isNew: false };
  }
  const fullName = cleanText(name, 100, 'INVALID_NAME').replace(/\s+/g, ' ');
  if (fullName.length < 3 || !/\p{L}/u.test(fullName)) throw new ApiError('INVALID_NAME');
  const record = {
    name: fullName,
    deliveryMethod: 'telegram',
    registrationId: rid,
    clientId: '',
    email: '',
    status: 'pending',
    active: true,
    serviceStart: '',
    outstandingDebt: 0,
    createdAt: now(),
    ...link,
  };
  await clientRef(rid).set(record);
  return { id: rid, ...record, isNew: true };
}

// After the identity check: a client record (verified) and a folder
export async function verify(key) {
  const client = await findClient({ key });
  if (!client) throw new ApiError('CLIENT_NOT_FOUND');
  let clientId = client.clientId;
  if (!clientId) {
    clientId = await newCode('ID', 'Clients');
    const words = client.name.split(/\s+/);
    const folder = clientFolder(clientId, client.name);
    await docAt('Clients/' + clientId).set({
      clientId,
      type: 'verified',
      status: 'active',
      role: 'client',
      firstName: words.length > 1 ? words[0] : client.name,
      lastName: words.length > 1 ? words.slice(1).join(' ') : '',
      displayName: client.name,
      email: client.email || '',
      emailVerified: false,
      phone: '',
      passport: '',
      idNumber: client.registrationId || '',
      address: '',
      notes: 'Registered through the 1% declarations Telegram bot',
      userId: '',
      providers: [],
      photoUrl: '',
      folder,
      createdAt: now(),
      updatedAt: now(),
      lastLoginAt: null,
    });
    await makeFolder(`${folder}/${FOLDER}`);
  }
  const changes = {
    clientId,
    status: 'active',
    serviceStart: client.serviceStart || reportingMonth(),
    ...(await pickLawyer(client.lawyerId)),
    updatedAt: now(),
  };
  await clientRef(client.id).update(changes);
  return { ...client, ...changes };
}

// ---------- Added or removed by AI Law ----------

// A new verified client record with its folder, for someone who isn't a
// client yet (same shape as accounts makes)
async function newClientRecord(name, idNumber, email, note) {
  const clientId = await newCode('ID', 'Clients');
  const words = name.split(/\s+/);
  const folder = clientFolder(clientId, name);
  await docAt('Clients/' + clientId).set({
    clientId,
    type: 'verified',
    status: 'active',
    role: 'client',
    firstName: words.length > 1 ? words[0] : name,
    lastName: words.length > 1 ? words.slice(1).join(' ') : '',
    displayName: name,
    email: email || '',
    emailVerified: false,
    phone: '',
    passport: '',
    idNumber: idNumber || '',
    address: '',
    notes: note,
    userId: '',
    providers: [],
    photoUrl: '',
    folder,
    createdAt: now(),
    updatedAt: now(),
    lastLoginAt: null,
  });
  return { id: clientId, folder, displayName: name };
}

// input: name, registrationId, clientId (an existing ID-… record, or empty
// for a new one), telegramId, email, serviceStart (yyyy-MM), deliveryMethod
export async function addClient(input) {
  const registrationId = cleanText(input.registrationId ?? '', 20).replace(/\s+/g, '');
  if (registrationId && !/^\d{9,11}$/.test(registrationId)) throw new ApiError('INVALID_REGISTRATION_ID');
  if (registrationId && (await findClient({ registrationId }))) throw new ApiError('ALREADY_ON_LIST');
  const telegramId = cleanText(input.telegramId ?? '', 20);
  if (telegramId && !/^-?\d+$/.test(telegramId)) throw new ApiError('INVALID_TELEGRAM_ID');
  const email = cleanText(input.email ?? '', 200).toLowerCase();
  const start = String(input.serviceStart || reportingMonth());
  checkMonth(start);
  const deliveryMethod = input.deliveryMethod === 'email' ? 'email' : 'telegram';

  let record;
  if (input.clientId) {
    const snap = await docAt('Clients/' + cleanText(input.clientId, 20)).get();
    if (!snap.exists) throw new ApiError('CLIENT_NOT_FOUND');
    record = { id: snap.id, ...snap.data() };
    if (await findClient({ clientId: record.id })) throw new ApiError('ALREADY_ON_LIST');
  } else {
    const name = cleanText(input.name, 100, 'INVALID_NAME').replace(/\s+/g, ' ');
    if (name.length < 3) throw new ApiError('INVALID_NAME');
    record = await newClientRecord(name, registrationId, email, 'Added to 1% declarations by AI Law');
  }
  const name = cleanText(input.name || record.displayName || '', 100, 'INVALID_NAME').replace(/\s+/g, ' ');
  if (record.folder) await makeFolder(`${record.folder}/${FOLDER}`);

  const key = registrationId || record.id;
  const client = {
    name,
    registrationId,
    clientId: record.id,
    email: email || record.email || '',
    telegramId,
    telegramUsername: '',
    deliveryMethod,
    status: 'active',
    active: true,
    serviceStart: start,
    endedAt: null,
    outstandingDebt: 0,
    orderNumber: '',
    duplicateOf: '',
    ...(await pickLawyer()),
    createdAt: now(),
  };
  await clientRef(key).set(client);
  return { id: key, ...client };
}

// Off the list completely, with every month; the client record stays (it
// may have other orders). files: also the client's SmallBusinessDeclarations folder
export async function deleteClient(key, files) {
  const client = await findClient({ key });
  if (!client) throw new ApiError('CLIENT_NOT_FOUND');
  const monthsSnap = await clientRef(client.id).collection('Months').get();
  for (let i = 0; i < monthsSnap.docs.length; i += 400) {
    const batch = db.batch();
    monthsSnap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  const drafts = await TOOL.collection('Drafts').where('key', '==', client.id).get();
  for (const d of drafts.docs) await d.ref.delete();
  await clientRef(client.id).delete();
  if (files && client.clientId) {
    const record = (await docAt('Clients/' + client.clientId).get()).data();
    if (record?.folder) await removeFolder(`${record.folder}/${FOLDER}`);
  }
  return { deleted: client.id, months: monthsSnap.size, files: !!files };
}

// An order deleted by AI Law: a client it put on the list comes off again,
// with their months and declaration files, as if it was never ordered; a
// client who was on the list before the order stays, only unlinked.
// → how many were taken off
export async function unenrol(order) {
  const linked = await TOOL.collection('Clients').where('orderNumber', '==', order.id || order.orderNumber).get();
  const placed = +(order.createdAt?.toDate?.() || order.createdAt || 0);
  let removed = 0;
  for (const d of linked.docs) {
    const c = d.data();
    // Older entries have no createdByOrder: made by the order if made after it
    const made = c.createdByOrder
      ? c.createdByOrder === (order.id || order.orderNumber)
      : placed && +(c.createdAt?.toDate?.() || 0) >= placed;
    if (made) {
      await deleteClient(d.id, true);
      removed++;
    } else {
      await d.ref.update({ orderNumber: '', updatedAt: now() });
    }
  }
  return removed;
}

// ---------- Enrolling from an order ----------

// A signed-in client ordered the service: they go on the list at once,
// active, with no verification and no wait for payment, and get their
// lawyer. Ordering again after ending the service starts it again on the
// same record; new declarations then go to the new order's folder.
// The folders come with the order's own (onOrderFolder, index.js).
export async function enrol(order, client, details = {}) {
  // The first month covered: the one the client reports now (last month),
  // the same month the order's steps work on (orders/steps.js)
  const month = reportingMonth();
  const registrationId = String(details.registrationId || '').replace(/\s+/g, '');
  const existing = await findClient({ clientId: client.id });
  // The same registration ID on another client's record is never joined
  // automatically: the new record is flagged for AI Law to sort out
  const other = registrationId && !existing ? await findClient({ registrationId }) : null;
  const duplicateOf = other && other.clientId !== client.id ? other.id : '';
  if (existing) {
    const changes = {
      status: 'active',
      endedAt: null,
      orderNumber: order.orderNumber,
      clientId: client.id,
      ...(await pickLawyer(existing.lawyerId)),
      updatedAt: now(),
    };
    if (registrationId && !existing.registrationId) changes.registrationId = registrationId;
    await clientRef(existing.id).update(changes);
    return { ...existing, ...changes };
  }
  const key = registrationId && !other && !(await clientRef(registrationId).get()).exists ? registrationId : client.id;
  const record = {
    name: order.customerName || client.displayName || '',
    registrationId,
    clientId: client.id,
    email: order.customerEmail || client.email || '',
    telegramId: '',
    telegramUsername: '',
    // A website client has an email, not (yet) a Telegram chat
    deliveryMethod: 'email',
    status: 'active',
    active: true,
    serviceStart: month,
    endedAt: null,
    outstandingDebt: 0,
    orderNumber: order.orderNumber,
    // Put on the list by this order: deleting the order takes them off again
    createdByOrder: order.orderNumber,
    duplicateOf,
    ...(await pickLawyer()),
    createdAt: now(),
  };
  await clientRef(key).set(record);
  return { id: key, ...record };
}
