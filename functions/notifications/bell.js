// ==========================================================
// Plugin: notifications (client, lawyer, admin)
// Each side reads its own part of the Notifications collection
// (notifications/communications.js): a lawyer by their lawyer code, a client by their client
// code, an admin by their admin record (Admins/{uid}).
//   notifications:list  the newest first, and how many are unread
//   notifications:read  marks some (ids) or all of them as read
// ==========================================================

import { ApiError } from '../shared/app.js';
import { listFor, markRead } from './communications.js';

function recipient(caller, side) {
  const id = side === 'lawyer' ? caller.lawyerId : side === 'admin' ? caller.admin?.id : caller.client?.id;
  if (!id) throw new ApiError('FORBIDDEN');
  return id;
}

const actions = (side) => ({
  'notifications:list': (caller, data) => listFor(side, recipient(caller, side), Math.min(Number(data.limit) || 100, 300)),
  'notifications:read': (caller, data) => markRead(side, recipient(caller, side), data.ids),
});

export default {
  id: 'notifications',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    'notifications:list': { says: "The person's notifications (the bell), newest first, and how many are unread" },
    'notifications:read': {
      says: 'Marks notifications as read (all of them when no ids are given)',
      fields: { ids: 'list the notification ids' },
      changes: true,
    },
  },
  sides: ['client', 'lawyer', 'admin'],
  actions: {
    client: actions('client'),
    lawyer: actions('lawyer'),
    admin: actions('admin'),
  },
};
