// ==========================================================
// Plugin: analytics (admin) — the Analytics section of the Admin Panel
//   analytics:get { tab, range | from, to }
//     tab    services | clients | orders | lawyers | blog | website
//     range  30d | 3m | 6m | 1y (default 3m), or from/to as "yyyy-MM-dd"
// Every figure is counted from Firestore when asked; nothing is typed in or
// stored twice. Trends compare the period with the same length just before it.
// Money is counted in the main currency (GEL); orders in other currencies
// are left out of the money figures and counted in `otherCurrencies`.
// Figures that need data not collected yet come back null, with the field
// they wait for in `waiting` (the panel says "no data yet"):
//   clients.gender, clients.country, clients.entityType, clients.source,
//   orders.referral, Blog views per day (Blog/{slug}/Views/{day}),
//   Staff rating, Services/{slug}/PriceHistory.
// Website traffic comes from Google Analytics 4 (the Data API), once
// Settings/analytics holds its propertyId and the functions' service account
// is a Viewer on that property.
// Needs the "analytics" permission (doors/guard.js).
// ==========================================================

import { ApiError, db, formatDate, toDate, colAt } from '../shared/app.js';
import { requirePermission } from '../doors/guard.js';
import { GoogleAuth } from 'google-auth-library';
import { docs, setting } from '../shared/records.js';

const DAY = 24 * 60 * 60 * 1000;
const MAIN = 'GEL';
const RANGES = { '30d': 30, '3m': 91, '6m': 182, '1y': 365 };
const OPEN = ['placed', 'in_progress'];
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

// ---------- Period ----------

function period(data = {}) {
  let from;
  let to;
  if (DAY_TEXT.test(data.from || '') && DAY_TEXT.test(data.to || '')) {
    from = new Date(data.from + 'T00:00:00+04:00');
    to = new Date(data.to + 'T23:59:59.999+04:00');
  } else {
    const days = RANGES[data.range] || RANGES['3m'];
    to = new Date(formatDate(new Date()) + 'T23:59:59.999+04:00');
    from = new Date(to.getTime() - days * DAY + 1);
  }
  if (from > to) throw new ApiError('INVALID_PERIOD');
  const length = to - from;
  const days = Math.round(length / DAY);
  return {
    from,
    to,
    before: { from: new Date(from.getTime() - length - 1), to: new Date(from.getTime() - 1) },
    unit: days <= 31 ? 'day' : days <= 184 ? 'week' : 'month',
    label: { from: formatDate(from), to: formatDate(to) },
  };
}

const within = (value, p) => {
  const d = toDate(value);
  return !!d && d >= p.from && d <= p.to;
};

const round = (n) => Math.round(Number(n || 0) * 100) / 100;
const sum = (list, fn) => round(list.reduce((n, x) => n + Number(fn(x) || 0), 0));
// % change from before to now; null when there is nothing to compare with
const change = (now, before) => (before ? round(((now - before) / before) * 100) : now ? null : 0);

// The bucket a date falls in: a day, the Monday of its week, or its month
function bucketKey(date, unit) {
  if (unit === 'month') return formatDate(date, 'yyyy-MM');
  if (unit === 'day') return formatDate(date);
  // Noon of the Tbilisi day, read as UTC: its weekday is the calendar's
  const day = new Date(formatDate(date) + 'T12:00:00Z');
  const weekday = (day.getUTCDay() + 6) % 7; // Monday 0
  return new Date(day.getTime() - weekday * DAY).toISOString().slice(0, 10);
}

// Empty buckets over the whole period, then filled by add(date, values)
function series(p, fields) {
  const buckets = new Map();
  for (let t = p.from.getTime(); t <= p.to.getTime(); t += DAY) {
    const key = bucketKey(new Date(t), p.unit);
    if (!buckets.has(key)) buckets.set(key, { key, ...Object.fromEntries(fields.map((f) => [f, 0])) });
  }
  return {
    add(date, values) {
      const b = buckets.get(bucketKey(toDate(date), p.unit));
      if (b) for (const [k, v] of Object.entries(values)) b[k] = round(b[k] + v);
    },
    done: () => ({ unit: p.unit, points: [...buckets.values()] }),
  };
}

// [{ label, value }] sorted largest first, from a { label: value } map
const ranked = (map, limit = 20) =>
  Object.entries(map)
    .map(([label, value]) => ({ label, value: round(value) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);

const countBy = (list, fn) => {
  const map = {};
  list.forEach((x) => {
    const key = fn(x);
    map[key] = (map[key] || 0) + 1;
  });
  return map;
};

// ---------- Data ----------

const isMain = (o) => (o.currency || MAIN) === MAIN;
const paid = (o) => o.paymentStatus === 'paid' && o.archived !== true;
const paidDate = (o) => o.paidAt || o.createdAt;

// Records inside another collection's records (e.g. Orders/{n}/Items),
// with the parent's id; other collections with the same name are left out
async function inside(parent, name, as) {
  const snap = await db.collectionGroup(name).get();
  return snap.docs.filter((d) => d.ref.parent.parent?.parent.id === parent).map((d) => ({ ...d.data(), id: d.id, [as]: d.ref.parent.parent.id }));
}

async function load(...names) {
  const loaders = {
    orders: async () => docs(await colAt('Orders').get()).filter((o) => o.archived !== true),
    items: () => inside('Orders', 'Items', 'orderNumber'),
    assignments: () => inside('Orders', 'Assignments', 'orderNumber'),
    services: async () => docs(await colAt('Services').get()),
    clients: async () =>
      docs(await colAt('Clients').get()).filter((c) => !['merged', 'deleted'].includes(c.status) && c.archived !== true && c.role !== 'admin'),
    staff: async () => docs(await colAt('Staff').get()).filter((s) => s.archived !== true),
    blog: async () => docs(await colAt('Blog').get()),
    views: async () => (await inside('Blog', 'Views', 'slug')).map((v) => ({ ...v, day: v.id })),
    prices: () => inside('Services', 'PriceHistory', 'serviceId'),
  };
  const values = await Promise.all(names.map((n) => loaders[n]()));
  return Object.fromEntries(names.map((n, i) => [n, values[i]]));
}

// Revenue per service from the lines of paid orders (an order can hold several)
function revenueByService(orders, items, p) {
  const byNumber = Object.fromEntries(orders.map((o) => [o.id, o]));
  const map = {};
  items.forEach((i) => {
    const o = byNumber[i.orderNumber];
    if (!o || !paid(o) || !isMain(o) || (p && !within(paidDate(o), p))) return;
    map[i.serviceId] = round((map[i.serviceId] || 0) + Number(i.lineTotal || 0));
  });
  return map;
}

// ---------- Services ----------

async function servicesTab(p) {
  const { orders, items, services, prices } = await load('orders', 'items', 'services', 'prices');
  const categories = ((await setting('categories')).list || []).filter((c) => c.status === 'active');
  const active = services.filter((s) => s.status === 'active');
  const nameOf = Object.fromEntries(services.map((s) => [s.id, s.name || s.id]));

  const now = revenueByService(orders, items, p);
  const before = revenueByService(orders, items, p.before);
  const totalNow = sum(Object.values(now), (x) => x);
  const totalBefore = sum(Object.values(before), (x) => x);

  // Every active service, also those that earned nothing
  const perService = active.map((s) => ({ label: s.name || s.id, value: now[s.id] || 0 })).sort((a, b) => b.value - a.value);

  // Average listed price at a moment: each active service's price then
  // (its last price history entry up to that moment)
  const priceAt = (s, when) => {
    const list = prices.filter((h) => h.serviceId === s.id && toDate(h.at) <= when).sort((a, b) => toDate(b.at) - toDate(a.at));
    return list.length ? Number(list[0].price) : null;
  };
  const avgNow = active.length ? round(sum(active, (s) => s.price) / active.length) : 0;
  const thenList = active.map((s) => priceAt(s, p.from)).filter((x) => x !== null);
  const avgThen = thenList.length === active.length && thenList.length ? round(thenList.reduce((a, b) => a + b, 0) / thenList.length) : null;

  const trend = series(p, ['revenue']);
  orders.filter((o) => paid(o) && isMain(o) && within(paidDate(o), p)).forEach((o) => trend.add(paidDate(o), { revenue: Number(o.total || 0) }));

  // One revenue line per active service, from the lines of its paid orders
  const byNumber = Object.fromEntries(orders.map((o) => [o.id, o]));
  const lines = Object.fromEntries(active.map((s) => [s.id, series(p, ['revenue'])]));
  items.forEach((i) => {
    const o = byNumber[i.orderNumber];
    if (!lines[i.serviceId] || !o || !paid(o) || !isMain(o) || !within(paidDate(o), p)) return;
    lines[i.serviceId].add(paidDate(o), { revenue: Number(i.lineTotal || 0) });
  });

  return {
    activeServices: active.length,
    categories: categories.length,
    averagePrice: avgNow,
    revenue: totalNow,
    highest: perService[0] || null,
    lowest: perService.length ? perService[perService.length - 1] : null,
    revenueChange: change(totalNow, totalBefore),
    averagePriceChange: avgThen === null ? null : change(avgNow, avgThen),
    revenueByService: perService,
    ordersByService: ranked(countBy(orders.filter((o) => within(o.createdAt, p)), (o) => nameOf[o.serviceId] || o.serviceName || 'Several services')),
    revenueTrend: trend.done(),
    revenueTrendByService: active.map((s) => ({ id: s.id, label: s.name || s.id, ...lines[s.id].done() })),
    waiting: avgThen === null ? ['Services/{slug}/PriceHistory'] : [],
  };
}

// ---------- Clients ----------

async function clientsTab(p) {
  const { orders, clients } = await load('orders', 'clients');
  const paidOrders = orders.filter((o) => paid(o) && isMain(o));
  const spent = {};
  paidOrders.forEach((o) => (spent[o.clientId] = round((spent[o.clientId] || 0) + Number(o.total || 0))));
  const ids = new Set(clients.map((c) => c.id));
  const paying = Object.keys(spent).filter((id) => ids.has(id));
  const top = paying.sort((a, b) => spent[b] - spent[a])[0];
  const nameOf = (id) => {
    const c = clients.find((x) => x.id === id);
    return c ? c.displayName || c.email || c.id : id;
  };

  const unknown = (v) => (v ? String(v) : 'Not recorded');
  const newIn = (q) => clients.filter((c) => within(c.createdAt, q)).length;
  const existingAtStart = clients.filter((c) => toDate(c.createdAt) && toDate(c.createdAt) < p.from).length;

  // New registrations in each of the last three months
  const months = [];
  for (let i = 2; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - i);
    const key = formatDate(d, 'yyyy-MM');
    months.push({ label: key, value: clients.filter((c) => toDate(c.createdAt) && formatDate(c.createdAt, 'yyyy-MM') === key).length });
  }

  // Client growth: new clients in each bucket and the running total
  const growth = series(p, ['new', 'total']);
  clients.filter((c) => within(c.createdAt, p)).forEach((c) => growth.add(c.createdAt, { new: 1 }));
  const growthTrend = growth.done();
  let running = existingAtStart;
  growthTrend.points.forEach((point) => (point.total = running += point.new));

  const recorded = (key) => clients.some((c) => c[key]);
  return {
    total: clients.length,
    registered: clients.filter((c) => c.userId).length,
    byLevel: countBy(clients, (c) => c.type || 'guest'),
    paying: paying.length,
    withOpenOrders: new Set(orders.filter((o) => OPEN.includes(o.orderStatus)).map((o) => o.clientId)).size,
    byEntity: ranked(countBy(clients, (c) => unknown(c.entityType))),
    byGender: ranked(countBy(clients, (c) => unknown(c.gender))),
    byCountry: ranked(countBy(clients, (c) => unknown(c.country))),
    averageSpending: paying.length ? round(paying.reduce((n, id) => n + spent[id], 0) / paying.length) : 0,
    topClient: top ? { label: nameOf(top), value: spent[top] } : null,
    newLastThreeMonths: months,
    newInPeriod: newIn(p),
    growthRate: existingAtStart ? round((newIn(p) / existingAtStart) * 100) : null,
    growthTrend,
    waiting: ['entityType', 'gender', 'country'].filter((k) => !recorded(k)).map((k) => 'Clients.' + k),
  };
}

// ---------- Orders ----------

async function ordersTab(p) {
  const { orders, assignments, staff } = await load('orders', 'assignments', 'staff');
  const inPeriod = orders.filter((o) => within(o.createdAt, p));
  const status = countBy(orders, (o) => o.orderStatus || 'placed');
  const trend = series(p, ['orders']);
  inPeriod.forEach((o) => trend.add(o.createdAt, { orders: 1 }));

  const lawyerName = Object.fromEntries(staff.map((s) => [s.id, [s.firstName, s.lastName].filter(Boolean).join(' ') || s.id]));
  const leadOf = {};
  assignments.filter((a) => a.role === 'lead').forEach((a) => (leadOf[a.orderNumber] = a.lawyerId));

  const completed = orders.filter((o) => o.orderStatus === 'completed' && toDate(o.completedAt) && toDate(o.createdAt));
  const withDeadline = completed.filter((o) => toDate(o.dueAt));
  const onTime = withDeadline.filter((o) => toDate(o.completedAt) <= toDate(o.dueAt));
  const overdue = orders.filter((o) => OPEN.includes(o.orderStatus) && toDate(o.dueAt) && toDate(o.dueAt) < new Date());

  return {
    total: orders.length,
    pending: status.placed || 0,
    inProgress: status.in_progress || 0,
    completed: status.completed || 0,
    cancelled: status.cancelled || 0,
    newInPeriod: inPeriod.length,
    volumeChange: change(inPeriod.length, orders.filter((o) => within(o.createdAt, p.before)).length),
    trend: trend.done(),
    byService: ranked(countBy(inPeriod, (o) => o.serviceName || 'Unknown')),
    byLawyer: ranked(countBy(inPeriod.filter((o) => leadOf[o.id]), (o) => lawyerName[leadOf[o.id]] || leadOf[o.id])),
    averageCompletionDays: completed.length ? round(sum(completed, (o) => (toDate(o.completedAt) - toDate(o.createdAt)) / DAY) / completed.length) : null,
    onTimeRate: withDeadline.length ? round((onTime.length / withDeadline.length) * 100) : null,
    overdue: overdue.length,
    waiting: withDeadline.length ? [] : ['Orders.dueAt'],
  };
}

// ---------- Lawyers ----------

async function lawyersTab(p) {
  const { orders, assignments, staff } = await load('orders', 'assignments', 'staff');
  const lawyers = staff.filter((s) => ['approved', 'active'].includes(s.status));
  const name = (id) => {
    const s = staff.find((x) => x.id === id);
    return s ? [s.firstName, s.lastName].filter(Boolean).join(' ') || s.id : id;
  };
  const orderOf = Object.fromEntries(orders.map((o) => [o.id, o]));
  const leads = assignments.filter((a) => a.role === 'lead' && orderOf[a.orderNumber]);

  const revenue = {};
  // One revenue line for all lawyers' orders, and one per lawyer (as lead)
  const all = series(p, ['revenue']);
  const lines = Object.fromEntries(lawyers.map((s) => [s.id, series(p, ['revenue'])]));
  leads.forEach((a) => {
    const o = orderOf[a.orderNumber];
    if (!paid(o) || !isMain(o) || !within(paidDate(o), p)) return;
    revenue[name(a.lawyerId)] = round((revenue[name(a.lawyerId)] || 0) + Number(o.total || 0));
    all.add(paidDate(o), { revenue: Number(o.total || 0) });
    lines[a.lawyerId]?.add(paidDate(o), { revenue: Number(o.total || 0) });
  });
  const earnings = {};
  assignments.forEach((a) => {
    if (!orderOf[a.orderNumber] || !within(a.assignedAt, p)) return;
    earnings[name(a.lawyerId)] = round((earnings[name(a.lawyerId)] || 0) + Number(a.fee || 0));
  });
  const rated = lawyers.filter((s) => Number(s.ratingCount) > 0);
  const ratings = Object.fromEntries(rated.map((s) => [name(s.id), Number(s.rating)]));
  const revenueList = ranked(revenue);
  const earningList = ranked(earnings);
  const ratingList = ranked(ratings);

  return {
    total: lawyers.length,
    applications: staff.filter((s) => s.status === 'applied').length,
    withActiveOrders: new Set(
      assignments.filter((a) => OPEN.includes(orderOf[a.orderNumber]?.orderStatus) && a.status !== 'done').map((a) => a.lawyerId),
    ).size,
    revenue: sum(revenueList, (x) => x.value),
    topRevenue: revenueList[0] || null,
    revenueByLawyer: revenueList,
    revenueTrend: all.done(),
    revenueTrendByLawyer: lawyers.map((s) => ({ id: s.id, label: name(s.id), ...lines[s.id].done() })),
    earnings: sum(earningList, (x) => x.value),
    topEarner: earningList[0] || null,
    earningsByLawyer: earningList,
    averageRating: rated.length ? round(sum(rated, (s) => s.rating) / rated.length) : null,
    topRated: ratingList[0] || null,
    ratingByLawyer: ratingList,
    waiting: rated.length ? [] : ['Staff.rating'],
  };
}

// ---------- Blog ----------

async function blogTab(p) {
  const { blog, views, clients, orders } = await load('blog', 'views', 'clients', 'orders');
  const published = blog.filter((b) => b.status === 'published' || b.status === 'scheduled');
  const titleOf = Object.fromEntries(blog.map((b) => [b.id, b.title || b.id]));
  const day = (v) => new Date(v.day + 'T12:00:00+04:00');

  const viewsIn = views.filter((v) => DAY_TEXT.test(v.day) && within(day(v), p));
  const perArticle = {};
  viewsIn.forEach((v) => (perArticle[titleOf[v.slug] || v.slug] = (perArticle[titleOf[v.slug] || v.slug] || 0) + Number(v.count || 0)));
  const perCategory = {};
  viewsIn.forEach((v) => {
    const cat = blog.find((b) => b.id === v.slug)?.category || 'No category';
    perCategory[cat] = (perCategory[cat] || 0) + Number(v.count || 0);
  });
  const totalViews = sum(viewsIn, (v) => v.count);
  const trend = series(p, ['views']);
  viewsIn.forEach((v) => trend.add(day(v), { views: Number(v.count || 0) }));

  // Came from the blog: the first page a visitor opened was an article
  // (clients.source / orders.referral = "blog:<slug>")
  const fromBlog = (value) => String(value || '').startsWith('blog:');
  const blogClients = clients.filter((c) => fromBlog(c.source) && within(c.createdAt, p));
  const blogOrders = orders.filter((o) => fromBlog(o.referral) && within(o.createdAt, p));
  const article = (value) => titleOf[String(value).slice(5)] || String(value).slice(5);

  return {
    published: published.length,
    categories: new Set(published.map((b) => b.category).filter(Boolean)).size,
    views: totalViews,
    allTimeViews: sum(blog, (b) => b.views),
    mostViewed: ranked(perArticle)[0] || null,
    topCategory: ranked(perCategory)[0] || null,
    averageViews: published.length ? round(totalViews / published.length) : 0,
    viewsByArticle: ranked(perArticle),
    viewsByCategory: ranked(perCategory),
    trend: trend.done(),
    readersByCountry: null,
    registrations: blogClients.length,
    orders: blogOrders.length,
    conversionRate: totalViews ? round((blogClients.length / totalViews) * 100) : null,
    registrationsByArticle: ranked(countBy(blogClients, (c) => article(c.source))),
    ordersByArticle: ranked(countBy(blogOrders, (o) => article(o.referral))),
    waiting: [...(views.length ? [] : ['Blog/{slug}/Views']), 'Google Analytics (readers by country)'],
  };
}

// ---------- Website ----------

// Google Analytics 4 through its Data API, with the functions' own service
// account (it must be a Viewer on the property)
const gaAuth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/analytics.readonly'] });

async function gaReport(property, body) {
  const client = await gaAuth.getClient();
  const res = await client.request({
    url: `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,
    method: 'POST',
    data: body,
  });
  return res.data;
}

const gaDay = (d) => formatDate(d);
// A report's rows as [{ label, value }] (first dimension, first metric)
const gaRows = (report) =>
  (report.rows || []).map((r) => ({ label: r.dimensionValues[0].value || '(not set)', value: Number(r.metricValues[0].value) || 0 }));

const GA_TOTALS = ['activeUsers', 'newUsers', 'sessions', 'screenPageViews', 'averageSessionDuration', 'engagementRate'];

async function websiteTab(p) {
  const property = String((await setting('analytics')).propertyId || '').trim();
  if (!property) return { connected: false, waiting: ['Settings/analytics.propertyId'] };

  const range = (q) => ({ startDate: gaDay(q.from), endDate: gaDay(q.to) });
  const now = [range(p)];
  let totals, daily, pages, sources, countries, devices;
  try {
    [totals, daily, pages, sources, countries, devices] = await Promise.all([
      gaReport(property, { dateRanges: [range(p), range(p.before)], metrics: GA_TOTALS.map((name) => ({ name })) }),
      gaReport(property, { dateRanges: now, dimensions: [{ name: 'date' }], metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }] }),
      gaReport(property, {
        dateRanges: now,
        dimensions: [{ name: 'pagePath' }],
        metrics: [{ name: 'screenPageViews' }],
        orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
        limit: 10,
      }),
      gaReport(property, { dateRanges: now, dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }], orderBys: [{ metric: { metricName: 'sessions' }, desc: true }] }),
      gaReport(property, {
        dateRanges: now,
        dimensions: [{ name: 'country' }],
        metrics: [{ name: 'activeUsers' }],
        orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
        limit: 10,
      }),
      gaReport(property, { dateRanges: now, dimensions: [{ name: 'deviceCategory' }], metrics: [{ name: 'activeUsers' }] }),
    ]);
  } catch (error) {
    console.error('Google Analytics', error?.response?.data || error);
    return { connected: false, failed: true, waiting: ['Google Analytics access (service account as Viewer, Data API enabled)'] };
  }

  // With two date ranges each row carries a dateRange dimension: date_range_0 = now
  const pick = (which) => {
    const row = (totals.rows || []).find((r) => r.dimensionValues?.[0]?.value === which) || (which === 'date_range_0' ? totals.rows?.[0] : null);
    return Object.fromEntries(GA_TOTALS.map((name, i) => [name, Number(row?.metricValues?.[i]?.value) || 0]));
  };
  const a = pick('date_range_0');
  const b = pick('date_range_1');

  const trend = series(p, ['visitors', 'views']);
  (daily.rows || []).forEach((r) => {
    const d = r.dimensionValues[0].value; // yyyyMMdd
    const date = new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T12:00:00+04:00`);
    trend.add(date, { visitors: Number(r.metricValues[0].value) || 0, views: Number(r.metricValues[1].value) || 0 });
  });

  return {
    connected: true,
    visitors: a.activeUsers,
    visitorsChange: change(a.activeUsers, b.activeUsers),
    newVisitors: a.newUsers,
    sessions: a.sessions,
    pageViews: a.screenPageViews,
    pageViewsChange: change(a.screenPageViews, b.screenPageViews),
    averageSession: round(a.averageSessionDuration),
    engagementRate: round(a.engagementRate * 100),
    trend: trend.done(),
    topPages: gaRows(pages),
    bySource: gaRows(sources),
    byCountry: gaRows(countries),
    byDevice: gaRows(devices),
    waiting: [],
  };
}

const TABS = { services: servicesTab, clients: clientsTab, orders: ordersTab, lawyers: lawyersTab, blog: blogTab, website: websiteTab };

async function get(caller, data) {
  requirePermission(caller, 'analytics');
  const tab = TABS[data.tab];
  if (!tab) throw new ApiError('UNKNOWN_TAB');
  const p = period(data);
  return { tab: data.tab, period: p.label, unit: p.unit, currency: MAIN, ...(await tab(p)) };
}

export default {
  id: 'analytics',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    'analytics:get': {
      says: 'The Analytics page figures for one tab and period',
      fields: {
        tab: 'services | clients | orders | lawyers | blog | website',
        range: '30d | 3m | 6m | 1y',
        from: 'start day yyyy-MM-dd, instead of range',
        to: 'end day yyyy-MM-dd',
      },
      need: ['tab'],
    },
  },
  sides: ['admin'],
  actions: {
    admin: {
      'analytics:get': (caller, data) => get(caller, data),
    },
  },
};
