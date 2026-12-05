// ==========================================================
// Plugin: lawyer profile (lawyer)
//   staff:profile        the lawyer's own record, earnings and notification
//                        settings
//   staff:updateProfile  what a lawyer may change themselves: photo, phone,
//                        address, languages, specializations, experience,
//                        education, qualifications, availability, bio, IBAN,
//                        notification settings. Name, bar licence and
//                        personal ID are changed by AI Law only.
//   staff:performance    workload, ratings and reviews, ranking among
//                        AI Law's lawyers, revenue for AI Law, earnings
//                        (paid, awaiting payment, in progress) and their history
// Earnings: a finished assignment's fee is "awaiting payment" until AI Law
// marks it paid (order:assignment); open ones are "in progress".
// Chat tools: my_lawyer_profile (answers), update_my_lawyer_profile
// (proposes; staff:updateProfile runs on Confirm).
// ==========================================================

import { ApiError, cleanText, db, iso, now, toDate, colAt, docAt } from '../shared/app.js';
import { lawyerFolder, makeFolder, removeProfilePicture, saveProfilePicture } from '../shared/files.js';
import { lawyerById, orderByNumber } from '../shared/records.js';
import { OPEN_STATUSES, payoutOf } from '../orders/assignment/assignment.js';
import { cleanSettings, settingsView } from '../notifications/communications.js';
import { proposeAction } from '../chat/chat-actions.js';

const list = (text) =>
  String(text || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

async function own(caller) {
  const s = await lawyerById(caller.lawyerId);
  if (!s || s.userId !== caller.uid || ['suspended', 'left'].includes(s.status)) throw new ApiError('FORBIDDEN');
  return s;
}

// Every assignment of one lawyer (cancelled ones left out), with its order
async function ownAssignments(lawyerId) {
  const snap = await db.collectionGroup('Assignments').where('lawyerId', '==', lawyerId).get();
  const rows = [];
  for (const doc of snap.docs) {
    const a = doc.data();
    if (a.status === 'cancelled') continue;
    const order = (await orderByNumber(doc.ref.parent.parent.id)) || {};
    rows.push({ id: doc.id, a, order: { orderNumber: doc.ref.parent.parent.id, ...order } });
  }
  return rows;
}

function earningsOf(rows) {
  const list = rows.map(({ id, a, order }) => {
    const payout = payoutOf(a);
    const state = a.status !== 'done' ? 'in_progress' : payout.status === 'paid' ? 'paid' : 'awaiting';
    return {
      assignmentId: id,
      orderNumber: order.orderNumber,
      service: order.serviceName || '',
      fee: Number(a.fee) || 0,
      currency: order.currency || 'GEL',
      status: a.status,
      state,
      completedAt: iso(a.completedAt),
      paidAt: payout.paidAt,
      reference: payout.reference,
    };
  });
  const sum = (state) => list.filter((r) => r.state === state).reduce((total, r) => total + r.fee, 0);
  return {
    paid: sum('paid'),
    awaiting: sum('awaiting'),
    inProgress: sum('in_progress'),
    // Kept for the older Workspace: everything finished, and everything open
    earned: sum('paid') + sum('awaiting'),
    pending: sum('in_progress'),
    currency: 'GEL',
    rows: list.sort((x, y) => String(y.paidAt || y.completedAt).localeCompare(String(x.paidAt || x.completedAt))),
  };
}

async function earnings(lawyerId) {
  return earningsOf(await ownAssignments(lawyerId));
}

function toProfile(s) {
  return {
    lawyerId: s.id,
    firstName: s.firstName,
    lastName: s.lastName,
    email: s.email,
    phone: String(s.phone || ''),
    address: s.address || '',
    photoUrl: s.photoUrl || '',
    barLicenseNumber: String(s.barLicenseNumber || ''),
    licensedSince: String(s.licensedSince || ''),
    specializations: (s.specializations || []).join(', '),
    languages: (s.languages || []).join(', '),
    experience: s.experience || '',
    education: s.education || '',
    qualifications: s.qualifications || '',
    availability: s.availability || '',
    bio: s.bio || '',
    telegramConnected: !!(s.telegramChatId || s.telegramId),
    // Only the last four characters are ever shown back
    iban: s.iban ? '•••• ' + String(s.iban).slice(-4) : '',
    status: s.status,
    verifiedAt: iso(s.verifiedAt),
  };
}

async function profile(caller) {
  const s = await own(caller);
  return {
    profile: toProfile(s),
    earnings: await earnings(s.id),
    notifications: settingsView('lawyer', s.notificationSettings || {}),
  };
}

async function updateProfile(caller, data) {
  const s = await own(caller);
  const changes = { updatedAt: now() };
  if (data.phone !== undefined) changes.phone = cleanText(data.phone, 30);
  if (data.address !== undefined) changes.address = cleanText(data.address, 300);
  if (data.availability !== undefined) changes.availability = cleanText(data.availability, 300);
  if (data.bio !== undefined) changes.bio = cleanText(data.bio, 2000);
  if (data.experience !== undefined) changes.experience = cleanText(data.experience, 2000);
  if (data.education !== undefined) changes.education = cleanText(data.education, 2000);
  if (data.qualifications !== undefined) changes.qualifications = cleanText(data.qualifications, 2000);
  if (data.notifications !== undefined) {
    changes.notificationSettings = { ...(s.notificationSettings || {}), ...cleanSettings('lawyer', data.notifications) };
  }
  // A new photo: "Profile Picture" in their folder, replacing the old one;
  // the record keeps its public link. Removing it deletes the file too.
  if (data.photo) {
    const folder = s.folder || (await makeFolder(lawyerFolder(s.id, `${s.firstName} ${s.lastName}`)));
    changes.photoUrl = await saveProfilePicture(folder, data.photo);
  }
  if (data.removePhoto === true) {
    if (s.folder) await removeProfilePicture(s.folder);
    changes.photoUrl = '';
  }
  if (data.languages !== undefined) changes.languages = list(cleanText(data.languages, 200));
  if (data.specializations !== undefined) changes.specializations = list(cleanText(data.specializations, 500));
  // An empty IBAN field leaves the saved one as it is
  if (data.iban) {
    const iban = String(data.iban).replace(/\s+/g, '').toUpperCase();
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) throw new ApiError('INVALID_IBAN');
    changes.iban = iban;
  }
  await docAt('Staff/' + s.id).update(changes);
  return profile(caller);
}

// ---------- Performance ----------

const average = (list) => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 100) / 100 : 0);

async function performance(caller) {
  const s = await own(caller);
  const rows = await ownAssignments(s.id);
  const done = rows.filter((r) => r.a.status === 'done');
  const open = rows.filter((r) => OPEN_STATUSES.includes(r.a.status));
  const onTime = done.filter((r) => r.a.dueAt && r.a.completedAt);
  const ratings = done.map((r) => Number(r.a.rating)).filter((x) => x >= 1 && x <= 5);

  // Finished work by month, the last 12 months
  const months = [];
  const start = new Date();
  start.setDate(1);
  for (let i = 11; i >= 0; i--) {
    const d = new Date(start.getFullYear(), start.getMonth() - i, 1);
    months.push({ month: d.toISOString().slice(0, 7), completed: 0 });
  }
  done.forEach((r) => {
    const m = months.find((x) => x.month === iso(r.a.completedAt).slice(0, 7));
    if (m) m.completed++;
  });

  // Ranking among active lawyers: by average rating, then finished work
  const staff = (await colAt('Staff').where('status', 'in', ['approved', 'active']).get()).docs;
  const finished = {};
  (await db.collectionGroup('Assignments').get()).docs.forEach((d) => {
    const a = d.data();
    if (a.status === 'done') finished[a.lawyerId] = (finished[a.lawyerId] || 0) + 1;
  });
  const table = staff
    .map((d) => ({ id: d.id, rating: Number(d.data().rating) || 0, done: finished[d.id] || 0 }))
    .sort((x, y) => y.rating - x.rating || y.done - x.done);
  const position = table.findIndex((t) => t.id === s.id) + 1;

  return {
    workload: {
      total: rows.length,
      completed: done.length,
      open: open.length,
      revisions: rows.reduce((n, r) => n + (r.a.history || []).filter((h) => h.event === 'revision').length, 0),
      onTime: onTime.length ? Math.round((onTime.filter((r) => toDate(r.a.completedAt) <= toDate(r.a.dueAt)).length / onTime.length) * 100) : null,
      months,
    },
    rating: { average: average(ratings), count: ratings.length },
    reviews: done
      .filter((r) => Number(r.a.rating) >= 1)
      .map((r) => ({
        rating: Number(r.a.rating),
        comment: r.order.ratingComment || '',
        service: r.order.serviceName || '',
        orderNumber: r.order.orderNumber,
        ratedAt: iso(r.order.ratedAt),
      }))
      .sort((x, y) => y.ratedAt.localeCompare(x.ratedAt)),
    ranking: { position: position || null, of: table.length },
    // What the orders this lawyer led and finished brought AI Law
    revenue: {
      total: done.filter((r) => r.a.role === 'lead').reduce((n, r) => n + (Number(r.order.total) || 0), 0),
      currency: 'GEL',
    },
    earnings: earningsOf(rows),
  };
}

// ---------- Chat tools ----------

const FIELDS = ['phone', 'address', 'languages', 'specializations', 'availability', 'bio', 'iban'];

const tools = {
  my_lawyer_profile: {
    sides: ['lawyer'],
    description: "The lawyer's own profile and earnings (finished and open assignments with their fees).",
    parameters: { type: 'object', properties: {} },
    run: async (ctx) => {
      try {
        return await profile(ctx.caller);
      } catch (err) {
        if (err instanceof ApiError) return { error: err.code };
        throw err;
      }
    },
  },
  update_my_lawyer_profile: {
    sides: ['lawyer'],
    description:
      "Proposes changing the lawyer's own profile: phone, address, languages and specializations (comma-separated), " +
      'availability, bio, IBAN. Only the fields given change. Shows a Confirm card; nothing changes until they confirm.',
    parameters: { type: 'object', properties: Object.fromEntries(FIELDS.map((f) => [f, { type: 'string' }])) },
    run: async (ctx, args) => {
      const data = Object.fromEntries(FIELDS.filter((f) => args?.[f] !== undefined).map((f) => [f, args[f]]));
      if (!Object.keys(data).length) return { error: 'NOTHING_TO_CHANGE' };
      return proposeAction(ctx, {
        action: 'staff:updateProfile',
        data,
        title: 'Change your profile',
        lines: Object.entries(data).map(([k, v]) => `${k}: ${k === 'iban' ? String(v).slice(0, 4) + '…' : String(v).slice(0, 80)}`),
      });
    },
  },
};

export default {
  id: 'lawyer-profile',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    'staff:performance': {
      says: "The lawyer's workload, ratings and reviews, ranking, and earnings (paid, awaiting payment, in progress) with their history",
    },
  },
  sides: ['lawyer'],
  actions: {
    lawyer: {
      'staff:profile': (caller) => profile(caller),
      'staff:updateProfile': (caller, data) => updateProfile(caller, data),
      'staff:performance': (caller) => performance(caller),
    },
  },
  tools,
};
