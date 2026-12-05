// ==========================================================
// Core: records (live business data in Firestore)
//   Clients/{ID-XXXXXX}     one per client: user, verified or guest
//   Staff/{LW-XXXXXX}       one per lawyer
//   Services/{slug}         the catalogue
//   Orders/{AIL-…}          + Items, Steps, Assignments inside each order
//   Chat/{id}               + Messages
//   Settings/{name}         chat, categories, and one record per door
// Reads that change rarely (settings, services) are kept for a minute.
// ==========================================================

import { ApiError, COMPANY, COMPANY_DEFAULTS, db, toDate, today, colAt, docAt } from './app.js';

const cache = new Map();

// The value of build(), kept for `seconds`
export async function cached(key, seconds, build) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await build();
  cache.set(key, { value, until: Date.now() + seconds * 1000 });
  return value;
}

export const forget = (key) => cache.delete(key);

const data = (snap) => (snap.exists ? { id: snap.id, ...snap.data() } : null);
const all = (snap) => snap.docs.filter((d) => d.id !== '_template').map((d) => ({ id: d.id, ...d.data() }));

export { all as docs, data as doc };

// ---------- Settings ----------

export async function setting(name) {
  return cached('setting:' + name, 60, async () => data(await docAt('Settings/' + name).get()) || {});
}

// Settings → company over the defaults in shared/app.js: empty values keep the default
export async function refreshCompany() {
  const saved = (await setting('company')).values || {};
  const given = Object.fromEntries(
    Object.entries(saved).filter(([k, v]) => k in COMPANY_DEFAULTS && typeof v === 'string' && v.trim()),
  );
  Object.assign(COMPANY, COMPANY_DEFAULTS, given);
}

// Settings → platform: switches that change how the whole site behaves
export async function platform() {
  const values = (await setting('platform')).values || {};
  return { orderingOpen: values.orderingOpen !== false, orderingPausedText: values.orderingPausedText || '' };
}

// Settings → chat: provider, model, limits, bank details
export async function chatSettings() {
  return (await setting('chat')).values || {};
}

// ---------- Clients ----------

export async function clientByUid(uid) {
  if (!uid) return null;
  const snap = await colAt('Clients').where('userId', '==', uid).limit(1).get();
  return snap.empty ? null : data(snap.docs[0]);
}

export async function clientById(clientId) {
  return clientId ? data(await docAt('Clients/' + clientId).get()) : null;
}

// A guest or verified client without an account, found by email
export async function clientByEmail(email) {
  const wanted = String(email || '').trim().toLowerCase();
  if (!wanted) return null;
  const snap = await colAt('Clients').where('email', '==', wanted).get();
  return all(snap)[0] || null;
}

// guest 0 (no account), user 1 (account), verified 2 (passport checked)
export const LEVELS = Object.freeze({ guest: 0, user: 1, verified: 2 });

export function clientLevel(client) {
  if (!client) return 0;
  if (client.type === 'verified') return 2;
  return client.userId ? 1 : 0;
}

// ---------- Lawyers ----------

export async function lawyerById(lawyerId) {
  return lawyerId ? data(await docAt('Staff/' + lawyerId).get()) : null;
}

// ---------- Services ----------

// Every service, kept for a minute; the price check uses the live record
export async function services() {
  return cached('services', 60, async () => all(await colAt('Services').get()));
}

export async function serviceBySlug(slug) {
  return (await services()).find((s) => s.serviceId === slug) || null;
}

// Every price a service has had (Services/{slug}/PriceHistory), for the
// price trend in Analytics: written when a service is made and whenever its
// price changes
export async function recordPrice(serviceId, price, currency, caller) {
  await colAt(`Services/${serviceId}/PriceHistory`).add({
    price: Number(price) || 0,
    currency: currency || 'GEL',
    at: new Date(),
    by: caller?.email || '',
  });
}

// Price today: the discount applies between discountStart and discountEnd (inclusive)
export function priceOf(service) {
  const price = Number(service.price) || 0;
  const discounted = Number(service.discountedPrice) || 0;
  const start = toDate(service.discountStart);
  const end = toDate(service.discountEnd);
  const day = today();
  const onSale =
    discounted > 0 &&
    discounted < price &&
    (!start || day >= start.toISOString().slice(0, 10)) &&
    (!end || day <= end.toISOString().slice(0, 10));
  return { price, finalPrice: onSale ? discounted : price, onSale };
}

// ---------- Orders ----------

export async function orderByNumber(orderNumber) {
  return orderNumber ? data(await docAt('Orders/' + orderNumber).get()) : null;
}

// Orders also have a uuid (orderId), which the website uses in links
export async function orderById(orderId) {
  const snap = await colAt('Orders').where('orderId', '==', String(orderId)).limit(1).get();
  return snap.empty ? null : data(snap.docs[0]);
}

// The order's steps. An ongoing (monthly) order keeps a set of steps per
// month (each step has cycle: 'yyyy-MM'): only the latest month's are
// returned, unless allCycles.
export async function orderSteps(orderNumber, { allCycles = false } = {}) {
  const snap = await colAt(`Orders/${orderNumber}/Steps`).orderBy('stepNo').get();
  const list = all(snap);
  if (allCycles) return list;
  const cycles = list.map((s) => s.cycle).filter(Boolean).sort();
  return cycles.length ? list.filter((s) => s.cycle === cycles.at(-1)) : list;
}

export async function orderItems(orderNumber) {
  return all(await colAt(`Orders/${orderNumber}/Items`).get());
}

export async function requireOrder(orderNumber) {
  const order = await orderByNumber(orderNumber);
  if (!order) throw new ApiError('ORDER_NOT_FOUND');
  return order;
}

// ---------- Chats ----------

// One conversation by its id, wherever it lives: { id, ref, ...data } or null
export async function chatById(conversationId) {
  if (!conversationId) return null;
  const snap = await db.collectionGroup('Chats').where('conversationId', '==', String(conversationId)).limit(1).get();
  const d = snap.docs[0];
  return d ? { id: d.id, ref: d.ref, ...d.data() } : null;
}
