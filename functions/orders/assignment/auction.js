// ==========================================================
// Core: order auctions (who gets the order)
// When an order comes in, lawyers bid for it; the best offer wins. With no
// bid in time, the order goes to the lawyer with the fewest open orders.
// The admin can give the order to any lawyer at any time, also after it was
// given (the lawyer who had it is taken off and hears of it).
//
// Where it lives:
//   Settings/assignment.values   the rules (RULE_DEFAULTS below); changed in
//                                the Admin Panel → Auctions → Rules
//   Orders/{AIL-…}.auction       the order's auction now:
//     status     open → closing (being decided) → assigned; or
//                unassigned (no lawyer could take it), error (assigning
//                failed: error holds why), cancelled (the order was closed)
//     round      1, 2 …: a restarted auction is a new round; bids of
//                earlier rounds are kept, with their round
//     openedAt, fallbackAt (no bid by then → the fallback rule),
//     closesAt   set by each new best bid: no better bid by then → it wins
//     best       the leading bid { bidId, lawyerId, lawyerName, hours, price, placedAt }
//     bidCount, bidders (lawyer ids)
//     rules      the rules as they were when this round opened: changing
//                the settings never changes an auction already running
//     outcome    bid | fallback | manual
//     winner     { lawyerId, lawyerName, bidId, hours, price, assignmentId, dueAt }
//     decidedAt, decidedBy
//   Orders/{AIL-…}/Bids/{BD-…}   one record per bid:
//     { round, lawyerId, lawyerName, hours, price, placedAt,
//       status: leading | outbid | won | lost | void }
//
// Who hears what (notifications/communications.js):
//   every available lawyer  a new auction           auction.new
//   the lawyer outbid       someone offered better  auction.outbid
//   the other bidders       the order was given     auction.closed
//   the winner              their new assignment    assignment.new
//   the client              a lawyer is on it       order.assigned
//   the admins              nobody could take it    auction.attention
//
// Service-based services (orders/assignment/assignment.js) never have auctions: the
// whole service belongs to its lawyers, so openAuction and restart refuse
// their orders, even when forced.
//
// Clocks: every page showing auctions decides the ones whose time is up
// as it reads them (settleDue), and a job does the same every minute
// (doors/index.js: auctionClock), so nothing waits for a visitor.
// ==========================================================

import { ApiError, db, iso, log, now, toDate, uuid, colAt, docAt } from '../../shared/app.js';
import { docs, forget, lawyerById, orderByNumber, orderItems, serviceBySlug, setting } from '../../shared/records.js';
import { OPEN_STATUSES, assignLawyer, cancelAssignment, serviceBased } from './assignment.js';
import { notify } from '../../notifications/communications.js';
import { activeAdmins } from '../../doors/guard.js';

// ---------- The rules ----------

// What a bid can offer. A criterion names one of these.
export const BID_FIELDS = Object.freeze({
  hours: { label: 'Delivery time', unit: 'hours' },
  price: { label: 'Fee', unit: 'GEL' },
});

// How an order is given when nobody bids
//   fewestOpen  the lawyer with the fewest open lead assignments; on a tie,
//               the one who waited longest since their last
export const FALLBACKS = Object.freeze({
  fewestOpen: 'Fewest open orders',
});

export const START_ON = Object.freeze({
  placed: 'When the order is placed',
  paid: 'When the order is paid',
});

export const RULE_DEFAULTS = Object.freeze({
  enabled: true,
  startOn: 'placed',
  // After each new best bid, how long the others have to beat it
  bidWindowSeconds: 60,
  // With no bid by then, the fallback rule decides
  fallbackSeconds: 300,
  // Compared in this order: the first one that differs decides
  criteria: [{ field: 'hours', better: 'lower' }],
  fallback: 'fewestOpen',
  minHours: 1,
  maxHours: 720,
  minPrice: 0,
  maxPrice: 100000,
  // Clients see "Lawyer 1, Lawyer 2 …" unless this is on
  showLawyerNames: false,
  // Services whose orders skip the auction (service ids)
  skipServices: [],
});

const number = (v, min, max, code) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new ApiError(code);
  return n;
};

// Only what a rule may hold; anything else is refused
export function cleanRules(input, base = RULE_DEFAULTS) {
  const r = { ...RULE_DEFAULTS, ...base };
  const i = input || {};
  if (i.enabled !== undefined) r.enabled = i.enabled === true;
  if (i.startOn !== undefined) {
    if (!START_ON[i.startOn]) throw new ApiError('INVALID_SETTING');
    r.startOn = i.startOn;
  }
  if (i.bidWindowSeconds !== undefined) r.bidWindowSeconds = Math.round(number(i.bidWindowSeconds, 10, 86400, 'INVALID_SETTING'));
  if (i.fallbackSeconds !== undefined) r.fallbackSeconds = Math.round(number(i.fallbackSeconds, 10, 7 * 86400, 'INVALID_SETTING'));
  if (i.fallback !== undefined) {
    if (!FALLBACKS[i.fallback]) throw new ApiError('INVALID_SETTING');
    r.fallback = i.fallback;
  }
  for (const key of ['minHours', 'maxHours', 'minPrice', 'maxPrice']) {
    if (i[key] !== undefined) r[key] = number(i[key], 0, 1000000, 'INVALID_SETTING');
  }
  if (r.minHours > r.maxHours || r.minPrice > r.maxPrice) throw new ApiError('INVALID_SETTING');
  if (i.showLawyerNames !== undefined) r.showLawyerNames = i.showLawyerNames === true;
  if (i.skipServices !== undefined) {
    if (!Array.isArray(i.skipServices)) throw new ApiError('INVALID_SETTING');
    r.skipServices = [...new Set(i.skipServices.map((s) => String(s).trim()).filter(Boolean))].slice(0, 200);
  }
  if (i.criteria !== undefined) {
    if (!Array.isArray(i.criteria) || !i.criteria.length) throw new ApiError('INVALID_SETTING');
    const seen = new Set();
    r.criteria = i.criteria.map((c) => {
      if (!BID_FIELDS[c?.field] || seen.has(c.field)) throw new ApiError('INVALID_SETTING');
      seen.add(c.field);
      return { field: c.field, better: c.better === 'higher' ? 'higher' : 'lower' };
    });
  }
  return r;
}

export async function rules() {
  return cleanRules((await setting('assignment')).values || {});
}

export async function saveRules(input, by = '') {
  const current = await rules();
  const values = cleanRules(input, current);
  await docAt('Settings/assignment').set({ values, updatedAt: now(), updatedBy: by });
  forget('setting:assignment');
  return values;
}

// ---------- Comparing bids ----------

// a beats b: the first criterion where they differ decides; a tie is no win
export function beats(a, b, criteria) {
  for (const c of criteria) {
    const x = Number(a[c.field] ?? 0);
    const y = Number(b[c.field] ?? 0);
    if (x === y) continue;
    return c.better === 'higher' ? x > y : x < y;
  }
  return false;
}

// Best first; on a tie, the earlier bid
export function ranked(bids, criteria) {
  return [...bids].sort((a, b) => {
    if (beats(a, b, criteria)) return -1;
    if (beats(b, a, criteria)) return 1;
    return (toDate(a.placedAt) || 0) - (toDate(b.placedAt) || 0);
  });
}

const fieldsOf = (r) => r.criteria.map((c) => c.field);

// The values of a bid, checked against the round's rules
function cleanBid(input, r) {
  const values = { hours: null, price: null };
  for (const field of fieldsOf(r)) {
    const [min, max] = field === 'hours' ? [r.minHours, r.maxHours] : [r.minPrice, r.maxPrice];
    const n = Number(String(input?.[field] ?? '').replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) throw new ApiError('INVALID_BID');
    if (n < min) throw new ApiError('BID_TOO_LOW');
    if (n > max) throw new ApiError('BID_TOO_HIGH');
    values[field] = Math.round(n * 100) / 100;
  }
  return values;
}

// ---------- Time ----------

const later = (seconds, from = now()) => new Date(+from + seconds * 1000);

// Its time is up: with bids, the last best bid stood its window; without,
// the fallback time has come
export function isDue(a, at = now()) {
  if (!a || a.status !== 'open') return false;
  const until = a.bidCount > 0 ? toDate(a.closesAt) : toDate(a.fallbackAt);
  return !!until && +until <= +at;
}

// A decision started but never finished (the function stopped halfway)
const stuck = (a) => a?.status === 'closing' && +(toDate(a.closingAt) || 0) < Date.now() - 2 * 60 * 1000;

// ---------- Lawyers ----------

const nameOf = (l) => `${l.firstName || ''} ${l.lastName || ''}`.trim() || l.email || l.id;

// Lawyers who can take orders now
export async function availableLawyers() {
  const snap = await colAt('Staff').where('status', 'in', ['approved', 'active']).get();
  return docs(snap).filter((s) => s.archived !== true && s.userId);
}

// Open lead assignments per lawyer, and when each was last given one
async function workload(lawyers) {
  const result = new Map();
  for (const l of lawyers) {
    const snap = await db.collectionGroup('Assignments').where('lawyerId', '==', l.id).get();
    const all = snap.docs.map((d) => d.data());
    result.set(l.id, {
      open: all.filter((a) => a.role === 'lead' && OPEN_STATUSES.includes(a.status)).length,
      last: Math.max(0, ...all.map((a) => +(toDate(a.assignedAt) || 0))),
    });
  }
  return result;
}

// The fallback rule's choice, or null when nobody is available. fewestOpen
// is the only rule so far; a new one (e.g. leastWorkload) is a branch here
// and an entry in FALLBACKS.
async function fallbackLawyer() {
  const lawyers = await availableLawyers();
  if (!lawyers.length) return null;
  const load = await workload(lawyers);
  return [...lawyers].sort((a, b) => {
    const x = load.get(a.id);
    const y = load.get(b.id);
    return x.open - y.open || x.last - y.last;
  })[0];
}

async function tellAdmins(order, title, body, env) {
  for (const a of await activeAdmins()) {
    await notify(
      { audience: 'admin', to: a.id, type: 'auction.attention', title, body, link: `${env.origin}/admin/auctions?order=${order.orderNumber}` },
      env,
    );
  }
}

// ---------- Records ----------

const orderRef = (orderNumber) => docAt('Orders/' + orderNumber);
const bidsOf = async (orderNumber) => docs(await colAt(`Orders/${orderNumber}/Bids`).get()).map((b) => ({ ...b, bidId: b.id }));
const roundBids = (bids, round) => bids.filter((b) => Number(b.round) === Number(round));

async function activeAssignments(orderNumber) {
  return docs(await colAt(`Orders/${orderNumber}/Assignments`).get()).filter((a) => a.status !== 'cancelled');
}

// ---------- Opening ----------

// Opens the order's auction, when the rules say so. force: the admin's
// Restart (the rules' on/off switch and skipped services don't apply; a
// service-based service still never gets one).
// Returns the auction, or null when none was opened.
export async function openAuction(orderNumber, env, { force = false, by = '' } = {}) {
  const order = await orderByNumber(orderNumber);
  if (!order || !['placed', 'in_progress'].includes(order.orderStatus)) return null;
  if (order.serviceId && serviceBased(await serviceBySlug(order.serviceId))) return null;
  const r = await rules();
  if (!force && (!r.enabled || r.skipServices.includes(order.serviceId))) return null;
  if (['open', 'closing'].includes(order.auction?.status)) return null;
  // Already given to a lawyer (by hand): nothing to auction
  if ((await activeAssignments(orderNumber)).some((a) => a.role === 'lead')) return null;

  const openedAt = now();
  const auction = {
    status: 'open',
    round: (Number(order.auction?.round) || 0) + 1,
    openedAt,
    fallbackAt: later(r.fallbackSeconds, openedAt),
    closesAt: null,
    best: null,
    bidCount: 0,
    bidders: [],
    rules: r,
    outcome: '',
    winner: null,
    decidedAt: null,
    decidedBy: '',
    openedBy: by,
    error: '',
  };
  await orderRef(orderNumber).update({ auction, updatedAt: now() });

  for (const l of await availableLawyers()) {
    await notify(
      {
        audience: 'lawyer',
        to: l.id,
        type: 'auction.new',
        title: `New order to bid on: ${order.serviceName}`,
        body: `Order ${order.orderNumber} · bidding is open now. With no bid, it is given automatically in ${minutes(r.fallbackSeconds)}.`,
        link: `${env.origin}/workspace/auctions`,
      },
      env,
    );
  }
  return auction;
}

const minutes = (s) => (s < 120 ? `${s} seconds` : `${Math.round(s / 60)} minutes`);

// After an order is placed, or paid: an auction when the rules start one then
export async function auctionOn(moment, orderNumber, env) {
  try {
    const r = await rules();
    if (r.startOn === moment) await openAuction(orderNumber, env);
  } catch (err) {
    await log('auction open ' + orderNumber, err);
  }
}

// ---------- Bidding ----------

export async function placeBid(lawyerId, orderNumber, input, env) {
  const lawyer = await lawyerById(lawyerId);
  if (!lawyer || !['approved', 'active'].includes(lawyer.status)) throw new ApiError('FORBIDDEN');
  const bidId = 'BD-' + uuid().replace(/-/g, '').slice(0, 8).toUpperCase();
  let outbid = null;
  let late = false;

  try {
    await db.runTransaction(async (t) => {
      const snap = await t.get(orderRef(orderNumber));
      const a = snap.data()?.auction;
      if (!a || a.status !== 'open') throw new ApiError('AUCTION_CLOSED');
      if (isDue(a)) {
        late = true;
        throw new ApiError('AUCTION_CLOSED');
      }
      const values = cleanBid(input, a.rules);
      if (a.best && !beats(values, a.best, a.rules.criteria)) throw new ApiError('BID_NOT_BETTER');

      const placedAt = now();
      const bid = { round: a.round, lawyerId: lawyer.id, lawyerName: nameOf(lawyer), ...values, placedAt, status: 'leading' };
      t.set(docAt(`Orders/${orderNumber}/Bids/${bidId}`), bid);
      if (a.best?.bidId) {
        t.update(docAt(`Orders/${orderNumber}/Bids/${a.best.bidId}`), { status: 'outbid' });
        if (a.best.lawyerId !== lawyer.id) outbid = a.best;
      }
      t.update(orderRef(orderNumber), {
        'auction.best': { bidId, lawyerId: lawyer.id, lawyerName: bid.lawyerName, hours: values.hours, price: values.price, placedAt },
        'auction.bidCount': (Number(a.bidCount) || 0) + 1,
        'auction.bidders': [...new Set([...(a.bidders || []), lawyer.id])],
        'auction.closesAt': later(a.rules.bidWindowSeconds, placedAt),
        updatedAt: placedAt,
      });
    });
  } catch (err) {
    // The time was up: decide it now, so the lawyer sees the result
    if (late) await settle(orderNumber, env);
    throw err;
  }

  if (outbid) {
    const order = await orderByNumber(orderNumber);
    await notify(
      {
        audience: 'lawyer',
        to: outbid.lawyerId,
        type: 'auction.outbid',
        title: `Outbid: ${order.serviceName}`,
        body: `Another lawyer offered better on order ${orderNumber}. You can still bid while the timer runs.`,
        link: `${env.origin}/workspace/auctions`,
      },
      env,
    );
  }
  return bidId;
}

// ---------- Deciding ----------

// Claims the auction for deciding, so two deciders never give it twice.
// Returns the order (with its auction as it was), or null.
async function claim(orderNumber, { force = false } = {}) {
  return db.runTransaction(async (t) => {
    const snap = await t.get(orderRef(orderNumber));
    const order = snap.data();
    const a = order?.auction;
    if (!a || !(a.status === 'open' || stuck(a))) return null;
    if (!force && a.status === 'open' && !isDue(a)) return null;
    t.update(orderRef(orderNumber), { 'auction.status': 'closing', 'auction.closingAt': now() });
    return { id: snap.id, ...order };
  });
}

// Decides the order's auction when its time is up (or now, with force):
// the best bid wins; with none, the fallback rule chooses
export async function settle(orderNumber, env, { force = false, by = 'AI Law (auction)' } = {}) {
  const order = await claim(orderNumber, { force });
  if (!order) return false;
  const a = order.auction;
  const ref = orderRef(orderNumber);

  try {
    if (!['placed', 'in_progress'].includes(order.orderStatus)) {
      await ref.update({ 'auction.status': 'cancelled', 'auction.decidedAt': now(), 'auction.decidedBy': by });
      return true;
    }

    // The best bid whose lawyer can still take it
    const bids = ranked(roundBids(await bidsOf(orderNumber), a.round).filter((b) => b.status !== 'void'), a.rules.criteria);
    let lawyer = null;
    let bid = null;
    for (const b of bids) {
      const l = await lawyerById(b.lawyerId);
      if (l && ['approved', 'active'].includes(l.status)) {
        lawyer = l;
        bid = b;
        break;
      }
    }
    const outcome = bid ? 'bid' : 'fallback';
    if (!lawyer) lawyer = await fallbackLawyer();

    if (!lawyer) {
      await ref.update({ 'auction.status': 'unassigned', 'auction.decidedAt': now(), 'auction.decidedBy': by, updatedAt: now() });
      await tellAdmins(order, `No lawyer for ${order.orderNumber}`, `${order.serviceName}: no lawyer was available. Give it to a lawyer by hand.`, env);
      return true;
    }

    await give(order, lawyer, { bid, outcome, by, env, fee: fieldsOf(a.rules).includes('price') ? bid?.price : undefined });
    await closeBids(orderNumber, a.round, bid?.bidId);
    await tellOthers(order, bids, lawyer.id, env);
    return true;
  } catch (err) {
    await log('auction settle ' + orderNumber, err);
    await ref.update({ 'auction.status': 'error', 'auction.error': err.code || 'SERVER_ERROR', 'auction.decidedAt': now(), updatedAt: now() });
    await tellAdmins(order, `Auction failed: ${order.orderNumber}`, `${order.serviceName}: the order could not be given (${err.code || 'server error'}). Give it to a lawyer by hand.`, env);
    return true;
  }
}

// The assignment, the auction's result and the client's news
async function give(order, lawyer, { bid, outcome, by, env, fee, extras = {} }) {
  const hours = Number(bid?.hours) || null;
  const paid = order.paymentStatus === 'paid';
  const intro =
    outcome === 'bid'
      ? `You won the auction for this order with ${hours ? hours + ' h' : 'your bid'}.`
      : outcome === 'fallback'
        ? 'This order was given to you automatically (no bids came in).'
        : 'AI Law gave you this order.';
  const assignment = await assignLawyer(
    order,
    lawyer,
    {
      role: 'lead',
      promisedHours: hours,
      // Unpaid: the promised time starts at payment (orders/assignment/assignment.js: startPromisedClock)
      dueAt: hours && paid ? later(hours * 3600) : null,
      fee,
      bidId: bid?.bidId || '',
      source: outcome === 'manual' ? 'admin' : 'auction',
      by,
      intro,
      historyNote: outcome === 'bid' ? `won the auction (${hours} h)` : outcome === 'fallback' ? 'given automatically' : 'given by hand',
      // The admin's own choices (tasks, deadline, priority) over the above
      ...Object.fromEntries(Object.entries(extras).filter(([, v]) => v !== undefined && v !== '')),
    },
    env,
  );
  const winner = {
    lawyerId: lawyer.id,
    lawyerName: nameOf(lawyer),
    bidId: bid?.bidId || '',
    hours,
    price: bid?.price ?? null,
    assignmentId: assignment.assignmentId,
    dueAt: assignment.dueAt ? new Date(assignment.dueAt) : null,
  };
  await orderRef(order.orderNumber).update({
    'auction.status': 'assigned',
    'auction.outcome': outcome,
    'auction.winner': winner,
    'auction.decidedAt': now(),
    'auction.decidedBy': by,
    'auction.error': '',
    updatedAt: now(),
  });
  await tellClient(order, winner, env);
  return winner;
}

async function closeBids(orderNumber, round, wonId) {
  const batch = db.batch();
  for (const b of roundBids(await bidsOf(orderNumber), round)) {
    const status = b.id === wonId ? 'won' : b.status === 'void' ? 'void' : 'lost';
    if (b.status !== status) batch.update(docAt(`Orders/${orderNumber}/Bids/${b.id}`), { status });
  }
  await batch.commit();
}

// Bidders who didn't get it
async function tellOthers(order, bids, winnerId, env) {
  const others = [...new Set(bids.map((b) => b.lawyerId))].filter((id) => id !== winnerId);
  for (const id of others) {
    await notify(
      {
        audience: 'lawyer',
        to: id,
        type: 'auction.closed',
        title: `Order given: ${order.serviceName}`,
        body: `Order ${order.orderNumber} has been assigned to another lawyer. Thank you for bidding.`,
        link: `${env.origin}/workspace/auctions`,
      },
      env,
    );
  }
}

async function tellClient(order, winner, env) {
  if (!order.clientId) return;
  const r = await rules();
  const who = r.showLawyerNames ? winner.lawyerName : 'one of our lawyers';
  const when = winner.dueAt
    ? ` They promised delivery by ${winner.dueAt.toISOString().slice(0, 16).replace('T', ' ')} (UTC).`
    : winner.hours
      ? ` They promised delivery within ${winner.hours} hours of your payment.`
      : '';
  await notify(
    {
      audience: 'client',
      to: order.clientId,
      type: 'order.assigned',
      title: `A lawyer is on your order ${order.orderNumber}`,
      body: `Your order (${order.serviceName}) has been assigned to ${who}.${when}`,
      link: `${env.origin}/profile/orders/${order.orderId}`,
    },
    env,
  );
}

// Every auction whose time is up, decided now. Returns how many.
export async function settleDue(env) {
  const snap = await colAt('Orders').where('auction.status', 'in', ['open', 'closing']).get();
  let decided = 0;
  for (const d of snap.docs) {
    const a = d.data().auction;
    if (!isDue(a) && !stuck(a)) continue;
    if (await settle(d.id, env)) decided++;
  }
  return decided;
}

// ---------- The admin ----------

// Gives the order to this lawyer now, whatever happened before: an open
// auction ends, and the lawyer who had the order is taken off.
// extras: { tasks, dueAt, priority } from the order workspace's Assign
export async function assignByHand(orderNumber, lawyerId, caller, env, extras = {}) {
  const order = await orderByNumber(orderNumber);
  if (!order) throw new ApiError('ORDER_NOT_FOUND');
  if (!['placed', 'in_progress'].includes(order.orderStatus)) throw new ApiError('ORDER_CLOSED');
  const lawyer = await lawyerById(lawyerId);
  if (!lawyer || !['approved', 'active'].includes(lawyer.status)) throw new ApiError('LAWYER_NOT_AVAILABLE');

  const active = await activeAssignments(orderNumber);
  if (active.some((x) => x.role === 'lead' && x.lawyerId === lawyer.id)) throw new ApiError('ALREADY_ASSIGNED');

  // An open auction: stop it first, so it can't give the order meanwhile
  const a = order.auction;
  if (a?.status === 'open' || stuck(a)) await claim(orderNumber, { force: true });

  for (const x of active) {
    if (x.role === 'lead' || x.lawyerId === lawyer.id) {
      await cancelAssignment(order, x.id, env, caller.email, `reassigned to ${nameOf(lawyer)}`);
    }
  }

  // Their best bid in this round, if they bid: its promised time stands
  const own = a?.round ? ranked(roundBids(await bidsOf(orderNumber), a.round).filter((b) => b.lawyerId === lawyer.id && b.status !== 'void'), (a.rules || RULE_DEFAULTS).criteria)[0] : null;
  const fresh = await orderByNumber(orderNumber);
  const winner = await give(fresh, lawyer, { bid: own || null, outcome: 'manual', by: caller.email || 'admin', env, extras });
  if (a?.round) {
    const bids = roundBids(await bidsOf(orderNumber), a.round);
    if (a.status === 'open' || a.status === 'closing') {
      await closeBids(orderNumber, a.round, own?.bidId);
      await tellOthers(order, bids, lawyer.id, env);
    }
  }
  return winner;
}

// Closes the auction now: the best bid so far wins (or the fallback rule)
export async function closeNow(orderNumber, caller, env) {
  const order = await orderByNumber(orderNumber);
  if (!order) throw new ApiError('ORDER_NOT_FOUND');
  if (order.auction?.status !== 'open') throw new ApiError('AUCTION_CLOSED');
  await settle(orderNumber, env, { force: true, by: caller.email || 'admin' });
}

// A new round: the lawyer on the order is taken off, earlier bids are set
// aside (void), and lawyers bid again
export async function restart(orderNumber, caller, env) {
  const order = await orderByNumber(orderNumber);
  if (!order) throw new ApiError('ORDER_NOT_FOUND');
  if (order.serviceId && serviceBased(await serviceBySlug(order.serviceId))) throw new ApiError('SERVICE_BASED');
  if (!['placed', 'in_progress'].includes(order.orderStatus)) throw new ApiError('ORDER_CLOSED');
  if (order.auction?.status === 'open' || order.auction?.status === 'closing') {
    if (!(await claim(orderNumber, { force: true }))) throw new ApiError('AUCTION_BUSY');
  }
  for (const x of await activeAssignments(orderNumber)) {
    if (x.role === 'lead') await cancelAssignment(order, x.id, env, caller.email, 'auction restarted');
  }
  const batch = db.batch();
  for (const b of await bidsOf(orderNumber)) {
    if (['leading', 'outbid'].includes(b.status)) batch.update(docAt(`Orders/${orderNumber}/Bids/${b.id}`), { status: 'void' });
  }
  await batch.commit();
  // claim left it "closing": the new round replaces it
  await orderRef(orderNumber).update({ 'auction.status': 'restarting' });
  const opened = await openAuction(orderNumber, env, { force: true, by: caller.email || 'admin' });
  if (!opened) throw new ApiError('AUCTION_NOT_OPENED');
}

// ---------- What each side sees ----------

const serverNow = () => now().toISOString();

function times(a) {
  return {
    status: a.status,
    round: Number(a.round) || 0,
    openedAt: iso(a.openedAt),
    closesAt: iso(a.closesAt),
    fallbackAt: iso(a.fallbackAt),
    decidedAt: iso(a.decidedAt),
    outcome: a.outcome || '',
    bidCount: Number(a.bidCount) || 0,
    bidders: (a.bidders || []).length,
    fields: fieldsOf(a.rules || RULE_DEFAULTS),
    bidWindowSeconds: a.rules?.bidWindowSeconds ?? RULE_DEFAULTS.bidWindowSeconds,
    serverNow: serverNow(),
  };
}

const bidValues = (b) => (b ? { hours: b.hours ?? null, price: b.price ?? null } : null);

// The lawyer: the order (no client details), the best offer without who
// made it, and their own
export async function lawyerView(order, lawyerId, bids) {
  const a = order.auction;
  const r = a.rules || RULE_DEFAULTS;
  const service = order.serviceId ? await serviceBySlug(order.serviceId) : null;
  const round = roundBids(bids, a.round);
  const mine = ranked(round.filter((b) => b.lawyerId === lawyerId), r.criteria)[0] || null;
  const won = a.winner?.lawyerId === lawyerId;
  return {
    orderNumber: order.orderNumber,
    service: order.serviceName || '',
    items: (await orderItems(order.orderNumber)).map((i) => ({ name: i.name, quantity: Number(i.quantity) || 1 })),
    fee: service?.lawyerFee ? Number(service.lawyerFee) : null,
    currency: order.currency || 'GEL',
    paid: order.paymentStatus === 'paid',
    placedAt: iso(order.createdAt),
    ...times(a),
    limits: { minHours: r.minHours, maxHours: r.maxHours, minPrice: r.minPrice, maxPrice: r.maxPrice },
    best: bidValues(a.best),
    mine: mine ? { ...bidValues(mine), placedAt: iso(mine.placedAt), status: mine.status } : null,
    leading: a.status === 'open' && a.best?.lawyerId === lawyerId,
    result: a.status === 'assigned' ? (won ? 'won' : mine ? 'lost' : 'closed') : a.status === 'open' ? '' : 'closed',
    assignmentId: won ? a.winner.assignmentId : '',
  };
}

// The client: how many compete, each offer's time (no fees), the result
export function clientView(order, bids) {
  const a = order.auction;
  if (!a) return null;
  const names = a.rules?.showLawyerNames === true;
  const round = roundBids(bids, a.round).filter((b) => b.status !== 'void');
  // Lawyer 1, 2 … in the order they first bid
  const labels = new Map();
  [...round]
    .sort((x, y) => (toDate(x.placedAt) || 0) - (toDate(y.placedAt) || 0))
    .forEach((b) => labels.has(b.lawyerId) || labels.set(b.lawyerId, names ? b.lawyerName : `Lawyer ${labels.size + 1}`));
  const label = (id, name) => labels.get(id) || (names ? name : 'Our lawyer');
  return {
    ...times(a),
    status: a.status === 'closing' || a.status === 'restarting' ? 'open' : a.status,
    fields: ['hours'],
    bids: round
      .sort((x, y) => (toDate(y.placedAt) || 0) - (toDate(x.placedAt) || 0))
      .map((b) => ({ lawyer: label(b.lawyerId, b.lawyerName), hours: b.hours ?? null, placedAt: iso(b.placedAt), status: b.status })),
    best: a.best ? { lawyer: label(a.best.lawyerId, a.best.lawyerName), hours: a.best.hours ?? null } : null,
    winner: a.winner
      ? { lawyer: label(a.winner.lawyerId, a.winner.lawyerName), hours: a.winner.hours ?? null, dueAt: iso(a.winner.dueAt) }
      : null,
  };
}

// The admin: everything, with names
export function adminView(order, bids) {
  const a = order.auction;
  return {
    orderNumber: order.orderNumber,
    orderId: order.orderId || '',
    service: order.serviceName || '',
    client: order.customerName || '',
    total: Number(order.total) || 0,
    currency: order.currency || 'GEL',
    paid: order.paymentStatus === 'paid',
    orderStatus: order.orderStatus || '',
    placedAt: iso(order.createdAt),
    ...(a ? times(a) : { status: 'none', serverNow: serverNow() }),
    rules: a?.rules || null,
    error: a?.error || '',
    decidedBy: a?.decidedBy || '',
    best: a?.best ? { ...bidValues(a.best), lawyerId: a.best.lawyerId, lawyerName: a.best.lawyerName } : null,
    winner: a?.winner ? { ...a.winner, dueAt: iso(a.winner.dueAt) } : null,
    bids: bids
      .sort((x, y) => Number(y.round) - Number(x.round) || (toDate(y.placedAt) || 0) - (toDate(x.placedAt) || 0))
      .map((b) => ({
        bidId: b.id,
        round: Number(b.round) || 0,
        lawyerId: b.lawyerId,
        lawyerName: b.lawyerName,
        ...bidValues(b),
        placedAt: iso(b.placedAt),
        status: b.status,
      })),
  };
}

export { bidsOf };
