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
// ==========================================================

import { ApiError, docAt } from '../shared/app.js';
import {
  channelList,
  channelsOfRecord,
  saveChannelSwitches,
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

const actions = (side) => ({
  'communications:get': (caller) => own(caller, side),
  'communications:telegram:link': (caller, data, env) => telegramLink(side, ownId(caller, side), env),
  'communications:telegram:unlink': async (caller) => {
    await unlinkTelegram(side, ownId(caller, side));
    return own(caller, side);
  },
});

export default {
  id: 'communications',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    'communications:get': { says: 'Their email, whether Telegram is connected, and which channels AI Law uses' },
    'communications:telegram:link': { says: 'A one-time link to connect Telegram: they open it and press Start' },
    'communications:telegram:unlink': { says: 'Disconnects their Telegram', changes: true },
    'communications:settings:get': { says: "AI Law's message channels, each on or off" },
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
