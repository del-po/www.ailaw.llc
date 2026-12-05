// ==========================================================
// Orders: background jobs
//   onOrderPaid  an order marked paid: receipt + its next steps; a lawyer's
//                promised time starts; the auction, when it opens on payment
//   daily        retries what failed (folders, agreements, emails), moves
//                paid orders on, and reminds lawyers of deadlines due
//                within a day
// ==========================================================

import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { log, colAt } from '../shared/app.js';
import { SECRETS } from '../doors/door.js';
import { loadPlugins } from '../doors/loader.js';
import { CLIENT, jobEnvironment } from '../doors/index.js';
import { docs, refreshCompany } from '../shared/records.js';
import { advance, resumePaid } from './steps.js';
import { OPEN_STATUSES, startPromisedClock } from './assignment/assignment.js';
import { auctionOn } from './assignment/auction.js';
import { notify } from '../notifications/communications.js';
import { nudgeAll } from './events.js';
import { sendReceipt, setupOrder } from '../checkout/checkout.js';

// ---------- Paid ----------

export const onOrderPaid = onDocumentUpdated(
  {
    document: 'Orders/{orderNumber}',
    database: 'ailaw',
    region: 'europe-west1',
    secrets: Object.values(SECRETS),
  },
  async (event) => {
    const before = event.data.before.data();
    const after = event.data.after.data();
    if (before.paymentStatus === 'paid' || after.paymentStatus !== 'paid') return;

    const env = jobEnvironment();
    await refreshCompany();
    await loadPlugins('client', CLIENT);
    const ref = event.data.after.ref;
    // Paid in the console by hand: the order page's own changes, done here
    const changes = {};
    if (!after.paidAt) changes.paidAt = new Date();
    if (after.orderStatus === 'placed') changes.orderStatus = 'in_progress';
    if (Object.keys(changes).length) await ref.update({ ...changes, updatedAt: new Date() });

    try {
      await sendReceipt({ ...after, ...changes }, env);
    } catch (err) {
      await log('receipt ' + after.orderNumber, err);
    }
    try {
      await advance(after.orderNumber, env);
    } catch (err) {
      await log('advance ' + after.orderNumber, err);
    }
    // A lawyer who won it while unpaid: their promised time starts now
    try {
      await startPromisedClock(
        after.orderNumber,
        changes.paidAt || after.paidAt?.toDate?.() || new Date(),
      );
    } catch (err) {
      await log('promised clock ' + after.orderNumber, err);
    }
    await auctionOn('paid', after.orderNumber, env);
  },
);

// ---------- Daily ----------

export const daily = onSchedule(
  {
    schedule: 'every day 06:00',
    timeZone: 'Asia/Tbilisi',
    region: 'europe-west1',
    secrets: Object.values(SECRETS),
    timeoutSeconds: 540,
  },
  async () => {
    const env = jobEnvironment();
    await refreshCompany();
    await loadPlugins('client', CLIENT);
    const open = docs(
      await colAt('Orders').where('orderStatus', 'in', ['placed', 'in_progress']).get(),
    );
    for (const order of open) {
      if (order.folder?.startsWith('drive:')) continue;
      if (order.folder && order.agreement && order.emailedAt) continue;
      try {
        await setupOrder(order.orderNumber, env);
      } catch (err) {
        await log('daily setup ' + order.orderNumber, err);
      }
    }
    await resumePaid(env);
    // Steps waiting for events, and ongoing orders whose next month has come
    await nudgeAll(env);
    await remindDeadlines(open, env);
  },
);

// One reminder per deadline: open assignments due within the next day (or
// already late) whose lawyer hasn't been reminded yet
async function remindDeadlines(orders, env) {
  const soon = Date.now() + 24 * 60 * 60 * 1000;
  for (const order of orders) {
    try {
      const snap = await colAt(`Orders/${order.orderNumber}/Assignments`).get();
      for (const d of snap.docs) {
        const a = d.data();
        const due = a.dueAt?.toDate?.();
        if (!due || a.remindedAt || !OPEN_STATUSES.includes(a.status) || +due > soon) continue;
        const late = +due < Date.now();
        await notify(
          {
            audience: 'lawyer',
            to: a.lawyerId,
            type: 'assignment.deadline',
            title: `${late ? 'Past deadline' : 'Due tomorrow'}: ${order.serviceName}`,
            body: `Order ${order.orderNumber} · deadline ${due.toISOString().slice(0, 10)}`,
            link: `${env.origin}/assignments/${d.id}`,
          },
          env,
        );
        await d.ref.update({ remindedAt: new Date() });
      }
    } catch (err) {
      await log('deadline reminders ' + order.orderNumber, err);
    }
  }
}
