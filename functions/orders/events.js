// ==========================================================
// Core: events — steps that tick themselves
// A workflow step can complete when something happens in the system rather
// than by hand: "Completes when: income for the month is reported", "…the
// payment is received", "…the declaration is sent". Such a step is
//   { owner: 'chat', capability: 'event', config: { event: '<key>' } }
// Each event is a check on the data, registered once in code by the core
// or by a service's plugin:
//   registerEvents({ 'declarations.income': { label, service?, check } })
//   check({ order, step, cycle }) → true when it has happened
// Because it is a check on the data, it doesn't matter how the thing
// happened (Telegram, the website, the chat, by hand in the console).
// What wakes the order up: nudge() after a change (a plugin's own code or a
// Firestore trigger), and the daily job, which checks every open order.
// ==========================================================

import { ApiError, log, colAt } from '../shared/app.js';
import { docs, orderByNumber, orderSteps } from '../shared/records.js';
import { advance, registerCapabilities } from './steps.js';
import { tellClient } from './progress.js';

const EVENTS = {};

export function registerEvents(list) {
  Object.assign(EVENTS, list);
}

// For the workflow editor: every event, with the service it belongs to
// ('' = any service)
export function eventList() {
  return Object.entries(EVENTS)
    .map(([key, e]) => ({ key, label: e.label, service: e.service || '' }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export const eventLabel = (key) => EVENTS[key]?.label || key;

// ---------- The step type ----------

registerCapabilities({
  // Waits until its event's check says it has happened
  event: async ({ order, step, env }) => {
    const event = EVENTS[step.config?.event];
    if (!event) throw new ApiError('UNKNOWN_EVENT');
    const done = await event.check({ order, step, cycle: step.cycle || '' });
    if (!done) return { wait: true };
    await tellClient(order.orderNumber, { type: 'order.step', step: step.clientLabel }, env);
    return 'Done: ' + event.label;
  },
});

// ---------- Built into the core ----------

registerEvents({
  'payment.received': {
    label: 'Payment received',
    check: ({ order }) => order.paymentStatus === 'paid' || !(Number(order.total) > 0),
  },
});

// ---------- Waking orders up ----------

const OPEN = ['placed', 'in_progress'];

// Whether this order is waiting on something an event or a new cycle
// could move: its current step waits for an event, or its monthly cycle is
// finished and the next may start
function waiting(order, steps) {
  if (!steps.length) return false;
  const current = steps.find((s) => !['done', 'skipped'].includes(s.status));
  if (!current) return order.cycle === 'monthly';
  return current.capability === 'event' && ['waiting', 'active'].includes(current.status);
}

async function wake(order, env) {
  try {
    if (waiting(order, await orderSteps(order.orderNumber))) await advance(order.orderNumber, env);
  } catch (err) {
    await log('nudge ' + order.orderNumber, err);
  }
}

// After something changed: the open orders it may concern.
// filter: { orderNumber } or { clientId }
export async function nudge(filter, env) {
  let orders = [];
  if (filter.orderNumber) {
    const order = await orderByNumber(filter.orderNumber);
    orders = order ? [order] : [];
  } else if (filter.clientId) {
    orders = docs(await colAt('Orders').where('clientId', '==', filter.clientId).get());
  }
  for (const order of orders.filter((o) => OPEN.includes(o.orderStatus))) await wake(order, env);
}

// The daily job: every open order, in case a change came in unnoticed
export async function nudgeAll(env) {
  const open = docs(await colAt('Orders').where('orderStatus', 'in', OPEN).get());
  for (const order of open) await wake(order, env);
}
