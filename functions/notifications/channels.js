// ==========================================================
// Plugin: communications (client + lawyer + admin)
// Each person's own channels (notifications/communications.js):
//   communications:get               their email, whether Telegram is
//                                    connected, and the channels AI Law uses
//   communications:telegram:link     a one-time link to the AI Law bot; they
//                                    press Start there and Telegram is connected
//   communications:telegram:unlink   disconnects it
// Admin also:
//   communications:settings:get      the channels, each on or off
//   communications:settings:set      { [channel]: true | false } (email stays on)
// Every side:
//   message:send   a message (and files) by email, and Telegram where the
//                  person connected it; from the chat or a button:
//     admin    to anyone: a client (ID-…), a lawyer (LW-…) or an address
//     lawyer   to a client of theirs (an order they work on, or a 1%
//              declarations client of theirs); the address stays hidden
//     client   to AI Law (every active admin)
//   files: [{ name, type, data (base64) }]
// ==========================================================

import { ApiError, cleanText, colAt, docAt, validEmail } from '../shared/app.js';
import { orderByNumber } from '../shared/records.js';
import { allClients, findClient } from '../services/declarations/data.js';
import {
  channelList,
  channelsOfRecord,
  notify,
  saveChannelSwitches,
  sentBy,
  telegramLink,
  unlinkTelegram,
} from './communications.js';

const COLLECTIONS = { client: 'Clients', lawyer: 'Staff', admin: 'Admins' };

// Whose record a caller's own channels are on
function ownId(caller, side) {
  const id = side === 'lawyer' ? caller.lawyerId : side === 'admin' ? caller.admin?.id || caller.uid : caller.client?.id;
  if (!id) throw new ApiError('PROFILE_NOT_FOUND');
  return id;
}

async function own(caller, side) {
  const snap = await docAt(`${COLLECTIONS[side]}/${ownId(caller, side)}`).get();
  return channelsOfRecord(snap.data());
}

// ---------- Sending a message ----------

const MAX_FILES = 5;
const MAX_BYTES = 15 * 1024 * 1024;

function filesOf(list) {
  const files = (Array.isArray(list) ? list : []).slice(0, MAX_FILES).map((f) => ({
    name: cleanText(f?.name || 'Document', 150),
    type: String(f?.type || 'application/octet-stream'),
    content: Buffer.from(String(f?.data || ''), 'base64'),
  }));
  if (files.reduce((n, f) => n + f.content.length, 0) > MAX_BYTES) throw new ApiError('FILE_TOO_LARGE');
  return files.filter((f) => f.content.length);
}

function messageOf(data) {
  const subject = cleanText(data.subject, 200);
  const text = cleanText(data.text, 10000);
  if (!subject || !text) throw new ApiError('INVALID_INPUT');
  return { subject, text, files: filesOf(data.files) };
}

const result = (to, sent) => ({ to, sentBy: sentBy(sent.channels) || 'the site only', message: `Sent to ${to}.` });

async function sendAsAdmin(caller, data, env) {
  const m = messageOf(data);
  const to = String(data.to || '').trim();
  const from = caller.admin?.displayName || 'AI Law';
  const base = { title: m.subject, body: m.text, files: m.files, emailSubject: m.subject, emailText: `${m.text}\n\n${from}\nAI Law LLC · www.ailaw.llc` };
  if (/^ID-/i.test(to)) return result(to, await notify({ ...base, audience: 'client', to: to.toUpperCase(), type: 'message.client' }, env));
  if (/^LW-/i.test(to)) return result(to, await notify({ ...base, audience: 'lawyer', to: to.toUpperCase(), type: 'message.lawyer' }, env));
  if (validEmail(to)) return result(to, await notify({ ...base, only: { email: to.toLowerCase() } }, env));
  throw new ApiError('INVALID_RECIPIENT');
}

// A lawyer writes only to a client they serve: an order of theirs, or a 1%
// declarations client of theirs
async function sendAsLawyer(caller, data, env) {
  const m = messageOf(data);
  let clientId = '';
  if (data.orderNumber) {
    const order = await orderByNumber(String(data.orderNumber));
    const mine = order && !(await colAt(`Orders/${order.orderNumber}/Assignments`).where('lawyerId', '==', caller.lawyerId).limit(1).get()).empty;
    if (!mine) throw new ApiError('ORDER_NOT_FOUND');
    clientId = order.clientId;
  } else if (data.clientKey) {
    // By key, or by the client's name among the lawyer's own 1% clients
    const key = String(data.clientKey).trim();
    let client = /^[A-Za-z0-9_-]{1,120}$/.test(key) ? await findClient({ key }) : null;
    if (!client || client.lawyerId !== caller.lawyerId) {
      const mine = (await allClients()).filter((c) => c.lawyerId === caller.lawyerId);
      const named = mine.filter((c) => String(c.name || '').trim().toLowerCase() === key.toLowerCase());
      client = named.length === 1 ? named[0] : null;
    }
    if (!client) throw new ApiError('CLIENT_NOT_FOUND');
    clientId = client.clientId;
  }
  if (!clientId) throw new ApiError('CLIENT_NOT_FOUND');
  const lawyer = (await docAt('Staff/' + caller.lawyerId).get()).data() || {};
  const name = [lawyer.firstName, lawyer.lastName].filter(Boolean).join(' ') || 'Your lawyer';
  const sent = await notify(
    {
      audience: 'client',
      to: clientId,
      type: 'message.client',
      title: m.subject,
      body: m.text,
      files: m.files,
      emailSubject: m.subject,
      emailText: `${m.text}\n\n${name}, your lawyer at AI Law\nAI Law LLC · www.ailaw.llc`,
    },
    env,
  );
  return result('the client', sent);
}

// A client writes to AI Law: every active admin hears it
async function sendAsClient(caller, data, env) {
  const m = messageOf(data);
  const who = caller.client?.displayName || caller.email || 'A client';
  const admins = (await colAt('Admins').where('status', '==', 'active').get()).docs;
  let any = { channels: {} };
  for (const a of admins) {
    any = await notify(
      {
        audience: 'admin',
        to: a.id,
        type: 'message.admin',
        title: `${who}: ${m.subject}`,
        body: m.text,
        files: m.files,
        emailText: `${m.text}\n\nFrom ${who} (${caller.client?.id || ''}, ${caller.email || ''})`,
      },
      env,
    );
  }
  return result('AI Law', any);
}

const SEND = { admin: sendAsAdmin, lawyer: sendAsLawyer, client: sendAsClient };

const actions = (side) => ({
  'communications:get': (caller) => own(caller, side),
  'communications:telegram:link': (caller, data, env) => telegramLink(side, ownId(caller, side), env),
  'communications:telegram:unlink': async (caller) => {
    await unlinkTelegram(side, ownId(caller, side));
    return own(caller, side);
  },
  'message:send': (caller, data, env) => SEND[side](caller, data, env),
});

export default {
  id: 'communications',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    'communications:get': { says: 'Their email, whether Telegram is connected, and which channels AI Law uses' },
    'communications:telegram:link': { says: 'A one-time link to connect Telegram: they open it and press Start' },
    'communications:telegram:unlink': { says: 'Disconnects their Telegram', changes: true },
    'communications:settings:get': { says: "AI Law's message channels, each on or off" },
    'message:send': {
      perSide: {
        admin: {
          says: 'Sends a message by email (and Telegram where connected), with files attached in the chat if wanted',
          fields: {
            to: 'a client code (ID-…), a lawyer code (LW-…) or an email address',
            subject: 'the subject',
            text: 'the message',
            files: 'files names of files attached in this chat, to send with it',
          },
          need: ['to', 'subject', 'text'],
          changes: true,
        },
        lawyer: {
          says:
            "Sends one of the lawyer's clients a message by email (and Telegram where connected), with files if wanted. " +
            "The client is named by an order the lawyer works on, or by their 1% declarations key; their address stays hidden",
          fields: {
            orderNumber: 'the order number (AIL-…), or',
            clientKey: "the 1% declarations client's key (from staff_declarations)",
            subject: 'the subject',
            text: 'the message',
            files: 'files names of files attached in this chat, to send with it',
          },
          need: ['subject', 'text'],
          changes: true,
        },
        client: {
          says: 'Sends AI Law a message (and files if wanted); the team answers by email',
          fields: {
            subject: 'the subject',
            text: 'the message',
            files: 'files names of files attached in this chat, to send with it',
          },
          need: ['subject', 'text'],
          changes: true,
        },
      },
    },
    'communications:settings:set': {
      says: "Switches AI Law's message channels on or off (email always stays on)",
      fields: { channels: 'object { telegram: true | false, … }' },
      need: ['channels'],
      changes: true,
    },
  },
  sides: ['client', 'lawyer', 'admin'],
  actions: {
    client: actions('client'),
    lawyer: actions('lawyer'),
    admin: {
      ...actions('admin'),
      'communications:settings:get': () => channelList(),
      'communications:settings:set': (caller, data) => saveChannelSwitches(data.channels || data, caller.email || ''),
    },
  },
};
