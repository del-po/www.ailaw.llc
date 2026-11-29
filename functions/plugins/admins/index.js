// ==========================================================
// Plugin: admins (admin)
// Admins are clients with role 'admin' (core/guard.js); there is no
// separate admins collection. Each admin has an adminLevel (superadmin or
// admin) and permissions.
//   admins:me        the signed-in admin's own profile
//   admins:updateMe  their own name, phone, photo (the email is the login's:
//                    it changes in Profile → Settings)
//   admins:list      every admin                         (superadmin only)
//   admins:set       makes a client an admin or takes it away; sets
//                    adminLevel and permissions          (superadmin only)
//   admins:add       adds an admin by client code or email (superadmin only):
//                    a client with an account becomes admin at once; an email
//                    with no account gets a login and an invite (AdminInvites),
//                    and becomes admin at its first sign-in (plugins/accounts)
// A new admin is emailed the admin login page (/admin/login): the site's
// general login signs in clients only.
// A superadmin can't take away their own superadmin level, so the panel
// always keeps one.
// ==========================================================

import { getAuth } from 'firebase-admin/auth';
import { ApiError, cleanKey, cleanText, db, iso, now } from '../../core/app.js';
import { publicUrl, savePicture } from '../../core/files.js';
import { PERMISSIONS, permissionsOf, requireSuperadmin } from '../../core/guard.js';
import { clientByEmail, clientById, clientByUid, docs } from '../../core/records.js';
import { mail } from '../../core/steps.js';

const LEVELS = ['superadmin', 'admin'];
const OWN_FIELDS = { firstName: 80, lastName: 80, displayName: 160, phone: 40 };

function toAdmin(c) {
  return {
    clientId: c.id,
    firstName: c.firstName || '',
    lastName: c.lastName || '',
    displayName: c.displayName || '',
    email: c.email || '',
    phone: c.phone || '',
    photoUrl: c.photoUrl || '',
    role: c.role || 'client',
    adminLevel: c.role === 'admin' ? (c.adminLevel === 'superadmin' ? 'superadmin' : 'admin') : '',
    permissions: c.role === 'admin' ? permissionsOf(c) : {},
    status: c.status || 'active',
    lastLoginAt: iso(c.lastLoginAt),
    createdAt: iso(c.createdAt),
  };
}

// ---------- Own profile ----------

async function me(caller) {
  const client = await clientById(caller.client?.id);
  if (!client) throw new ApiError('PROFILE_NOT_FOUND');
  return { ...toAdmin(client), permissionList: permissionList() };
}

async function updateMe(caller, data) {
  const client = await clientById(caller.client?.id);
  if (!client) throw new ApiError('PROFILE_NOT_FOUND');
  const changes = {};
  for (const [key, max] of Object.entries(OWN_FIELDS)) {
    if (data[key] !== undefined) changes[key] = cleanText(data[key], max, 'INVALID_PROFILE_DATA');
  }
  // A new photo: saved in Storage, the record keeps its public link
  if (data.photo) {
    const path = await savePicture('admins/' + client.id, data.photo);
    changes.photoUrl = await publicUrl(path);
  }
  if (data.removePhoto === true) changes.photoUrl = '';
  if (!Object.keys(changes).length) throw new ApiError('NOTHING_TO_CHANGE');
  changes.updatedAt = now();
  await db.doc('Clients/' + client.id).update(changes);
  return me(caller);
}

// ---------- Every admin (superadmin) ----------

const permissionList = () => Object.entries(PERMISSIONS).map(([key, p]) => ({ key, label: p.label }));

async function list(caller) {
  requireSuperadmin(caller);
  const snap = await db.collection('Clients').where('role', '==', 'admin').get();
  return { admins: docs(snap).map(toAdmin), permissions: permissionList() };
}

// data: { clientId, role: 'admin' | 'client', adminLevel?, permissions? }
async function set(caller, data, env) {
  requireSuperadmin(caller);
  const client = await clientById(cleanKey(data.clientId));
  if (!client) throw new ApiError('CLIENT_NOT_FOUND');
  if (client.status === 'merged') throw new ApiError('CLIENT_MERGED');
  const role = data.role === 'client' ? 'client' : 'admin';
  const self = client.id === caller.client?.id;

  const changes = { role, updatedAt: now() };
  if (role === 'admin') {
    const level = data.adminLevel ?? client.adminLevel ?? 'admin';
    if (!LEVELS.includes(level)) throw new ApiError('INVALID_ADMIN_LEVEL');
    changes.adminLevel = level;
    if (data.permissions !== undefined) {
      if (!data.permissions || typeof data.permissions !== 'object') throw new ApiError('INVALID_PERMISSIONS');
      changes.permissions = Object.fromEntries(
        Object.keys(PERMISSIONS)
          .filter((k) => typeof data.permissions[k] === 'boolean')
          .map((k) => [k, data.permissions[k]]),
      );
    }
  } else {
    changes.adminLevel = '';
    changes.permissions = {};
  }
  if (self && (role !== 'admin' || changes.adminLevel !== 'superadmin')) throw new ApiError('CANNOT_DEMOTE_SELF');

  await db.doc('Clients/' + client.id).update(changes);
  if (role === 'admin' && client.role !== 'admin') await welcome(env, client.email, client.firstName);
  return toAdmin({ ...client, ...changes });
}

// ---------- Adding an admin ----------

// data: { key: client code or email, adminLevel? }
// → { invited: false, admin } (made admin now) or { invited: true, email }
async function add(caller, data, env) {
  requireSuperadmin(caller);
  const key = String(data.key || '').trim();
  const adminLevel = data.adminLevel === 'superadmin' ? 'superadmin' : 'admin';
  if (!key.includes('@')) {
    return { invited: false, admin: await set(caller, { clientId: key, role: 'admin', adminLevel }, env) };
  }

  const email = key.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError('INVALID_EMAIL');
  const auth = getAuth();
  let user = null;
  try {
    user = await auth.getUserByEmail(email);
  } catch (err) {
    if (err.code !== 'auth/user-not-found') throw err;
  }

  // Their account's client record (a guest record with the same email is
  // a different person until AI Law joins them)
  const client = user ? await clientByUid(user.uid) : null;
  if (client) return { invited: false, admin: await set(caller, { clientId: client.id, role: 'admin', adminLevel }, env) };
  const guest = await clientByEmail(email);
  if (guest?.userId) return { invited: false, admin: await set(caller, { clientId: guest.id, role: 'admin', adminLevel }, env) };

  // No account yet: a login (we know the address, the invite goes there),
  // and the role waits for the first sign-in
  if (!user) user = await auth.createUser({ email, emailVerified: true });
  await db.doc('AdminInvites/' + email).set({ email, adminLevel, invitedBy: caller.uid, createdAt: now() });
  const link = await passwordLink(auth, email, `${env.origin}/admin/login`);
  await welcome(env, email, '', link);
  return { invited: true, email };
}

async function passwordLink(auth, email, back) {
  try {
    return await auth.generatePasswordResetLink(email, { url: back });
  } catch (err) {
    if (err?.code !== 'auth/unauthorized-continue-uri') throw err;
    return auth.generatePasswordResetLink(email);
  }
}

// The admin login page goes only to admins, by email
async function welcome(env, to, firstName, passwordLink = '') {
  if (!to) return;
  const login = `${env.origin}/admin/login`;
  await mail(env, {
    to,
    subject: 'AI Law — your admin access',
    text: [
      firstName ? `Dear ${firstName},` : 'Hello,',
      '',
      'You have been made an administrator of AI Law.',
      '',
      ...(passwordLink ? ['Set your password with this link:', passwordLink, ''] : []),
      `Log in at your admin login page: ${login}`,
      `Use ${to}, with your password or "Continue with Google".`,
      'Keep this link: the website\'s general login is for clients and does not open the Admin panel.',
      '',
      'AI Law LLC · www.ailaw.llc',
    ].join('\n'),
  });
}

export default {
  id: 'admins',
  sides: ['admin'],
  actions: {
    admin: {
      'admins:me': (caller) => me(caller),
      'admins:updateMe': (caller, data) => updateMe(caller, data),
      'admins:list': (caller) => list(caller),
      'admins:set': (caller, data, env) => set(caller, data, env),
      'admins:add': (caller, data, env) => add(caller, data, env),
    },
  },
};
