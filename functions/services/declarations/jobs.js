// ==========================================================
// 1% declarations: background jobs and the Telegram bot
//   declarationsMonthChanged  a month changed (income, tax, delivery): the
//                client's waiting steps tick, and income the client reported
//                or changed goes to their lawyer (alerts.js)
//   declarationReminders      1st–15th: income reminders (reminders.js)
//   declarationsBot           the Telegram bot: Telegram sends every message
//                here (webhook); /setup connects the bot to it
// ==========================================================

import { createHash } from 'node:crypto';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { log, docAt } from '../../shared/app.js';
import { SECRETS, botToken } from '../../doors/door.js';
import { loadPlugins } from '../../doors/loader.js';
import { CLIENT, jobEnvironment } from '../../doors/index.js';
import { refreshCompany } from '../../shared/records.js';
import { nudge } from '../../orders/events.js';
import { incomeChanged } from './alerts.js';
import { dailyReminders, handleUpdate } from './declarations.js';
import { setWebhook } from './telegram-api.js';

// ---------- 1% declarations: a month changed ----------

// Income reported, tax entered, declaration sent — however it happened:
// the client's orders whose steps wait for it tick (orders/events.js)
export const declarationsMonthChanged = onDocumentWritten(
  {
    document: 'Services/declarations/Tools/SmallBusinessDeclarations/Clients/{key}/Months/{month}',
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
      const client = (await docAt(`ServiceTools/SmallBusinessDeclarations/Clients/${event.params.key}`).get()).data();
      if (!client?.clientId) return;
      await refreshCompany();
      await loadPlugins('client', CLIENT);
      await nudge({ clientId: client.clientId }, jobEnvironment());
    } catch (err) {
      await log('declarationsMonthChanged', err);
    }
  },
);

// ---------- 1% declarations: income reminders ----------

// From the 1st to the 15th: clients who haven't reported last month's
// income get a daily reminder; their lawyer hears on the 13th
// (services/declarations/reminders.js)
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
