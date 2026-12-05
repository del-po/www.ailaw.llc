// ==========================================================
// Small business declarations: income reminders
// Every client reports last month's income between the 1st and the 15th.
//   1st–15th   each active client who hasn't reported gets one reminder a
//              day (email always, Telegram too when they have it), through
//              AI Law's communications (notifications/communications.js)
//   13th       still missing: their lawyer is told (the client's lawyer
//              on the list); without one, the admins are
//   any day    an admin presses "Send reminder" on the income table
// Days come from the tool's settings (reminderFrom, reminderTo, lawyerDay).
// While testing, only the test client is reminded automatically, and every
// reminder goes to AI Law's own test email and Telegram.
// On the month: remindedOn ['yyyy-MM-dd', …], lastRemindedAt, lawyerToldAt
// ==========================================================

import { FieldValue } from 'firebase-admin/firestore';
import { ApiError, formatDate, log, now, colAt } from '../../shared/app.js';
import { notify, sentBy } from '../../notifications/communications.js';
import { activeAdmins } from '../../doors/guard.js';
import { allClients, findClient, monthRef, reportingMonth, requireActive, settings } from './data.js';
import { monthName } from './delivery.js';

const nextMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

const DUE_DAY = (cfg) => Number(cfg.reminderTo) || 15;

// The last day to report, e.g. "15 December"
function dueDate(month, cfg) {
  const [y, m] = month.split('-').map(Number);
  const next = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, DUE_DAY(cfg)));
  return next.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

// Has this client still to report this month?
async function missing(client, month) {
  if (client.status !== 'active') return null;
  // serviceStart is the first month covered; clients enrolled before it
  // meant last month had it one month later, so one month of slack
  if (client.serviceStart && client.serviceStart > nextMonth(month)) return null;
  const m = (await monthRef(client.id, month).get()).data() || {};
  return m.income == null ? m : null;
}

// One reminder to one client. → how it went out ("email, telegram")
async function remind(client, month, cfg, env, { day, manual = false } = {}) {
  const testing = cfg.sending !== 'live';
  const last = !manual && day >= DUE_DAY(cfg);
  const due = dueDate(month, cfg);
  const link = `${env.origin}/profile/orders/declarations`;
  const title = last
    ? `Today is the last day to report your ${monthName(month)} income`
    : `Please report your income for ${monthName(month)}`;
  const lines = [
    `Hello ${client.name},`,
    '',
    last
      ? `Today is the last day to report your income for ${monthName(month)}, so we can file your 1% declaration on time.`
      : `Please report your income for ${monthName(month)} by ${due}, so we can file your 1% declaration on time.`,
    'If you had no income, report zero.',
    '',
    `Report it on the website: ${link}`,
  ].filter((l) => l !== '');
  const html = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const label = testing ? `[TEST — for ${client.name}]\n` : '';

  const result = await notify(
    {
      audience: 'client',
      to: testing ? '' : client.clientId || '',
      type: 'declaration.reminder',
      serviceId: 'plugin:small-business-declarations',
      title,
      body: lines.slice(1).join('\n'),
      link,
      emailSubject: `${testing ? '[TEST] ' : ''}${title}`,
      emailText: label + lines.join('\n') + '\n\nAI Law LLC · www.ailaw.llc',
      telegramText: html(label + lines.join('\n') + '\n\nOr press the button below.'),
      telegramKeyboard: [[{ text: '📊 Report Income', callback_data: 'r' }]],
      contact: { email: client.email || '', telegramChatId: client.telegramId || '' },
      only: testing ? { email: cfg.testEmail || '', telegramChatId: cfg.testTelegramId || '' } : undefined,
    },
    env,
  );
  const via = sentBy(result?.channels);
  if (!via) throw new ApiError('NOT_DELIVERED');
  await monthRef(client.id, month).set(
    {
      month,
      remindedOn: FieldValue.arrayUnion(formatDate(now(), 'yyyy-MM-dd')),
      lastRemindedAt: now(),
      lastRemindedBy: manual ? 'admin' : 'schedule',
    },
    { merge: true },
  );
  return testing ? `${via} (test)` : via;
}

// The client's lawyer (data.js pickLawyer); for a client from before
// lawyers were kept on the list, the lawyer on their enrolment order
export async function lawyerOf(client) {
  if (client.lawyerId) return client.lawyerId;
  if (!client.orderNumber) return '';
  const snap = await colAt(`Orders/${client.orderNumber}/Assignments`).get();
  const lead = snap.docs
    .map((d) => d.data())
    .find((a) => (a.role || 'lead') === 'lead' && !['cancelled', 'declined'].includes(a.status));
  return lead?.lawyerId || '';
}

// On the lawyer day: the clients still missing, to their lawyer (or admins)
async function tellLawyers(late, month, env) {
  const byLawyer = new Map();
  for (const client of late) {
    const id = await lawyerOf(client);
    byLawyer.set(id, [...(byLawyer.get(id) || []), client]);
  }
  for (const [lawyerId, clients] of byLawyer) {
    const names = clients.map((c) => `• ${c.name}${c.registrationId ? ' (' + c.registrationId + ')' : ''}`).join('\n');
    const n = {
      title: `${clients.length} client${clients.length === 1 ? '' : 's'} still to report ${monthName(month)} income`,
      body: `These clients have not reported their income yet; the deadline is the 15th:\n${names}`,
    };
    if (lawyerId) {
      await notify({ ...n, audience: 'lawyer', to: lawyerId, type: 'declaration.missing', link: `${env.origin}/workspace` }, env);
    } else {
      for (const a of await activeAdmins()) {
        await notify({ ...n, audience: 'admin', to: a.id, type: 'declaration.missing.admin', link: `${env.origin}/admin/declarations` }, env);
      }
    }
    for (const c of clients) await monthRef(c.id, month).set({ lawyerToldAt: now() }, { merge: true });
  }
}

// The daily run (functions/doors/index.js: daily). → { month, reminded, lawyersTold }
export async function dailyReminders(env, date = now()) {
  const cfg = await settings();
  const day = Number(formatDate(date, 'dd'));
  const from = Number(cfg.reminderFrom) || 1;
  const to = DUE_DAY(cfg);
  const lawyerDay = Number(cfg.lawyerDay) || 13;
  const result = { month: reportingMonth(date), reminded: 0, lawyersTold: 0 };
  if (cfg.reminders === false || day < from || day > to) return result;

  const month = result.month;
  const today = formatDate(date, 'yyyy-MM-dd');
  const testing = cfg.sending !== 'live';
  const late = [];
  for (const client of await allClients()) {
    // Testing: only the test client; live: everyone but the test client
    if ((client.id === cfg.testRegistrationId) !== testing) continue;
    try {
      const m = await missing(client, month);
      if (!m) continue;
      if (!(m.remindedOn || []).includes(today)) {
        await remind(client, month, cfg, env, { day });
        result.reminded++;
      }
      if (day >= lawyerDay && !m.lawyerToldAt) late.push(client);
    } catch (err) {
      await log('declarations reminder ' + client.id, err);
    }
  }
  if (late.length && !testing) {
    await tellLawyers(late, month, env);
    result.lawyersTold = late.length;
  }
  return result;
}

// "Send reminder" on the income table, any day
export async function remindNow(key, env) {
  const client = requireActive(await findClient({ key: String(key || '') }));
  const cfg = await settings();
  const month = reportingMonth();
  if (!(await missing(client, month))) throw new ApiError('ALREADY_REPORTED');
  return { month, sentVia: await remind(client, month, cfg, env, { manual: true }) };
}
