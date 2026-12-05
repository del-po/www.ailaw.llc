// ==========================================================
// Plugin: auctions (lawyer + admin + client)
// Lawyers bid for new orders; the best offer gets the order (orders/assignment/auction.js).
// Lawyer (Workspace → Auction Orders):
//   auction:list       open auctions, with the best offer so far (no names)
//                      and their own; and the ones they bid on lately, with
//                      the result
//   auction:bid        { orderNumber, hours, price? }: must beat the best
//                      offer; answers with auction:list
// Admin (Admin Panel → Auctions, and each order's workspace):
//   auction:list       the board: open auctions, those needing a hand
//                      (unassigned, error), recent results, and the lawyers
//                      who can take orders
//   auction:get        one order's auction with every bid and its lawyer
//   auction:assign     { orderNumber, lawyerId }: gives the order to this
//                      lawyer now, also after it was given
//   auction:close      decides now: the best bid so far wins
//   auction:restart    a new round (also starts one on an order that never
//                      had an auction)
//   auction:rules:get  the rules, with what each choice means
//   auction:rules:set  changes them (Settings/assignment)
// Client:
//   orders:auction     { orderId }: how lawyers compete for their order
// Reading a list also decides the auctions whose time is up there.
// ==========================================================

import { ApiError, cleanKey, colAt } from '../../shared/app.js';
import { docs, lawyerById, orderById, orderByNumber } from '../../shared/records.js';
import {
  BID_FIELDS,
  FALLBACKS,
  START_ON,
  adminView,
  assignByHand,
  availableLawyers,
  bidsOf,
  clientView,
  closeNow,
  isDue,
  lawyerView,
  placeBid,
  restart,
  rules,
  saveRules,
  settle,
  settleDue,
} from './auction.js';

const RECENT_DAYS = 14;

async function requireOrder(orderNumber) {
  const order = await orderByNumber(cleanKey(orderNumber, 'ORDER_NOT_FOUND'));
  if (!order) throw new ApiError('ORDER_NOT_FOUND');
  return order;
}

// Orders with an auction in these states
async function withStatus(statuses) {
  return docs(await colAt('Orders').where('auction.status', 'in', statuses).get());
}

// Decided lately, newest first
async function decidedSince(days, limit) {
  const since = new Date(Date.now() - days * 86400 * 1000);
  const snap = await colAt('Orders').where('auction.decidedAt', '>=', since).orderBy('auction.decidedAt', 'desc').limit(limit).get();
  return docs(snap);
}

// ---------- Lawyer ----------

async function requireLawyer(caller) {
  const l = await lawyerById(caller.lawyerId);
  if (!l || l.userId !== caller.uid || !['approved', 'active'].includes(l.status)) throw new ApiError('FORBIDDEN');
  return l;
}

async function lawyerList(caller, env) {
  await requireLawyer(caller);
  await settleDue(env);
  const open = await withStatus(['open', 'closing', 'restarting']);
  const recent = (await decidedSince(RECENT_DAYS, 60)).filter((o) => (o.auction?.bidders || []).includes(caller.lawyerId) || o.auction?.winner?.lawyerId === caller.lawyerId);

  const view = async (o) => lawyerView(o, caller.lawyerId, await bidsOf(o.orderNumber));
  return {
    open: (await Promise.all(open.map(view))).sort((a, b) => a.openedAt.localeCompare(b.openedAt)),
    recent: await Promise.all(recent.map(view)),
    fields: BID_FIELDS,
  };
}

async function bid(caller, data, env) {
  await requireLawyer(caller);
  const order = await requireOrder(data.orderNumber);
  await placeBid(caller.lawyerId, order.orderNumber, { hours: data.hours, price: data.price }, env);
  return lawyerList(caller, env);
}

// ---------- Admin ----------

async function board(env) {
  await settleDue(env);
  const [open, attention, recent, lawyers] = await Promise.all([
    withStatus(['open', 'closing', 'restarting']),
    withStatus(['unassigned', 'error']),
    decidedSince(RECENT_DAYS, 50),
    availableLawyers(),
  ]);
  const view = async (o) => adminView(o, await bidsOf(o.orderNumber));
  return {
    open: (await Promise.all(open.map(view))).sort((a, b) => a.openedAt.localeCompare(b.openedAt)),
    attention: await Promise.all(attention.map(view)),
    recent: await Promise.all(recent.filter((o) => !['unassigned', 'error'].includes(o.auction.status)).map(view)),
    lawyers: lawyers.map((l) => ({ lawyerId: l.id, name: `${l.firstName || ''} ${l.lastName || ''}`.trim() || l.email })),
  };
}

async function one(data, env) {
  let order = await requireOrder(data.orderNumber);
  if (isDue(order.auction)) {
    await settle(order.orderNumber, env);
    order = await orderByNumber(order.orderNumber);
  }
  const lawyers = await availableLawyers();
  return {
    ...adminView(order, await bidsOf(order.orderNumber)),
    lawyers: lawyers.map((l) => ({ lawyerId: l.id, name: `${l.firstName || ''} ${l.lastName || ''}`.trim() || l.email })),
  };
}

async function rulesView() {
  return {
    rules: await rules(),
    choices: { fields: BID_FIELDS, fallbacks: FALLBACKS, startOn: START_ON },
  };
}

// ---------- Client ----------

async function clientAuction(caller, data, env) {
  let order = await orderById(cleanKey(data.orderId));
  if (!order || order.userId !== caller.uid) throw new ApiError('ORDER_NOT_FOUND');
  if (isDue(order.auction)) {
    await settle(order.orderNumber, env);
    order = await orderById(order.orderId);
  }
  return clientView(order, await bidsOf(order.orderNumber));
}

export default {
  id: 'auctions',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    'auction:list': {
      says: 'Order auctions: for a lawyer the open ones with the best offer and their own bids; for an admin the whole board',
    },
    'auction:bid': {
      sides: ['lawyer'],
      says: 'Bids for an order in an auction: how many hours they need and, if asked, their price; must beat the best offer',
      fields: { orderNumber: 'the order number (AIL-…)', hours: 'number hours to deliver', price: 'number their price in GEL' },
      need: ['orderNumber', 'hours'],
      changes: true,
    },
    'auction:get': {
      says: "One order's auction with every bid and lawyer",
      fields: { orderNumber: 'the order number (AIL-…)' },
      need: ['orderNumber'],
    },
    'auction:assign': {
      says: 'Gives an order to a lawyer now, also after it was given',
      fields: { orderNumber: 'the order number', lawyerId: 'the lawyer code (LW-…)' },
      need: ['orderNumber', 'lawyerId'],
      changes: true,
    },
    'auction:close': {
      says: "Decides an order's auction now: the best bid so far wins",
      fields: { orderNumber: 'the order number' },
      need: ['orderNumber'],
      changes: true,
    },
    'auction:restart': {
      says: 'Starts a new auction round for an order',
      fields: { orderNumber: 'the order number' },
      need: ['orderNumber'],
      changes: true,
    },
    'auction:rules:get': { says: 'The auction rules, with what each choice means' },
    'orders:auction': {
      says: "How lawyers compete for one of the client's own orders",
      fields: { orderId: 'the order number' },
      need: ['orderId'],
    },
  },
  sides: ['client', 'lawyer', 'admin'],
  actions: {
    lawyer: {
      'auction:list': (caller, data, env) => lawyerList(caller, env),
      'auction:bid': (caller, data, env) => bid(caller, data, env),
    },
    admin: {
      'auction:list': (caller, data, env) => board(env),
      'auction:get': (caller, data, env) => one(data, env),
      'auction:assign': async (caller, data, env) => {
        const order = await requireOrder(data.orderNumber);
        await assignByHand(order.orderNumber, cleanKey(data.lawyerId, 'LAWYER_NOT_AVAILABLE'), caller, env);
        return one({ orderNumber: order.orderNumber }, env);
      },
      'auction:close': async (caller, data, env) => {
        const order = await requireOrder(data.orderNumber);
        await closeNow(order.orderNumber, caller, env);
        return one({ orderNumber: order.orderNumber }, env);
      },
      'auction:restart': async (caller, data, env) => {
        const order = await requireOrder(data.orderNumber);
        await restart(order.orderNumber, caller, env);
        return one({ orderNumber: order.orderNumber }, env);
      },
      'auction:rules:get': () => rulesView(),
      'auction:rules:set': async (caller, data) => {
        await saveRules(data.rules || data, caller.email || '');
        return rulesView();
      },
    },
    client: {
      'orders:auction': (caller, data, env) => clientAuction(caller, data, env),
    },
  },
};

// Used by the client's order page (orders/my-orders), without a second call
export async function clientAuctionOf(order) {
  return order?.auction ? clientView(order, await bidsOf(order.orderNumber)) : null;
}

