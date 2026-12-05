// ==========================================================
// Core: order progress
// Every order's progress comes from its own steps (Orders/{AIL-…}/Steps,
// copied from the service's workflow when the order was placed), never
// from a number typed by hand. Shared by the client, its lawyers and admins.
//
// From the service's workflow (each step's config):
//   weight        how much the step counts (default 1)
//   estimateDays  how long it usually takes (0 = unknown)
//   optional      a conditional step: skipped, it doesn't count
// On each order step:
//   startedAt, completedAt    when it became active / was done
//   status        waiting · active · review · done · skipped · failed ·
//                 blocked (a lawyer or admin stopped it, with a reason)
//   blockedFrom   the status it goes back to when unblocked
//   updates       [{ at, by, role, text, visible }]: explanations of
//                 progress, delays or problems; visible = the client sees it
// Kept on the order after every change (refreshProgress), for lists:
//   progress      { percent, done, total, blocked, updatedAt }
//   estimatedCompletion   the expected date (never a promise): the remaining
//                 steps' estimates, scaled by how long this service's
//                 finished orders really took once there are enough of them
// ==========================================================

import { ApiError, FieldValue, cleanText, iso, now, toDate, colAt, docAt } from '../shared/app.js';
import { cached, docs, orderByNumber, orderSteps } from '../shared/records.js';
import { notify } from '../notifications/communications.js';

const DAY = 24 * 60 * 60 * 1000;
// Finished orders of a service needed before their real times are used
const HISTORY_MIN = 3;

// ---------- Calculation ----------

const weightOf = (s) => {
  const w = Number(s.config?.weight);
  return w > 0 ? w : 1;
};
const counted = (steps) => steps.filter((s) => s.status !== 'skipped');

// Percent by weight; done / total by count. An order without steps follows
// its status.
export function calculate(order, steps) {
  const list = counted(steps);
  if (!list.length) {
    const percent = order.orderStatus === 'completed' ? 100 : order.orderStatus === 'in_progress' ? 50 : 0;
    return { percent, done: 0, total: 0, blocked: false };
  }
  const total = list.reduce((n, s) => n + weightOf(s), 0);
  const done = list.filter((s) => s.status === 'done');
  return {
    percent: Math.round((done.reduce((n, s) => n + weightOf(s), 0) / total) * 100),
    done: done.length,
    total: list.length,
    blocked: list.some((s) => s.status === 'blocked' || s.status === 'failed'),
  };
}

// How much longer this service really takes than its estimates say, from
// its finished orders (1 = as estimated). Kept for an hour.
async function historyRatio(serviceId, planned) {
  if (!serviceId || !planned) return 1;
  return cached('progress-ratio:' + serviceId, 3600, async () => {
    const snap = await colAt('Orders').where('serviceId', '==', serviceId).get();
    const took = docs(snap)
      .filter((o) => o.orderStatus === 'completed' && o.completedAt && (o.paidAt || o.createdAt))
      .map((o) => (toDate(o.completedAt) - toDate(o.paidAt || o.createdAt)) / DAY)
      .filter((d) => d > 0);
    if (took.length < HISTORY_MIN) return 1;
    return took.reduce((a, b) => a + b, 0) / took.length / planned;
  });
}

// The remaining steps' estimates from today (the active one minus the time
// it has already had), scaled by the service's history
export async function estimate(order, steps) {
  if (order.orderStatus === 'completed') return toDate(order.completedAt);
  if (order.orderStatus === 'cancelled') return null;
  const list = counted(steps);
  if (!list.some((s) => Number(s.config?.estimateDays) > 0)) return null;
  const planned = list.reduce((n, s) => n + (Number(s.config?.estimateDays) || 0), 0);
  let remaining = 0;
  for (const s of list) {
    if (s.status === 'done') continue;
    let days = Number(s.config?.estimateDays) || 0;
    if (s.startedAt) days = Math.max(0, days - (Date.now() - toDate(s.startedAt)) / DAY);
    remaining += days;
  }
  const ratio = await historyRatio(order.serviceId, planned);
  return new Date(Date.now() + remaining * ratio * DAY);
}

// Recalculates and keeps the result on the order. Never breaks the change
// that called it.
export async function refreshProgress(orderNumber) {
  try {
    const order = await orderByNumber(orderNumber);
    if (!order) return null;
    const steps = await orderSteps(orderNumber);
    const progress = { ...calculate(order, steps), updatedAt: now() };
    const estimatedCompletion = await estimate(order, steps);
    await docAt('Orders/' + orderNumber).update({ progress, estimatedCompletion: estimatedCompletion || null });
    return progress;
  } catch (err) {
    console.error('refreshProgress ' + orderNumber, err);
    return null;
  }
}

// The stored summary, for lists (orders placed before progress existed get
// it from their status)
export function progressSummary(order) {
  const p = order.progress;
  if (p && typeof p.percent === 'number') {
    return { percent: p.percent, done: p.done || 0, total: p.total || 0, blocked: p.blocked === true };
  }
  return { ...calculate(order, []), blocked: false };
}

// ---------- The tracker each side sees ----------

const STATUS = {
  waiting: 'not_started',
  active: 'in_progress',
  review: 'in_review',
  done: 'completed',
  skipped: 'skipped',
  failed: 'blocked',
  blocked: 'blocked',
};

// audience: client | lawyer | admin. The client sees step names, statuses,
// dates and the updates meant for them; never who does a step or why it failed.
export async function progressView(order, steps, audience) {
  const summary = calculate(order, steps);
  const last = steps.reduce((t, s) => Math.max(t, toDate(s.updatedAt)?.getTime() || 0), 0);
  // An ongoing order: this month's steps, and how earlier months went
  const monthly = order.cycle === 'monthly';
  const earlier = monthly ? await pastCycles(order.orderNumber, steps[0]?.cycle || '') : [];
  return {
    ...summary,
    cycle: monthly ? steps[0]?.cycle || '' : '',
    cycles: earlier,
    // The work is done, the order waits for its payment to close
    awaitingPayment:
      !monthly &&
      summary.total > 0 &&
      summary.done === summary.total &&
      order.orderStatus !== 'completed' &&
      order.paymentStatus !== 'paid' &&
      Number(order.total) > 0,
    deadline: iso(order.dueAt),
    estimatedCompletion: iso(await estimate(order, steps)),
    updatedAt: last ? new Date(last).toISOString() : iso(order.updatedAt),
    steps: steps
      .filter((s) => audience !== 'client' || s.status !== 'skipped')
      .map((s) => ({
        stepNo: Number(s.stepNo),
        label: s.clientLabel || '',
        status: STATUS[s.status] || 'not_started',
        owner: audience === 'client' ? '' : s.owner,
        weight: weightOf(s),
        optional: s.config?.optional === true,
        needsFile: s.config?.needsFile === true,
        startedAt: iso(s.startedAt),
        completedAt: iso(s.completedAt),
        dueAt: iso(s.dueAt),
        blockedReason: s.status === 'blocked' || (s.status === 'failed' && audience !== 'client') ? s.blockedReason || s.error || '' : '',
        updates: (Array.isArray(s.updates) ? s.updates : [])
          .filter((u) => audience !== 'client' || u.visible === true)
          .map((u) => ({
            at: iso(u.at),
            by: audience === 'client' ? '' : u.by || '',
            role: u.role || '',
            text: u.text || '',
            visible: u.visible === true,
          })),
      })),
  };
}

// Earlier months of an ongoing order, newest first: { cycle, done, total, completedAt }
async function pastCycles(orderNumber, current) {
  const all = await orderSteps(orderNumber, { allCycles: true });
  const months = [...new Set(all.map((s) => s.cycle).filter((c) => c && c !== current))].sort().reverse();
  return months.map((cycle) => {
    const list = counted(all.filter((s) => s.cycle === cycle));
    const done = list.filter((s) => s.status === 'done');
    const finished = done.reduce((t, s) => Math.max(t, toDate(s.completedAt)?.getTime() || 0), 0);
    return {
      cycle,
      done: done.length,
      total: list.length,
      completedAt: done.length === list.length && finished ? new Date(finished).toISOString() : '',
    };
  });
}

// ---------- Changes by a lawyer or an admin ----------

// op: block (text = reason) · unblock · update (text, visible)
// actor: { role: 'lawyer' | 'admin', by }. Returns what the client should
// hear about, or null.
export async function changeStep(orderNumber, stepNo, op, data, actor) {
  const steps = await orderSteps(orderNumber);
  const s = steps.find((x) => x.stepNo === Number(stepNo));
  if (!s) throw new ApiError('STEP_NOT_FOUND');
  const ref = docAt(`Orders/${orderNumber}/Steps/${s.id}`);
  const text = cleanText(data.text ?? '', 2000, 'INVALID_TEXT');
  const entry = (visible) => ({ at: now(), by: actor.by || '', role: actor.role, text, visible });
  let heard = null;

  if (op === 'block') {
    if (['done', 'skipped', 'blocked'].includes(s.status)) throw new ApiError('STEP_ALREADY_DONE');
    if (!text) throw new ApiError('INVALID_INPUT');
    const visible = data.visible !== false;
    await ref.update({
      status: 'blocked',
      blockedFrom: s.status,
      blockedReason: text,
      updates: FieldValue.arrayUnion({ ...entry(visible), text: 'Blocked: ' + text }),
      updatedAt: now(),
    });
    if (visible) heard = { type: 'order.blocked', step: s.clientLabel, text };
  } else if (op === 'unblock') {
    if (s.status !== 'blocked') throw new ApiError('STEP_NOT_BLOCKED');
    await ref.update({
      status: s.blockedFrom && s.blockedFrom !== 'blocked' ? s.blockedFrom : 'active',
      blockedFrom: '',
      blockedReason: '',
      updates: FieldValue.arrayUnion({ ...entry(true), text: text || 'Unblocked: work goes on' }),
      updatedAt: now(),
    });
  } else if (op === 'update') {
    if (!text) throw new ApiError('INVALID_INPUT');
    const visible = data.visible === true;
    await ref.update({ updates: FieldValue.arrayUnion(entry(visible)), updatedAt: now() });
    if (visible) heard = { type: 'order.update', step: s.clientLabel, text };
  } else {
    throw new ApiError('INVALID_REQUEST');
  }
  await refreshProgress(orderNumber);
  return heard;
}

// The client hears of a blocked step or an update meant for them (and of a
// lawyer's step done), through notifications/communications.js
export async function tellClient(orderNumber, heard, env) {
  if (!heard) return;
  const order = await orderByNumber(orderNumber);
  if (!order?.clientId) return;
  const titles = {
    'order.blocked': `On hold: ${heard.step}`,
    'order.update': `Update: ${heard.step}`,
    'order.step': `Done: ${heard.step}`,
  };
  await notify(
    {
      audience: 'client',
      to: order.clientId,
      type: heard.type,
      title: `${titles[heard.type] || heard.step} — ${order.serviceName}`,
      body: [heard.text, `Order ${orderNumber}`].filter(Boolean).join('\n'),
      link: `${env.origin}/profile/orders`,
    },
    env,
  );
}
