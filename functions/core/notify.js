// ==========================================================
// Core: notifications
// One collection, Notifications, with a part for each audience:
//   lawyer  recipientId = LW-…   (Staff)
//   admin   recipientId = ID-…   (Clients, role admin)
//   client  recipientId = ID-…   (Clients)
// A notification is always kept here (the site's bell and history) and is
// also sent through the channels its type and the recipient's settings
// switch on. A channel is one entry in CHANNELS: adding SMS, WhatsApp or
// push later means adding an entry, nothing else changes.
// Record: { audience, recipientId, recipientKey, type, title, body, link,
//           read, readAt, createdAt, channels: { email: 'sent' | 'skipped' | 'failed', … } }
// Settings live on the recipient's record:
//   notificationSettings: { [type]: { email: true|false, telegram: true|false } }
// ==========================================================

import { ApiError, cleanKey, db, iso, now } from './app.js';
import { sendMail } from './send.js';
import { sendMessage } from '../plugins/small-business-declarations/telegram-api.js';

const AUDIENCES = ['lawyer', 'admin', 'client'];

// Every kind of notification: who gets it and which channels are on by
// default (the site's own list is always on)
export const TYPES = Object.freeze({
  'assignment.new': { audience: 'lawyer', label: 'New assignments', email: true, telegram: true },
  'assignment.deadline': { audience: 'lawyer', label: 'Deadline reminders', email: true, telegram: true },
  'assignment.revision': { audience: 'lawyer', label: 'Revision requests', email: true, telegram: true },
  'assignment.approved': { audience: 'lawyer', label: 'Submission updates', email: false, telegram: false },
  'assignment.closed': { audience: 'lawyer', label: 'Closed assignments', email: true, telegram: false },
  'payment.paid': { audience: 'lawyer', label: 'Payments', email: true, telegram: false },
  // Order auctions (core/auction.js)
  'auction.new': { audience: 'lawyer', label: 'New orders to bid on', email: true, telegram: true },
  'auction.outbid': { audience: 'lawyer', label: 'Outbid on an order', email: false, telegram: true },
  'auction.closed': { audience: 'lawyer', label: 'Orders given to another lawyer', email: true, telegram: false },
  'auction.attention': { audience: 'admin', label: 'Orders no lawyer could take', email: true, telegram: false },
  'order.assigned': { audience: 'client', label: 'A lawyer assigned to your order', email: true, telegram: false },
  'order.step': { audience: 'client', label: 'Steps completed on your orders', email: false, telegram: false },
  'order.update': { audience: 'client', label: 'Updates on your orders', email: true, telegram: false },
  'order.blocked': { audience: 'client', label: 'Orders on hold', email: true, telegram: false },
});

// ---------- Channels ----------

// Each channel: send(recipient, notification, env) → true when sent,
// false when it can't reach this recipient (no address, not connected)
const CHANNELS = {
  email: async (recipient, n, env) => {
    if (!recipient.email) return false;
    const text = n.emailText || [n.title, '', n.body, n.link ? '\n' + n.link : '', '', 'AI Law LLC · www.ailaw.llc'].join('\n');
    await sendMail({ to: recipient.email, subject: n.emailSubject || `AI Law — ${n.title}`, text }, env.secrets);
    return true;
  },
  telegram: async (recipient, n, env) => {
    if (!recipient.telegramChatId || !env.telegramToken) return false;
    const text = [n.title, n.body, n.link].filter(Boolean).join('\n\n');
    await sendMessage(env.telegramToken, recipient.telegramChatId, text, null, false);
    return true;
  },
};

// ---------- Recipients ----------

async function recipientOf(audience, recipientId) {
  const path = audience === 'lawyer' ? 'Staff/' : audience === 'admin' ? 'Admins/' : 'Clients/';
  const snap = await db.doc(path + recipientId).get();
  if (!snap.exists) return null;
  const r = snap.data();
  return {
    email: String(r.email || '').trim(),
    telegramChatId: String(r.telegramChatId || r.telegramId || '').trim(),
    settings: r.notificationSettings && typeof r.notificationSettings === 'object' ? r.notificationSettings : {},
  };
}

// Which channels are on for this type, after the recipient's own choices
export function channelsFor(type, settings = {}) {
  const defaults = TYPES[type] || {};
  const own = settings[type] || {};
  return Object.keys(CHANNELS).filter((c) => (typeof own[c] === 'boolean' ? own[c] : defaults[c] === true));
}

// The settings a recipient sees: every type of their audience, each channel on or off
export function settingsView(audience, settings = {}) {
  return Object.entries(TYPES)
    .filter(([, t]) => t.audience === audience)
    .map(([type, t]) => ({
      type,
      label: t.label,
      channels: Object.fromEntries(Object.keys(CHANNELS).map((c) => [c, channelsFor(type, settings).includes(c)])),
    }));
}

// Only known types and channels are kept
export function cleanSettings(audience, input) {
  if (!input || typeof input !== 'object') throw new ApiError('INVALID_SETTING');
  const clean = {};
  for (const [type, t] of Object.entries(TYPES)) {
    if (t.audience !== audience || !input[type] || typeof input[type] !== 'object') continue;
    clean[type] = Object.fromEntries(
      Object.keys(CHANNELS)
        .filter((c) => typeof input[type][c] === 'boolean')
        .map((c) => [c, input[type][c]]),
    );
  }
  return clean;
}

// ---------- Sending ----------

// n = { audience, to (recipientId), type, title, body?, link?, emailSubject?, emailText? }
// Saves the notification, then tries each channel; a channel that fails is
// recorded and never breaks the work that caused the notification.
export async function notify(n, env) {
  if (!AUDIENCES.includes(n.audience) || !n.to || !n.title) return null;
  const record = {
    audience: n.audience,
    recipientId: n.to,
    recipientKey: `${n.audience}:${n.to}`,
    type: n.type || 'general',
    title: String(n.title).slice(0, 200),
    body: String(n.body || '').slice(0, 2000),
    link: String(n.link || ''),
    read: false,
    readAt: null,
    createdAt: now(),
    channels: {},
  };
  const ref = await db.collection('Notifications').add(record);

  try {
    const recipient = await recipientOf(n.audience, n.to);
    if (recipient) {
      for (const channel of channelsFor(record.type, recipient.settings)) {
        try {
          record.channels[channel] = (await CHANNELS[channel](recipient, { ...record, ...n }, env)) ? 'sent' : 'skipped';
        } catch (err) {
          console.error(`notify ${channel}`, err);
          record.channels[channel] = 'failed';
        }
      }
      await ref.update({ channels: record.channels });
    }
  } catch (err) {
    console.error('notify', err);
  }
  return ref.id;
}

// ---------- Reading ----------

function toNotification(id, n) {
  return {
    id,
    type: n.type,
    title: n.title,
    body: n.body || '',
    link: n.link || '',
    read: n.read === true,
    createdAt: iso(n.createdAt),
  };
}

// The newest first; one equality filter, so no extra index is needed
export async function listFor(audience, recipientId, limit = 100) {
  const snap = await db.collection('Notifications').where('recipientKey', '==', `${audience}:${recipientId}`).get();
  const all = snap.docs
    .map((d) => toNotification(d.id, d.data()))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { notifications: all.slice(0, limit), unread: all.filter((n) => !n.read).length };
}

// ids: the ones to mark as read; none = all of them
export async function markRead(audience, recipientId, ids) {
  const key = `${audience}:${recipientId}`;
  const snap = await db.collection('Notifications').where('recipientKey', '==', key).where('read', '==', false).get();
  const wanted = Array.isArray(ids) && ids.length ? new Set(ids.map((id) => cleanKey(id))) : null;
  const batch = db.batch();
  snap.docs.filter((d) => !wanted || wanted.has(d.id)).forEach((d) => batch.update(d.ref, { read: true, readAt: now() }));
  await batch.commit();
  return listFor(audience, recipientId);
}
