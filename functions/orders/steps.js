// ==========================================================
// Core: the step runner
// An order gets its own copy of its service's steps (Orders/{AIL-…}/Steps),
// so later edits to the service don't change orders already running.
// advance() runs the steps in order until one has to wait:
//   - for the payment (await_payment)
//   - for a lawyer (owner "lawyer": it waits in the admin's task desk)
//   - for something to happen (capability "event": orders/events.js)
// When the last step is done:
//   - a one-off order is completed once it is also paid (until then it
//     waits, finished, for the payment: the on-paid job completes it)
//   - an ongoing order (its service repeats monthly: Services.cycle =
//     'monthly') starts the next month's copy of the same steps, once that
//     month can be worked on; it never completes by itself
// An ongoing order keeps its steps template (order.workflow) and gets one
// set of steps per month (step.cycle = 'yyyy-MM', ids 'yyyy-MM-01' …).
// The month is the one the work is about, which is always last month (Tbilisi
// time): in November the steps are for October, as the client reports
// October's income and AI Law files October's declaration.
//
// Step statuses: waiting → active → done; also
//   review   a lawyer's result waiting for AI Law's approval (config.needsApproval)
//   failed   the step's work threw an error; it stays until restarted
//   skipped  cancelled by AI Law; the run goes on past it
//   blocked  stopped by a lawyer or admin, with a reason (orders/progress.js);
//            the run waits until it is unblocked
// Each step records startedAt (became active) and completedAt (done), and
// the order's progress is recalculated after every change (orders/progress.js).
// A step with config.dueDays gets a deadline (dueAt) when it becomes active.
// Step types (capabilities) built into the core:
//   collect        the details were gathered in the chat before ordering
//   calculate      config { base, rate, output }: e.g. 1% of income → tax
//   await_payment  waits until the order is marked paid
//   task           work for a lawyer (owner "lawyer")
//   deliver        sends the results to the client (chat + email)
// Plugins may add their own with registerCapabilities().
// ==========================================================

import { ApiError, db, formatDate, log, now, parseJson, docAt } from '../shared/app.js';
import { orderByNumber, orderSteps, serviceBySlug, setting } from '../shared/records.js';
import { readFile } from '../shared/files.js';
import { sendMail } from '../notifications/email.js';
import { refreshProgress } from './progress.js';

const capabilities = {};

export function registerCapabilities(list) {
  Object.assign(capabilities, list);
}

const isUrl = (v) => /^https?:\/\/\S+$/.test(String(v || ''));
// A step's result can also be a file in Storage: "file:<path>"
const isFile = (v) => String(v || '').startsWith('file:');
const pad = (n) => String(n).padStart(2, '0');

// ---------- Months (ongoing services) ----------

const monthOf = (date) => formatDate(date, 'yyyy-MM');

function nextMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

// The month that can be worked on now: last month (Tbilisi time)
export function workMonth(date = now()) {
  const [y, m] = monthOf(date).split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

// The first month an ongoing order works on: the month it can work on now
const firstMonth = () => workMonth();

// Orders started before the steps followed last month have their current
// month's steps a month ahead (e.g. November while the client reports
// October): they move back to the month that can be worked on, keeping
// what is already done
async function realign(orderNumber, steps) {
  const cycle = steps[0]?.cycle;
  const month = workMonth();
  if (!cycle || cycle <= month) return steps;
  const all = await orderSteps(orderNumber, { allCycles: true });
  if (all.some((s) => s.cycle === month)) return steps;
  const batch = db.batch();
  for (const s of steps) {
    const { id, ...data } = s;
    batch.set(docAt(`Orders/${orderNumber}/Steps/${month}-${pad(s.stepNo)}`), { ...data, cycle: month, updatedAt: now() });
    batch.delete(docAt(`Orders/${orderNumber}/Steps/${id}`));
  }
  await batch.commit();
  return orderSteps(orderNumber);
}

// Copies the service's steps into the order, then runs them. cycle: the
// month, for the next month of an ongoing order.
export async function startSteps(orderNumber, steps, env, cycle = '') {
  if (!steps?.length) return;
  const order = await orderByNumber(orderNumber);
  if (!order) return;
  const service = order.serviceId ? await serviceBySlug(order.serviceId) : null;
  const monthly = order.cycle === 'monthly' || service?.cycle === 'monthly';
  const month = monthly ? cycle || firstMonth() : '';
  const template = steps
    .slice()
    .sort((a, b) => a.stepNo - b.stepNo)
    .map((s) => ({
      stepNo: Number(s.stepNo),
      stepId: s.stepId || '',
      owner: s.owner || 'chat',
      capability: s.capability || '',
      clientLabel: s.clientLabel || '',
      lawyerTask: s.lawyerTask || '',
      config: parseJson(s.config, {}),
    }));
  if (monthly) {
    if ((await orderSteps(orderNumber, { allCycles: true })).some((s) => s.cycle === month)) return;
    if (order.cycle !== 'monthly') await docAt('Orders/' + orderNumber).update({ cycle: 'monthly', workflow: template });
  }
  const batch = db.batch();
  template.forEach((s) => {
    const id = (month ? month + '-' : '') + pad(s.stepNo);
    batch.set(docAt(`Orders/${orderNumber}/Steps/${id}`), {
      ...s,
      ...(month ? { cycle: month } : {}),
      status: 'waiting',
      result: '',
      note: '',
      dueAt: null,
      updatedAt: now(),
    });
  });
  await batch.commit();
  await advance(orderNumber, env);
}

export async function advance(orderNumber, env) {
  try {
    await run(orderNumber, env);
  } finally {
    await refreshProgress(orderNumber);
  }
}

async function run(orderNumber, env) {
  const order = await orderByNumber(orderNumber);
  if (!order || order.orderStatus === 'cancelled') return;
  let steps = await orderSteps(orderNumber);
  if (!steps.length) return;
  if (order.cycle === 'monthly') steps = await realign(orderNumber, steps);
  const stepRef = (s) => docAt(`Orders/${orderNumber}/Steps/${s.id}`);

  for (const step of steps) {
    if (step.status === 'done' || step.status === 'skipped') continue;
    // Waiting for AI Law: an approval, a restart after an error, or an unblock
    if (['review', 'failed', 'blocked'].includes(step.status)) return;

    if (step.owner === 'lawyer') {
      if (step.status !== 'active') {
        await stepRef(step).update({ status: 'active', ...deadline(step), ...started(step), updatedAt: now() });
        await notifyLawyer(order, step, env);
      }
      return;
    }

    let result;
    try {
      const capability = capabilities[step.capability];
      if (!capability) throw new ApiError('UNKNOWN_CAPABILITY');
      result = (await capability({ order, step, steps, config: step.config || {}, env })) || '';
    } catch (err) {
      // The step shows as failed in the order's workflow until it is restarted
      await stepRef(step).update({ status: 'failed', error: String(err.code || err.message || err).slice(0, 500), updatedAt: now() });
      await log('step ' + orderNumber + ' #' + step.stepNo, err);
      return;
    }

    // A step that has to wait stays active and stops the run here
    if (result && typeof result === 'object' && result.wait) {
      if (step.status !== 'active') await stepRef(step).update({ status: 'active', ...deadline(step), ...started(step), updatedAt: now() });
      return;
    }
    await stepRef(step).update({ status: 'done', result: String(result), error: '', ...started(step), completedAt: now(), updatedAt: now() });
    step.status = 'done';
    step.result = String(result);
  }

  // An ongoing order: the next month's steps, once that month can be worked
  // on (the daily job checks again until then); it never completes by itself
  if (order.cycle === 'monthly') {
    const next = nextMonth(steps[0]?.cycle || workMonth());
    if (next <= workMonth() && order.workflow?.length) await startSteps(orderNumber, order.workflow, env, next);
    return;
  }

  await docAt('Orders/' + orderNumber).update({
    orderStatus: 'completed',
    completedAt: now(),
    updatedAt: now(),
  });
}

// The first time a step becomes active
const started = (step) => (step.startedAt ? {} : { startedAt: now() });

// The deadline a step gets when it becomes active, from config.dueDays;
// a deadline set by hand is kept
function deadline(step) {
  const days = Number(step.config?.dueDays) || 0;
  if (step.dueAt || days <= 0) return {};
  return { dueAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000) };
}

// Orders waiting for payment move on once paid (also run by the daily job)
export async function resumePaid(env) {
  const waiting = await db
    .collectionGroup('Steps')
    .where('capability', '==', 'await_payment')
    .where('status', '==', 'active')
    .get();
  for (const doc of waiting.docs) {
    const orderNumber = doc.ref.parent.parent.id;
    const order = await orderByNumber(orderNumber);
    if (order?.paymentStatus !== 'paid') continue;
    try {
      await advance(orderNumber, env);
    } catch (err) {
      await log('resume ' + orderNumber, err);
    }
  }
}

// A lawyer step done: its result (a link when the step needs a file) is
// saved and the order goes on. A step that needs approval waits in review
// for AI Law instead (approveStep).
export async function completeStep(orderNumber, stepNo, result, note, env) {
  const steps = await orderSteps(orderNumber);
  const step = steps.find((s) => s.stepNo === Number(stepNo));
  if (!step || step.owner !== 'lawyer' || step.status !== 'active') throw new ApiError('NOT_FOUND');
  const text = String(result || '').trim();
  if (step.config?.needsFile && !isUrl(text) && !isFile(text)) throw new ApiError('FILE_LINK_REQUIRED');
  const review = step.config?.needsApproval === true;
  await docAt(`Orders/${orderNumber}/Steps/${step.id}`).update({
    status: review ? 'review' : 'done',
    result: text,
    note: String(note || '').trim(),
    ...(review ? {} : { completedAt: now() }),
    updatedAt: now(),
  });
  if (!review) await advance(orderNumber, env);
  else await refreshProgress(orderNumber);
}

// AI Law's answer to a step in review: approved → done and the order goes
// on; sent back → active again for the lawyer, with the reason as its note
export async function approveStep(orderNumber, stepNo, approved, note, env) {
  const step = (await orderSteps(orderNumber)).find((s) => s.stepNo === Number(stepNo));
  if (!step || step.status !== 'review') throw new ApiError('NOT_IN_REVIEW');
  const ref = docAt(`Orders/${orderNumber}/Steps/${step.id}`);
  if (approved) {
    await ref.update({ status: 'done', approvedAt: now(), completedAt: now(), updatedAt: now() });
    await advance(orderNumber, env);
  } else {
    await ref.update({ status: 'active', note: String(note || '').trim(), updatedAt: now() });
    await refreshProgress(orderNumber);
  }
}

// What a step's result can be: a link or a stored file ("file:<path>")
export const isResult = (value) => isUrl(value) || isFile(value);

// ---------- Email helper ----------

// Sends, and logs instead of failing: a missed email must not break the order
export async function mail(env, message) {
  try {
    return await sendMail(message, env.secrets);
  } catch (err) {
    await log('email ' + message.subject, err);
    return null;
  }
}

async function notifyLawyer(order, step, env) {
  const to = (await setting('chat')).values?.LawyerEmail;
  if (!to || !env) return;
  await mail(env, {
    to,
    subject: `AI Law task: ${step.clientLabel} — ${order.orderNumber}`,
    text: [
      `${order.serviceName} — ${order.orderNumber}`,
      `Client: ${order.customerName || ''} <${order.customerEmail}>`,
      `Details: ${JSON.stringify(order.details || {})}`,
      '',
      `Task: ${step.lawyerTask}`,
      '',
      'Open www.ailaw.llc/admin/review to mark it done.',
    ].join('\n'),
  });
}

// ---------- The core step types ----------

registerCapabilities({
  collect: () => 'Details received',

  await_payment: ({ order }) => (order.paymentStatus === 'paid' ? 'Paid' : { wait: true }),

  calculate: async ({ order, config }) => {
    const details = { ...(order.details || {}) };
    const value = Math.round(Number(details[config.base] || 0) * Number(config.rate) * 100) / 100;
    details[config.output] = value;
    order.details = details;
    await docAt('Orders/' + order.orderNumber).update({ details, updatedAt: now() });
    return `${config.output} = ${value}`;
  },

  // Every result of earlier steps goes to the client: links in the chat where
  // they ordered and in the email (config.email); files attached to the
  // email, and already in their Documents page
  deliver: async ({ order, steps, config, env }) => {
    const done = steps.filter((s) => s.status === 'done');
    const links = done.filter((s) => isUrl(s.result)).map((s) => s.result);
    const files = done.filter((s) => isFile(s.result)).map((s) => s.result.slice(5));
    const text =
      `Your order **${order.orderNumber}** (${order.serviceName}) is complete.` +
      (links.length ? '\n\n' + links.map((l, i) => `[Document ${i + 1}](${l})`).join('\n') : '') +
      (files.length ? '\n\nThe documents are in your account, under Documents.' : '');

    if (order.conversationId) {
      const chat = docAt('Chat/' + order.conversationId);
      if ((await chat.get()).exists) {
        await chat.collection('Messages').add({ role: 'assistant', text, parts: [], deleted: false, createdAt: now() });
        await chat.update({ updatedAt: now() });
      }
    }
    if (config.email && order.customerEmail) {
      const attachments = [];
      for (const path of files) {
        const file = await readFile(path);
        if (file) attachments.push({ filename: path.split('/').pop(), content: file.content, contentType: file.contentType });
      }
      await mail(env, {
        to: order.customerEmail,
        subject: `AI Law — ${order.serviceName} (${order.orderNumber})`,
        text:
          text.replace(/\*\*/g, '').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1: $2') +
          '\n\nAI Law LLC · www.ailaw.llc',
        attachments,
      });
    }
    return 'Delivered';
  },
});
