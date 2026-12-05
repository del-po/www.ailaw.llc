// ==========================================================
// Small business declarations: the lawyer's side (Workspace)
// A lawyer of the service sees only their own clients (lawyerId on the
// list, data.js) and, per month, types in the income and the tax from
// rs.ge and uploads the filed declaration, which is delivered to the
// client the same way as from the Admin Panel (delivery.js).
// The actions are on the lawyer door (orders/assignment/lawyer-assignments):
//   staff:declarations          { year } → the lawyer's clients and months
//   staff:declarations:month    { key, month, income?, tax? }
//   staff:declarations:deliver  { key, month, file? } (no file: send the
//                               month's declaration again)
// ==========================================================

import { ApiError } from '../../shared/app.js';
import { allClients, findClient, months, reportingMonth, saveMonth, settings } from './data.js';
import { deliver } from './delivery.js';
import { toClient, toMonth } from './declarations.js';

const yearOf = (value) => (/^\d{4}$/.test(String(value || '')) ? String(value) : reportingMonth().slice(0, 4));

// The lawyer's own clients only; anyone else's is "not found". Found by key,
// or (from the chat) by the client's exact name among their own clients
async function ownClient(lawyerId, key) {
  const text = String(key || '').trim();
  let client = /^[A-Za-z0-9_-]{1,120}$/.test(text) ? await findClient({ key: text }) : null;
  if (!client || client.lawyerId !== lawyerId) {
    const named = (await allClients()).filter(
      (c) => c.lawyerId === lawyerId && String(c.name || '').trim().toLowerCase() === text.toLowerCase(),
    );
    client = named.length === 1 ? named[0] : null;
  }
  if (!client || !lawyerId || client.lawyerId !== lawyerId) throw new ApiError('CLIENT_NOT_FOUND');
  if (client.status === 'pending') throw new ApiError('VERIFICATION_PENDING');
  return client;
}

// The year's sheet: every client of theirs with figures in that year or
// still active then; ended ones stay in the years they have figures for.
// Contacts stay with AI Law: the lawyer gets names, IDs, figures and debt.
export async function lawyerSheet(lawyerId, data = {}) {
  const year = yearOf(data.year);
  const current = reportingMonth().slice(0, 4);
  const cfg = await settings();
  const clients = [];
  for (const c of await allClients()) {
    if (c.lawyerId !== lawyerId || c.status === 'pending') continue;
    const list = await months(c.id, year);
    const started = !c.serviceStart || c.serviceStart.slice(0, 4) <= year;
    if (!list.length && !(c.status !== 'ended' && year >= current && started)) continue;
    const { key, name, registrationId, status, serviceStart, outstandingDebt, months: m } = toClient(c, list);
    clients.push({ key, name, registrationId, status, serviceStart, outstandingDebt, months: m });
  }
  return {
    year,
    reportingMonth: reportingMonth(),
    sending: cfg.sending,
    clients: clients.sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// How many active clients the lawyer has (for the service's card)
export async function lawyerClientCount(lawyerId) {
  return (await allClients()).filter((c) => c.lawyerId === lawyerId && c.status === 'active').length;
}

export async function lawyerSetMonth(lawyerId, data) {
  const client = await ownClient(lawyerId, data.key);
  const month = await saveMonth(client, String(data.month || ''), { income: data.income, tax: data.tax }, lawyerId);
  return toMonth(month);
}

export async function lawyerDeliver(lawyerId, data, env) {
  const client = await ownClient(lawyerId, data.key);
  return deliver(client.id, String(data.month || ''), data.file || null, env, lawyerId);
}
