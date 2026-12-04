// ==========================================================
// The doors and background jobs
//   client   the website: chat, profile, checkout, orders, documents,
//            services and blog pages
//   lawyer   joining as a lawyer, the Workspace: assignments, case chat,
//            documents, delivery, profile, bidding for new orders
//   admin    the Admin Panel and the admin chat; every change is recorded
//            in AuditLog (core/audit.js). The panel's sections run on the
//            editing engine (plugins/records) and Analytics (plugins/analytics)
//   onOrderPaid  an order marked paid: receipt + its next steps; a lawyer's
//                promised time starts; the auction, when it opens on payment
//   auctionClock every minute: decides the order auctions whose time is up
//   daily        retries what failed (folders, agreements, emails), moves
//                paid orders on, and reminds lawyers of deadlines due
//                within a day
//   declarationsMonthChanged  a 1% declarations month changed (income,
//                tax, delivery): the client's waiting steps tick, and
//                income the client reported or changed goes to their
//                lawyer (small-business-declarations/alerts.js)
//   declarationsBot  the 1% declarations Telegram bot: Telegram sends every
//                message here (webhook); /setup connects the bot to it
// Each door lists the plugin code it may load; switching a plugin off or on
// for a door is done in Firestore (Plugins/{id}: enabled, sides).
// ==========================================================

import { createHash } from 'node:crypto';
import { onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { db, log } from '../core/app.js';
import { SECRETS, botToken, door } from '../core/door.js';
import { loadPlugins } from '../core/loader.js';
import { docs, refreshCompany } from '../core/records.js';
import { advance, resumePaid } from '../core/steps.js';
import { OPEN_STATUSES, startPromisedClock } from '../core/assignment.js';
import { auctionOn, settleDue } from '../core/auction.js';
import { notify } from '../core/communications.js';
import { nudge, nudgeAll } from '../core/events.js';
import { incomeChanged } from '../plugins/small-business-declarations/alerts.js';
import accounts from '../plugins/accounts/index.js';
import adminAssistant from '../plugins/admin-assistant/index.js';
import admins from '../plugins/admins/index.js';
import analytics from '../plugins/analytics/index.js';
import adminInsights from '../plugins/admin-insights/index.js';
import aiDesk from '../plugins/ai-desk/index.js';
import commsDesk from '../plugins/comms-desk/index.js';
import fileDesk from '../plugins/file-desk/index.js';
import orderDesk from '../plugins/order-desk/index.js';
import systemDesk from '../plugins/system-desk/index.js';
import assignments from '../plugins/assignments/index.js';
import auctions from '../plugins/auctions/index.js';
import communications from '../plugins/communications/index.js';
import blog from '../plugins/blog/index.js';
import catalogue from '../plugins/catalogue/index.js';
import content from '../plugins/content/index.js';
import documents from '../plugins/documents/index.js';
import lawyerProfile from '../plugins/lawyer-profile/index.js';
import lawyerVerification from '../plugins/lawyer-verification/index.js';
import myOrders from '../plugins/my-orders/index.js';
import notifications from '../plugins/notifications/index.js';
import records from '../plugins/records/index.js';
import ordering, { sendReceipt, setupOrder } from '../plugins/ordering/index.js';
import declarations, {
  dailyReminders,
  handleUpdate,
} from '../plugins/small-business-declarations/index.js';
import { setWebhook } from '../plugins/small-business-declarations/telegram-api.js';
import taskDesk from '../plugins/task-desk/index.js';

const CLIENT = [
  accounts,
  catalogue,
  ordering,
  myOrders,
  documents,
  blog,
  content,
  declarations,
  notifications,
  auctions,
  communications,
];
const LAWYER = [
  lawyerVerification,
  assignments,
  auctions,
  lawyerProfile,
  notifications,
  communications,
];
const ADMIN = [
  accounts,
  catalogue,
  ordering,
  lawyerVerification,
  taskDesk,
  orderDesk,
  fileDesk,
  blog,
  content,
  declarations,
  adminAssistant,
  adminInsights,
  aiDesk,
  commsDesk,
  systemDesk,
  admins,
  records,
  analytics,
  notifications,
  auctions,
  communications,
];

export const client = door('client', CLIENT);
// Applications carry their documents: up to ~25 MB per request
export const lawyer = door('lawyer', LAWYER, { memory: '1GiB' });
export const admin = door('admin', ADMIN);

// Background jobs get the same secrets, without a web request
function jobEnvironment() {
  return {
    keys: { gemini: SECRETS.gemini.value(), openai: SECRETS.openai.value() },
    secrets: { mailSecret: SECRETS.mailSecret.value(), smtpPassword: SECRETS.smtpPassword.value() },
    telegramToken: botToken(),
    origin: 'https://www.ailaw.llc',
  };
}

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

// ---------- Order auctions ----------

// Decides every auction whose time is up (core/auction.js). Pages showing
// auctions do the same as they read them; this covers the time nobody looks.
export const auctionClock = onSchedule(
  {
    schedule: 'every 1 minutes',
    timeZone: 'Asia/Tbilisi',
    region: 'europe-west1',
    secrets: Object.values(SECRETS),
    timeoutSeconds: 120,
  },
  async () => {
    try {
      const env = jobEnvironment();
      await refreshCompany();
      await settleDue(env);
    } catch (err) {
      await log('auctionClock', err);
    }
  },
);

// ---------- 1% declarations: a month changed ----------

// Income reported, tax entered, declaration sent — however it happened:
// the client's orders whose steps wait for it tick (core/events.js)
export const declarationsMonthChanged = onDocumentWritten(
  {
    document: 'ServiceTools/SmallBusinessDeclarations/Clients/{key}/Months/{month}',
    database: 'ailaw',
    region: 'europe-west1',
    secrets: Object.values(SECRETS),
  },
  async (event) => {
    try {
      const before = event.data?.before?.data() || null;
      const after = event.data?.after?.data() || null;
      await refreshCompany();
      await incomeChanged(event.params.key, before, after, jobEnvironment());
    } catch (err) {
      await log('declarationsMonthChanged income', err);
    }
    try {
      const client = (await db.doc(`ServiceTools/SmallBusinessDeclarations/Clients/${event.params.key}`).get()).data();
      if (!client?.clientId) return;
      await refreshCompany();
      await loadPlugins('client', CLIENT);
      await nudge({ clientId: client.clientId }, jobEnvironment());
    } catch (err) {
      await log('declarationsMonthChanged', err);
    }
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
      await db.collection('Orders').where('orderStatus', 'in', ['placed', 'in_progress']).get(),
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
      const snap = await db.collection(`Orders/${order.orderNumber}/Assignments`).get();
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
            link: `${env.origin}/workspace/assignments/${d.id}`,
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

// ---------- 1% declarations: income reminders ----------

// From the 1st to the 15th: clients who haven't reported last month's
// income get a daily reminder; their lawyer hears on the 13th
// (plugins/small-business-declarations/reminders.js)
export const declarationReminders = onSchedule(
  {
    schedule: 'every day 10:00',
    timeZone: 'Asia/Tbilisi',
    region: 'europe-west1',
    secrets: Object.values(SECRETS),
    timeoutSeconds: 540,
  },
  async () => {
    try {
      await refreshCompany();
      const result = await dailyReminders(jobEnvironment());
      console.log('declaration reminders', result);
    } catch (err) {
      await log('declarationReminders', err);
    }
  },
);

// ---------- 1% declarations Telegram bot ----------

const BOT_URL = 'https://europe-west1-website-ai-law.cloudfunctions.net/declarationsBot';

// Telegram signs every call with this (derived from the token, so there is
// no second secret to keep)
const webhookSecret = (token) =>
  createHash('sha256')
    .update('ailaw-declarations:' + token)
    .digest('hex')
    .slice(0, 48);

export const declarationsBot = onRequest(
  { region: 'europe-west1', secrets: Object.values(SECRETS), timeoutSeconds: 60, memory: '512MiB' },
  async (req, res) => {
    const token = botToken();
    if (!token) {
      res.status(503).send('No bot connected');
      return;
    }
    // GET …/declarationsBot?setup=<secret> points the bot at this function
    if (req.method === 'GET') {
      if (req.query.setup !== webhookSecret(token)) {
        res.status(404).send('');
        return;
      }
      await setWebhook(token, BOT_URL, webhookSecret(token));
      res.send('Webhook set');
      return;
    }
    if (req.get('X-Telegram-Bot-Api-Secret-Token') !== webhookSecret(token)) {
      res.status(403).send('');
      return;
    }
    try {
      await refreshCompany();
      await handleUpdate(req.body || {}, jobEnvironment());
    } catch (err) {
      await log('declarationsBot', err);
    }
    // Always 200, so Telegram doesn't send the same update again
    res.send('ok');
  },
);
