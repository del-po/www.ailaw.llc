// ==========================================================
// Core: communications
// The one way AI Law reaches anyone (clients, lawyers, admins, or just an
// address): texts and documents, through these channels:
//   site      the website's own list (the bell): always kept, texts only
//   email     texts and documents; always on, nobody can switch it off
//   telegram  texts and documents, through the AI Law bot (today the 1%
//             declarations bot); only to people who connected it
//             (notifications/communications.js: telegram links) and only while AI
//             Law has it switched on (Settings/communications)
// A new channel (SMS, WhatsApp …) is one more entry in CHANNELS.
//
// Who gets what:
//   clients   everything by email, plus every other channel they connected
//             (and the service allows: Services/{id}.channels)
//   lawyers,  per kind of notification (TYPES), with their own choices
//   admins    (notificationSettings on their record)
// A record's contacts: email, and telegram { chatId, username, connectedAt }
// (older records: telegramChatId / telegramId).
// Notifications: { audience, recipientId, recipientKey, type, title, body,
//   link, read, readAt, createdAt, files [names],
//   channels: { email: 'sent' | 'skipped' | 'failed', … } }
// ==========================================================

import { ApiError, cleanKey, db, iso, now, uuid, colAt, docAt } from '../shared/app.js';
import { sendMail } from './email.js';
import { setting, forget } from '../shared/records.js';
import { getMe, sendDocument, sendMessage } from '../services/declarations/telegram-api.js';

const AUDIENCES = ['lawyer', 'admin', 'client'];
const COLLECTIONS = { client: 'Clients', lawyer: 'Staff', admin: 'Admins' };

// Every kind of notification: who gets it and which channels are on by
// default for lawyers and admins (clients: see above)
export const TYPES = Object.freeze({
  'assignment.new': { audience: 'lawyer', label: 'New assignments', email: true, telegram: true },
  'assignment.deadline': { audience: 'lawyer', label: 'Deadline reminders', email: true, telegram: true },
  'assignment.revision': { audience: 'lawyer', label: 'Revision requests', email: true, telegram: true },
  'assignment.approved': { audience: 'lawyer', label: 'Submission updates', email: false, telegram: false },
  'assignment.closed': { audience: 'lawyer', label: 'Closed assignments', email: true, telegram: false },
  'payment.paid': { audience: 'lawyer', label: 'Payments', email: true, telegram: false },
  // Order auctions (orders/assignment/auction.js)
  'auction.new': { audience: 'lawyer', label: 'New orders to bid on', email: true, telegram: true },
  'auction.outbid': { audience: 'lawyer', label: 'Outbid on an order', email: false, telegram: true },
  'auction.closed': { audience: 'lawyer', label: 'Orders given to another lawyer', email: true, telegram: false },
  'auction.attention': { audience: 'admin', label: 'Orders no lawyer could take', email: true, telegram: false },
  'message.client': { audience: 'client', label: 'Messages from AI Law or your lawyer', email: true, telegram: true },
  'message.lawyer': { audience: 'lawyer', label: 'Messages from AI Law', email: true, telegram: true },
  'message.admin': { audience: 'admin', label: 'Messages to AI Law from clients and lawyers', email: true, telegram: false },
  'order.assigned': { audience: 'client', label: 'A lawyer assigned to your order', email: true, telegram: false },
  'order.step': { audience: 'client', label: 'Steps completed on your orders', email: false, telegram: false },
  'order.update': { audience: 'client', label: 'Updates on your orders', email: true, telegram: false },
  'order.blocked': { audience: 'client', label: 'Orders on hold', email: true, telegram: false },
  'declaration.delivered': { audience: 'client', label: 'Your 1% declarations', email: true, telegram: true },
  'declaration.reminder': { audience: 'client', label: 'Reminders to report income', email: true, telegram: true },
  'declaration.missing': { audience: 'lawyer', label: '1% clients who have not reported income', email: true, telegram: true },
  'declaration.missing.admin': { audience: 'admin', label: '1% clients with no lawyer who have not reported income', email: true, telegram: false },
  'declaration.income': { audience: 'lawyer', label: 'Income reported or changed by your 1% clients', email: true, telegram: true },
  'declaration.ended': { audience: 'lawyer', label: 'Your 1% clients who cancel', email: true, telegram: true },
  'declaration.ended.admin': { audience: 'admin', label: '1% clients with no lawyer who cancel', email: true, telegram: false },
  'declaration.income.admin': { audience: 'admin', label: 'Income reported or changed by 1% clients with no lawyer', email: true, telegram: false },
  'general': { audience: 'client', label: 'Messages from AI Law', email: true, telegram: true },
});

// ---------- Channels ----------

// Each channel: what it carries, and send(contact, message, env) → true when
// sent, false when it can't reach this contact (no address, not connected).
// message: { title, body, link, files: [{ name, content (Buffer), type }],
//            emailSubject?, emailText?, telegramText? (HTML),
//            telegramKeyboard? (buttons under a text, the bot's own) }
export const CHANNELS = {
  email: {
    label: 'Email',
    texts: true,
    documents: true,
    required: true,
    send: async (contact, m, env) => {
      if (!contact.email) return false;
      const text = m.emailText || [m.title, '', m.body, m.link ? '\n' + m.link : '', '', 'AI Law LLC · www.ailaw.llc'].join('\n');
      await sendMail(
        {
          to: contact.email,
          subject: m.emailSubject || `AI Law — ${m.title}`,
          text,
          attachments: (m.files || []).map((f) => ({ filename: f.name, content: f.content, contentType: f.type || 'application/octet-stream' })),
        },
        env.secrets,
      );
      return true;
    },
  },
  telegram: {
    label: 'Telegram',
    texts: true,
    documents: true,
    send: async (contact, m, env) => {
      if (!contact.telegramChatId || !env.telegramToken) return false;
      const html = !!m.telegramText;
      const text = m.telegramText || [m.title, m.body, m.link].filter(Boolean).join('\n\n');
      const files = m.files || [];
      if (!files.length) {
        await sendMessage(env.telegramToken, contact.telegramChatId, text, m.telegramKeyboard || null, html);
        return true;
      }
      // The text goes with the first document
      for (const [i, f] of files.entries()) {
        await sendDocument(env.telegramToken, contact.telegramChatId, f, i === 0 ? text : '', html);
      }
      return true;
    },
  },
};

// ---------- AI Law's own switches (Admin Panel) ----------

// Settings/communications.values: { [channel]: true | false }; email can't
// be switched off; a channel not set is on
export async function channelSwitches() {
  const saved = (await setting('communications')).values || {};
  return Object.fromEntries(Object.entries(CHANNELS).map(([key, c]) => [key, c.required ? true : saved[key] !== false]));
}

export async function saveChannelSwitches(input, by = '') {
  if (!input || typeof input !== 'object') throw new ApiError('INVALID_SETTING');
  const current = await channelSwitches();
  for (const [key, c] of Object.entries(CHANNELS)) {
    if (!c.required && typeof input[key] === 'boolean') current[key] = input[key];
  }
  await docAt('Settings/communications').set({ values: current, updatedAt: now(), updatedBy: by }, { merge: true });
  forget('setting:communications');
  return channelList();
}

// The channels, for the panel and the profile pages
export async function channelList() {
  const on = await channelSwitches();
  return Object.entries(CHANNELS).map(([key, c]) => ({
    key,
    label: c.label,
    texts: c.texts,
    documents: c.documents,
    required: !!c.required,
    enabled: on[key],
  }));
}

// A service may limit its channels (Services/{id}.channels, e.g. ["email",
// "telegram"]); email always stays. service: its id, or "plugin:<tool>" for
// the service run by that tool (e.g. "plugin:small-business-declarations")
async function serviceAllows(service) {
  if (!service) return null;
  let data;
  if (String(service).startsWith('plugin:')) {
    const found = await colAt('Services').where('plugin', '==', service.slice(7)).limit(1).get();
    data = found.docs[0]?.data();
  } else data = (await docAt('Services/' + service).get()).data();
  const list = data?.channels;
  return Array.isArray(list) && list.length ? new Set(['email', ...list]) : null;
}

// ---------- Recipients ----------

export const contactsOf = (r) => ({
  email: String(r?.email || '').trim(),
  telegramChatId: String(r?.telegram?.chatId || r?.telegramChatId || r?.telegramId || '').trim(),
});

async function recipientOf(audience, recipientId) {
  const snap = await docAt(`${COLLECTIONS[audience]}/${recipientId}`).get();
  if (!snap.exists) return null;
  const r = snap.data();
  return {
    ...contactsOf(r),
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

// n = { audience, to (recipient's id), type, title, body?, link?,
//       files?: [{ name, content (Buffer), type }], serviceId?,
//       emailSubject?, emailText?, telegramText?, telegramKeyboard?,
//       contact?: { email, telegramChatId }   fills in what the record lacks
//       only?: { email, telegramChatId }      sends only there (e.g. tests),
//                                             without a website entry }
// The website entry is saved first (when there is a recipient), then each
// channel is tried; a channel that fails is recorded and never breaks the
// work that caused the message. → { id, channels }
export async function notify(n, env) {
  if (!n.title) return null;
  const audience = AUDIENCES.includes(n.audience) ? n.audience : 'client';
  const record = {
    audience,
    recipientId: n.to || '',
    recipientKey: `${audience}:${n.to || ''}`,
    type: n.type || 'general',
    title: String(n.title).slice(0, 200),
    body: String(n.body || '').slice(0, 2000),
    link: String(n.link || ''),
    files: (n.files || []).map((f) => f.name),
    read: false,
    readAt: null,
    createdAt: now(),
    channels: {},
  };
  const ref = n.to && !n.only ? await colAt(notificationsOf(audience, n.to)).add(record) : null;

  try {
    const recipient = n.only ? null : n.to ? await recipientOf(audience, n.to) : null;
    const contact = n.only || {
      email: recipient?.email || n.contact?.email || '',
      telegramChatId: recipient?.telegramChatId || n.contact?.telegramChatId || '',
    };
    const on = await channelSwitches();
    const allowed = await serviceAllows(n.serviceId);
    // Clients: every channel they have; lawyers and admins: their choices
    const wanted = audience === 'client' || n.only
      ? Object.keys(CHANNELS)
      : channelsFor(record.type, recipient?.settings || {});
    for (const channel of wanted) {
      if (!on[channel] || (allowed && !allowed.has(channel))) continue;
      try {
        record.channels[channel] = (await CHANNELS[channel].send(contact, { ...record, ...n }, env)) ? 'sent' : 'skipped';
      } catch (err) {
        console.error(`communications ${channel}`, err);
        record.channels[channel] = 'failed';
      }
    }
    if (ref) await ref.update({ channels: record.channels });
  } catch (err) {
    console.error('communications', err);
  }
  return { id: ref?.id || '', channels: record.channels };
}

// The channels a message went out by, e.g. "email, telegram"
export const sentBy = (channels) => Object.keys(channels || {}).filter((c) => channels[c] === 'sent').join(', ');

// ---------- Connecting Telegram ----------

// A one-time link: the person opens the bot with it and presses Start; the
// bot (services/declarations/telegram.js) calls linkTelegram.
// TelegramLinks/{code}: { audience, id, createdAt, expiresAt } (30 minutes)
const LINK_MINUTES = 30;
let botName = '';

async function botUsername(env) {
  if (!botName && env.telegramToken) botName = (await getMe(env.telegramToken)).username;
  return botName;
}

export async function telegramLink(audience, id, env) {
  if (!AUDIENCES.includes(audience) || !id) throw new ApiError('FORBIDDEN');
  if (!(await channelSwitches()).telegram) throw new ApiError('CHANNEL_OFF');
  const name = await botUsername(env);
  if (!name) throw new ApiError('NO_TELEGRAM_BOT');
  const code = uuid().replace(/-/g, '').slice(0, 24);
  await docAt('TelegramLinks/' + code).set({
    audience,
    id,
    createdAt: now(),
    expiresAt: new Date(Date.now() + LINK_MINUTES * 60 * 1000),
  });
  return { url: `https://t.me/${name}?start=link_${code}`, minutes: LINK_MINUTES };
}

// From the bot: "/start link_<code>". → the record's name, or '' when the
// link is unknown or too old
export async function linkTelegram(code, from, chatId) {
  const ref = docAt('TelegramLinks/' + cleanKey(code, 'LINK_NOT_FOUND'));
  const link = (await ref.get()).data();
  await ref.delete();
  if (!link || +(link.expiresAt?.toDate?.() || 0) < Date.now()) return '';
  const record = docAt(`${COLLECTIONS[link.audience]}/${link.id}`);
  const snap = await record.get();
  if (!snap.exists) return '';
  await record.update({
    telegram: { chatId: String(chatId), username: from?.username || '', connectedAt: now() },
    updatedAt: now(),
  });
  const r = snap.data();
  return r.firstName || r.displayName || 'there';
}

export async function unlinkTelegram(audience, id) {
  if (!AUDIENCES.includes(audience) || !id) throw new ApiError('FORBIDDEN');
  await docAt(`${COLLECTIONS[audience]}/${id}`).update({ telegram: null, telegramChatId: '', updatedAt: now() });
}

// What a person sees about their own channels
export async function channelsOfRecord(r) {
  const list = await channelList();
  return {
    email: String(r?.email || ''),
    telegram: r?.telegram?.chatId ? { username: r.telegram.username || '', connectedAt: iso(r.telegram.connectedAt) } : null,
    channels: list.filter((c) => c.enabled),
  };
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

// Each person's notifications live in their own record: a client's in
// Clients/{id}, a lawyer's in their provider record, an admin's in theirs
export const notificationsOf = (audience, recipientId) =>
  `${COLLECTIONS[audience] || 'Clients'}/${cleanKey(recipientId)}/Notifications`;

// The newest first
export async function listFor(audience, recipientId, limit = 100) {
  const snap = await colAt(notificationsOf(audience, recipientId)).get();
  const all = snap.docs
    .map((d) => toNotification(d.id, d.data()))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { notifications: all.slice(0, limit), unread: all.filter((n) => !n.read).length };
}

// ids: the ones to mark as read; none = all of them
export async function markRead(audience, recipientId, ids) {
  const snap = await colAt(notificationsOf(audience, recipientId)).where('read', '==', false).get();
  const wanted = Array.isArray(ids) && ids.length ? new Set(ids.map((id) => cleanKey(id))) : null;
  const batch = db.batch();
  snap.docs.filter((d) => !wanted || wanted.has(d.id)).forEach((d) => batch.update(d.ref, { read: true, readAt: now() }));
  await batch.commit();
  return listFor(audience, recipientId);
}
