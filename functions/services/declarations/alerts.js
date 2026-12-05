// ==========================================================
// Small business declarations: telling the lawyer about income
// Whenever a client reports or changes a month's income themselves
// (website, chat or Telegram), their lawyer hears of it; a client without
// a lawyer → the admins. Figures typed in by AI Law or the lawyer
// (source "manual") tell nobody.
// Called by the Firestore trigger on the Months records
// (doors/index.js → declarationsMonthChanged) with the month before and
// after the change, so every channel is covered.
// ==========================================================

import { notify } from '../../notifications/communications.js';
import { activeAdmins } from '../../doors/guard.js';
import { declarationsService, findClient, round2 } from './data.js';
import { monthName } from './delivery.js';
import { lawyerOf } from './reminders.js';

// The client ended the service: their lawyer (or, without one, the admins)
// hears from which month nothing more is filed
export async function serviceEnded(client, env) {
  const who = `${client.name}${client.registrationId ? ' (' + client.registrationId + ')' : ''}`;
  const n = {
    title: `${client.name} cancelled 1% Declarations`,
    body: `${who} cancelled the service. From ${monthName(client.endsFrom)} on, no declarations are filed for them.`,
  };
  const lawyerId = await lawyerOf(client);
  if (lawyerId) {
    await notify({ ...n, audience: 'lawyer', to: lawyerId, type: 'declaration.ended', link: `${env.origin}/assignments` }, env);
  } else {
    for (const a of await activeAdmins()) {
      await notify({ ...n, audience: 'admin', to: a.id, type: 'declaration.ended.admin', link: `${env.origin}/admin/declarations` }, env);
    }
  }
}

const CLIENT_SOURCES = ['website', 'chat', 'telegram'];
const gel = (n) => `${round2(n).toFixed(2)} GEL`;

export async function incomeChanged(key, before, after, env) {
  if (!after || !CLIENT_SOURCES.includes(after.source)) return false;
  if (after.income === null || after.income === undefined) return false;
  // Only a new report: the same report rewritten (e.g. a delivery) is not one
  const at = (m) => +(m?.reportedAt?.toDate?.() || 0);
  if (before && at(before) === at(after) && before.income === after.income) return false;

  const client = await findClient({ key });
  if (!client) return false;
  const month = monthName(after.month);
  const had = before?.income !== null && before?.income !== undefined;
  const changed = had && round2(before.income) !== round2(after.income);
  const filed = !!(before?.deliveredAt || before?.declarationFile);
  const who = `${client.name}${client.registrationId ? ' (' + client.registrationId + ')' : ''}`;
  const n = {
    title: changed ? `${client.name} changed ${month} income` : `${client.name} reported ${month} income`,
    body: [
      changed
        ? `${who} changed their ${month} income from ${gel(before.income)} to ${gel(after.income)}.`
        : `${who} reported ${gel(after.income)} income for ${month}.`,
      filed && changed ? 'The declaration for this month was already filed: check whether it needs a correction.' : '',
    ]
      .filter(Boolean)
      .join(' '),
  };

  const lawyerId = await lawyerOf(client);
  if (lawyerId) {
    const slug = (await declarationsService())?.serviceId || '';
    const link = `${env.origin}/assignments${slug ? '/services/' + slug : ''}`;
    await notify({ ...n, audience: 'lawyer', to: lawyerId, type: 'declaration.income', link }, env);
  } else {
    for (const a of await activeAdmins()) {
      await notify({ ...n, audience: 'admin', to: a.id, type: 'declaration.income.admin', link: `${env.origin}/admin/declarations` }, env);
    }
  }
  return true;
}
