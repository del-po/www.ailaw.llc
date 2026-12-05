// ==========================================================
// Plugin: admins (admin)
// Admins have a collection of their own, Admins/{login UID}, and logins of
// their own: the "admins" tenant of Identity Platform (doors/guard.js). A
// client record or a lawyer record never makes anyone an admin.
//   admins:me        the signed-in admin's own profile; an email changed on
//                    their login (Admin Profile → Email, confirmed by link)
//                    is copied to their record here
//   admins:updateMe  their own name, phone, photo (the full name is made
//                    from first and last name)
//   admins:list      every admin                               (superadmin)
//   admins:add       { email, firstName?, lastName?, adminLevel? }: an admin
//                    login and record; they are emailed a link to set their
//                    password and the admin login page             (superadmin)
//   admins:set       { adminId, adminLevel?, permissions? }        (superadmin)
//   admins:remove    { adminId }: the record and the admin login are deleted
//                    (their client login, if any, is untouched)    (superadmin)
// A superadmin can't lower or remove themselves, so one always stays.
// The first superadmin is made by hand (see doors/guard.js).
// ==========================================================

import { ApiError, cleanKey, cleanText, iso, now, colAt, docAt } from '../shared/app.js';
import { adminFolder, makeFolder, removeProfilePicture, saveProfilePicture } from '../shared/files.js';
import { PERMISSIONS, adminAuth, adminCode, permissionsOf, requireSuperadmin } from '../doors/guard.js';
import { docs } from '../shared/records.js';
import { mail } from '../orders/steps.js';

const LEVELS = ['superadmin', 'admin'];
const OWN_FIELDS = { firstName: 80, lastName: 80, phone: 40 };

function toAdmin(a) {
  return {
    adminId: a.adminId || a.id,
    uid: a.id,
    firstName: a.firstName || '',
    lastName: a.lastName || '',
    displayName: a.displayName || [a.firstName, a.lastName].filter(Boolean).join(' '),
    email: a.email || '',
    phone: a.phone || '',
    photoUrl: a.photoUrl || '',
    adminLevel: a.adminLevel === 'superadmin' ? 'superadmin' : 'admin',
    permissions: permissionsOf(a),
    status: a.status || 'active',
    lastLoginAt: iso(a.lastLoginAt),
    createdAt: iso(a.createdAt),
  };
}

async function adminById(adminId) {
  const key = cleanKey(adminId, 'ADMIN_NOT_FOUND');
  const snap = await colAt('Admins').where('adminId', '==', key).limit(1).get();
  if (!snap.empty) return { id: snap.docs[0].id, ...snap.docs[0].data() };
  const direct = await docAt('Admins/' + key).get();
  if (direct.exists) return { id: direct.id, ...direct.data() };
  throw new ApiError('ADMIN_NOT_FOUND');
}

// ---------- Own profile ----------

async function me(caller) {
  if (!caller.admin) throw new ApiError('PROFILE_NOT_FOUND');
  // Seen now: the panel's "last login"; the login's email, if it changed
  const changes = { lastLoginAt: now() };
  const email = String(caller.email || '').toLowerCase();
  if (email && email !== String(caller.admin.email || '').toLowerCase()) changes.email = email;
  await docAt('Admins/' + caller.admin.id).update(changes);
  return { ...toAdmin({ ...caller.admin, ...changes }), permissionList: permissionList() };
}

async function updateMe(caller, data) {
  if (!caller.admin) throw new ApiError('PROFILE_NOT_FOUND');
  const changes = {};
  for (const [key, max] of Object.entries(OWN_FIELDS)) {
    if (data[key] !== undefined) changes[key] = cleanText(data[key], max, 'INVALID_PROFILE_DATA');
  }
  if (changes.firstName !== undefined || changes.lastName !== undefined) {
    const first = changes.firstName ?? caller.admin.firstName ?? '';
    const last = changes.lastName ?? caller.admin.lastName ?? '';
    changes.displayName = [first, last].filter(Boolean).join(' ');
  }
  // A new photo: "Profile Picture" in their folder, replacing the old one;
  // the record keeps its public link. Removing it deletes the file too.
  if (data.photo) {
    const a = caller.admin;
    const folder = a.folder || (await makeFolder(adminFolder(a.adminId || a.id, a.displayName || a.email)));
    if (!a.folder) changes.folder = folder;
    changes.photoUrl = await saveProfilePicture(folder, data.photo);
  }
  if (data.removePhoto === true) {
    if (caller.admin.folder) await removeProfilePicture(caller.admin.folder);
    changes.photoUrl = '';
  }
  if (!Object.keys(changes).length) throw new ApiError('NOTHING_TO_CHANGE');
  changes.updatedAt = now();
  await docAt('Admins/' + caller.admin.id).update(changes);
  return { ...toAdmin({ ...caller.admin, ...changes }), permissionList: permissionList() };
}

// ---------- Every admin (superadmin) ----------

const permissionList = () => Object.entries(PERMISSIONS).map(([key, p]) => ({ key, label: p.label }));

async function list(caller) {
  requireSuperadmin(caller);
  const admins = docs(await colAt('Admins').get()).sort((x, y) => String(x.email).localeCompare(String(y.email)));
  return { admins: admins.map(toAdmin), permissions: permissionList() };
}

// data: { adminId, adminLevel?, permissions? }
async function set(caller, data) {
  requireSuperadmin(caller);
  const admin = await adminById(data.adminId);
  const self = admin.id === caller.admin?.id;
  const changes = { updatedAt: now() };
  if (data.adminLevel !== undefined) {
    if (!LEVELS.includes(data.adminLevel)) throw new ApiError('INVALID_ADMIN_LEVEL');
    if (self && data.adminLevel !== 'superadmin') throw new ApiError('CANNOT_DEMOTE_SELF');
    changes.adminLevel = data.adminLevel;
  }
  if (data.permissions !== undefined) {
    if (!data.permissions || typeof data.permissions !== 'object') throw new ApiError('INVALID_PERMISSIONS');
    changes.permissions = Object.fromEntries(
      Object.keys(PERMISSIONS)
        .filter((k) => typeof data.permissions[k] === 'boolean')
        .map((k) => [k, data.permissions[k]]),
    );
  }
  await docAt('Admins/' + admin.id).update(changes);
  return toAdmin({ ...admin, ...changes });
}

// ---------- Adding and removing ----------

// data: { email, firstName?, lastName?, adminLevel? } → the new admin
async function add(caller, data, env) {
  requireSuperadmin(caller);
  const email = String(data.email || data.key || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError('INVALID_EMAIL');
  const adminLevel = data.adminLevel === 'superadmin' ? 'superadmin' : 'admin';
  const firstName = cleanText(data.firstName || '', 80);
  const lastName = cleanText(data.lastName || '', 80);

  // The admin login (an admins-tenant login with this email, made if missing)
  const auth = adminAuth();
  let user = null;
  try {
    user = await auth.getUserByEmail(email);
  } catch (err) {
    if (err.code !== 'auth/user-not-found') throw err;
  }
  if (user && (await docAt('Admins/' + user.uid).get()).exists) throw new ApiError('ALREADY_AN_ADMIN');
  if (!user) user = await auth.createUser({ email, emailVerified: true, displayName: [firstName, lastName].filter(Boolean).join(' ') || undefined });

  const adminId = await adminCode();
  const record = {
    adminId,
    uid: user.uid,
    // Admins/AD-… - Name/ (shared/files.js)
    folder: await makeFolder(adminFolder(adminId, [firstName, lastName].filter(Boolean).join(' ') || email)),
    email,
    firstName,
    lastName,
    displayName: [firstName, lastName].filter(Boolean).join(' '),
    phone: '',
    photoUrl: '',
    adminLevel,
    permissions: {},
    status: 'active',
    createdAt: now(),
    createdBy: caller.email || caller.uid,
  };
  await docAt('Admins/' + user.uid).set(record);
  await welcome(env, email, firstName, await passwordLink(auth, email, `${env.origin}/admin/login`));
  return toAdmin({ id: user.uid, ...record });
}

// The record and the admin login go; the person's client login stays
async function remove(caller, data) {
  requireSuperadmin(caller);
  const admin = await adminById(data.adminId);
  if (admin.id === caller.admin?.id) throw new ApiError('CANNOT_DEMOTE_SELF');
  await docAt('Admins/' + admin.id).delete();
  try {
    await adminAuth().deleteUser(admin.id);
  } catch (err) {
    if (err.code !== 'auth/user-not-found') throw err;
  }
  return { removed: true };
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
      `Use ${to} and the password you set.`,
      'This admin login is separate from any client account you may have on the website, with its own password.',
      '',
      'AI Law LLC · www.ailaw.llc',
    ].join('\n'),
  });
}

export default {
  id: 'admins',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    'admins:me': { says: "The signed-in admin's own profile" },
    'admins:list': { says: 'Every admin (superadmins only)' },
    'admins:add': {
      says: 'Adds an admin: a login and record; they get an email to set their password (superadmins only)',
      fields: { email: 'their email', firstName: 'first name', lastName: 'last name', adminLevel: 'admin | superadmin' },
      need: ['email'],
      changes: true,
    },
    'admins:set': {
      says: "Changes an admin's level (superadmins only)",
      fields: { adminId: 'the admin id', adminLevel: 'admin | superadmin' },
      need: ['adminId'],
      changes: true,
    },
    'admins:remove': {
      says: 'Removes an admin: their record and admin login (superadmins only)',
      fields: { adminId: 'the admin id' },
      need: ['adminId'],
      changes: true,
      danger: true,
    },
  },
  sides: ['admin'],
  actions: {
    admin: {
      'admins:me': (caller) => me(caller),
      'admins:updateMe': (caller, data) => updateMe(caller, data),
      'admins:list': (caller) => list(caller),
      'admins:set': (caller, data) => set(caller, data),
      'admins:add': (caller, data, env) => add(caller, data, env),
      'admins:remove': (caller, data) => remove(caller, data),
    },
  },
};
