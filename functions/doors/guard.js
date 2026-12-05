// ==========================================================
// Core: the guard
//   - who is asking: a Firebase login, or a visitor's random browser id
//   - which side they may use: client, lawyer (staff) or admin
//   - the daily question limit
// Three kinds of people, three collections:
//   Clients   users, verified clients and guests (the website's login)
//   Staff     lawyers, with logins of their own: the "lawyers" tenant
//             (LAWYER_TENANT). The login carries { staff: true, lawyerId },
//             set when the lawyer is approved or added
//   Admins    admins, with logins of their own: the "admins" tenant of
//             Identity Platform (ADMIN_TENANT)
// One email can have a client login, a lawyer login and an admin login,
// each with its own password; each login opens only its own side.
// An admin's adminLevel says how far they reach:
//   superadmin  everything, including who is an admin and what they may do
//   admin       the panel, within their permissions (Admins/{uid}.permissions)
// Only a superadmin adds admins or changes them (accounts/admins). The first
// superadmin is made by hand: their login under Identity Platform → Tenants
// → admins → Users, and an Admins/{that login's UID} record with
// adminLevel "superadmin" and status "active".
// ==========================================================

import { getAuth } from 'firebase-admin/auth';
import { ApiError, FieldValue, db, now, today, colAt, docAt } from '../shared/app.js';
import { clientByUid, docs } from '../shared/records.js';
import { adminFolder, makeFolder } from '../shared/files.js';

// The Identity Platform tenant that holds the admin logins
export const ADMIN_TENANT = 'admins-bv5lq';

// The Identity Platform tenant that holds the lawyer logins
export const LAWYER_TENANT = 'lawyers-zsgrv';

// The login services for admin and lawyer logins
export const adminAuth = () => getAuth().tenantManager().authForTenant(ADMIN_TENANT);
export const lawyerAuth = () => getAuth().tenantManager().authForTenant(LAWYER_TENANT);

export async function identify(idToken, guestId) {
  if (idToken) {
    let account;
    try {
      account = await getAuth().verifyIdToken(idToken);
    } catch {
      throw new ApiError('AUTH_REQUIRED');
    }
    const tenant = account.firebase?.tenant || '';
    if (tenant === LAWYER_TENANT) return lawyerCaller(account);
    if (tenant) return adminCaller(account, tenant);

    const client = await clientByUid(account.uid);
    const status = String(client?.status || 'active').toLowerCase();
    if (status === 'suspended') throw new ApiError('ACCOUNT_SUSPENDED');

    return {
      ownerId: account.uid,
      uid: account.uid,
      email: account.email || '',
      emailVerified: account.email_verified === true,
      name: client?.displayName || account.name || '',
      // Which login it is: client, lawyer or admin
      pool: 'client',
      client,
      admin: null,
      isAdmin: false,
      adminLevel: '',
      isSuperadmin: false,
      permissions: {},
      isStaff: false,
      lawyerId: '',
      signedIn: true,
      authTime: Number(account.auth_time) || 0,
    };
  }

  if (guestId && /^[a-zA-Z0-9-]{8,64}$/.test(guestId)) {
    return { ownerId: 'guest:' + guestId, signedIn: false, isAdmin: false, isStaff: false };
  }

  throw new ApiError('AUTH_REQUIRED');
}

// ---------- Lawyers ----------

// A lawyer login (the lawyers tenant): the lawyer side only
function lawyerCaller(account) {
  return {
    ownerId: account.uid,
    uid: account.uid,
    email: account.email || '',
    emailVerified: account.email_verified === true,
    name: account.name || account.email || '',
    pool: 'lawyer',
    client: null,
    admin: null,
    isAdmin: false,
    adminLevel: '',
    isSuperadmin: false,
    permissions: {},
    isStaff: account.staff === true,
    lawyerId: account.lawyerId || '',
    signedIn: true,
    authTime: Number(account.auth_time) || 0,
  };
}

// ---------- Admins ----------

// An admin login (the admins tenant): the admin side only
async function adminCaller(account, tenant) {
  if (tenant !== ADMIN_TENANT) throw new ApiError('AUTH_REQUIRED');
  const admin = await adminOf(account);
  const isAdmin = admin?.status === 'active';
  if (admin && !isAdmin) throw new ApiError('ACCOUNT_SUSPENDED');
  return {
    ownerId: account.uid,
    uid: account.uid,
    email: account.email || '',
    emailVerified: account.email_verified === true,
    name: admin?.displayName || [admin?.firstName, admin?.lastName].filter(Boolean).join(' ') || account.email || '',
    pool: 'admin',
    client: null,
    admin,
    isAdmin,
    adminLevel: isAdmin ? (admin.adminLevel === 'superadmin' ? 'superadmin' : 'admin') : '',
    isSuperadmin: isAdmin && admin.adminLevel === 'superadmin',
    permissions: isAdmin ? permissionsOf(admin) : {},
    isStaff: false,
    lawyerId: '',
    signedIn: true,
    authTime: Number(account.auth_time) || 0,
  };
}

// The admin record of an admin login. An admin from before admins had logins
// of their own (a client record with role "admin" and the same email) is
// moved over at their first admin sign-in: the Admins record is made from
// it, and the client record stays, as a plain client.
export async function adminOf(account) {
  const ref = docAt('Admins/' + account.uid);
  const snap = await ref.get();
  if (snap.exists) {
    const admin = { id: snap.id, ...snap.data() };
    // An admin from before admins had folders gets one now
    if (!admin.folder) {
      const name = admin.displayName || [admin.firstName, admin.lastName].filter(Boolean).join(' ') || admin.email;
      admin.folder = await makeFolder(adminFolder(admin.adminId || admin.id, name));
      await ref.update({ folder: admin.folder });
    }
    return admin;
  }

  const email = String(account.email || '').toLowerCase();
  if (!email) return null;
  const legacy = docs(await colAt('Clients').where('email', '==', email).get()).find((c) => c.role === 'admin');
  if (!legacy) return null;

  const adminId = await adminCode();
  const name = legacy.displayName || [legacy.firstName, legacy.lastName].filter(Boolean).join(' ') || email;
  const record = {
    adminId,
    uid: account.uid,
    email,
    // Admins/AD-… - Name/ (shared/files.js)
    folder: await makeFolder(adminFolder(adminId, name)),
    firstName: legacy.firstName || '',
    lastName: legacy.lastName || '',
    displayName: legacy.displayName || '',
    phone: legacy.phone || '',
    photoUrl: legacy.photoUrl || '',
    adminLevel: legacy.adminLevel === 'superadmin' ? 'superadmin' : 'admin',
    permissions: legacy.permissions && typeof legacy.permissions === 'object' ? legacy.permissions : {},
    status: 'active',
    createdAt: now(),
    createdBy: 'moved from client ' + legacy.id,
  };
  await ref.set(record);
  await docAt('Clients/' + legacy.id).update({
    role: 'client',
    adminLevel: FieldValue.delete(),
    permissions: FieldValue.delete(),
    updatedAt: now(),
  });
  return { id: account.uid, ...record };
}

// AD-XXXXXX, shown in the panel (the record itself is kept under the login's UID)
export async function adminCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let code = 'AD-';
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    if ((await colAt('Admins').where('adminId', '==', code).limit(1).get()).empty) return code;
  }
}

// Every admin who is active now (e.g. for notifications)
export async function activeAdmins() {
  return docs(await colAt('Admins').where('status', '==', 'active').get());
}

// ---------- Admin permissions ----------

// What an admin may do, each true or false; a superadmin may do all of it.
// A permission missing from the record takes its default here.
export const PERMISSIONS = Object.freeze({
  analytics: { label: 'See Analytics', default: true },
});

export function permissionsOf(admin) {
  const saved = admin?.permissions && typeof admin.permissions === 'object' ? admin.permissions : {};
  const all = admin?.adminLevel === 'superadmin';
  return Object.fromEntries(
    Object.entries(PERMISSIONS).map(([key, p]) => [key, all || (typeof saved[key] === 'boolean' ? saved[key] : p.default)]),
  );
}

export function requireSuperadmin(caller) {
  if (!caller?.isSuperadmin) throw new ApiError('SUPERADMIN_ONLY');
  return caller;
}

export function requirePermission(caller, key) {
  if (!caller?.isSuperadmin && !caller?.permissions?.[key]) throw new ApiError('NOT_PERMITTED');
  return caller;
}

// The side a caller may use. The client side is open to all (an admin login
// there has no client record, so it reaches only what visitors reach)
export function allowed(caller, side) {
  if (side === 'client') return true;
  if (side === 'lawyer') return caller.isStaff && !!caller.lawyerId;
  if (side === 'admin') return caller.isAdmin;
  return false;
}

export function requireSignIn(caller) {
  if (!caller.signedIn) throw new ApiError('AUTH_REQUIRED');
  return caller;
}

// Daily questions per person (Settings → chat); admins are not counted
export async function countQuestion(caller, settings) {
  if (caller.isAdmin) return;
  const limit = Number(
    caller.signedIn ? settings.UserQuestionsPerDay || 30 : settings.GuestQuestionsPerDay || 5,
  );
  const ref = docAt(`Usage/${caller.ownerId.replace(/[/:]/g, '_')}_${today()}`);
  await db.runTransaction(async (t) => {
    const count = Number((await t.get(ref)).data()?.count || 0);
    if (count >= limit) throw new ApiError(caller.signedIn ? 'LIMIT_REACHED' : 'GUEST_LIMIT_REACHED');
    t.set(ref, { ownerId: caller.ownerId, date: today(), count: FieldValue.increment(1) }, { merge: true });
  });
}
