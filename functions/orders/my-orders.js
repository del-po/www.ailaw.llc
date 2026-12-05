// ==========================================================
// Plugin: my orders (client)
//   getOrders, getOrder   the profile's Orders page; one order carries its
//                         progress tracker (orders/progress.js): steps,
//                         dates and the updates meant for the client, and
//                         its folder (folderId: the path inside the client's
//                         folder, for the documents plugin's getFolder)
//   orders:list           orders with steps (from the chat), with progress
//   get_my_orders         the chat's tool: progress in plain words + cards
//   orders:rate           the client rates a completed order (1–5 stars,
//                         optional comment); the rating also goes to the
//                         order's lead lawyer, whose average (Staff rating,
//                         ratingCount) is counted again from all their ratings
// A client only ever sees their own orders.
// ==========================================================

import { ApiError, cleanKey, cleanText, db, now, toDate, colAt, docAt } from '../shared/app.js';
import { addPart } from '../chat/chat.js';
import { clientSteps, orderCard, toOrder } from './orders.js';
import { clientByUid, docs, orderById, orderItems, orderSteps } from '../shared/records.js';
import { resumePaid } from './steps.js';
import { progressView } from './progress.js';

const isUrl = (v) => /^https?:\/\/\S+$/.test(String(v || ''));

async function myOrders(caller) {
  const snap = await colAt('Orders').where('userId', '==', caller.uid).get();
  return docs(snap).sort((a, b) => (toDate(b.createdAt) || 0) - (toDate(a.createdAt) || 0));
}

async function getOrder(caller, data) {
  const order = await orderById(cleanKey(data.orderId));
  if (!order || order.userId !== caller.uid) throw new ApiError('ORDER_NOT_FOUND');
  return {
    ...toOrder(order, await orderItems(order.orderNumber)),
    tracker: await progressView(order, await orderSteps(order.orderNumber), 'client'),
    folderId: await orderFolderId(caller, order),
  };
}

// The order's folder for the documents plugin: "Orders/<number>", or (older
// orders) a path inside the client's own folder; '' = none yet
async function orderFolderId(caller, order) {
  const folder = String(order.folder || '');
  if (folder.startsWith('Orders/')) return folder;
  const base = (await clientByUid(caller.uid))?.folder || '';
  if (!base || base.startsWith('drive:') || !folder.startsWith(base + '/')) return '';
  return folder.slice(base.length + 1);
}

// ---------- Rating ----------

async function rateOrder(caller, data) {
  const order = await orderById(cleanKey(data.orderId));
  if (!order || order.userId !== caller.uid) throw new ApiError('ORDER_NOT_FOUND');
  if (order.orderStatus !== 'completed') throw new ApiError('ORDER_NOT_COMPLETED');
  const rating = Number(data.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ApiError('INVALID_RATING');
  const comment = cleanText(data.comment || '', 1000, 'INVALID_COMMENT');

  const ref = docAt('Orders/' + order.orderNumber);
  await ref.update({ rating, ratingComment: comment, ratedAt: now() });
  const leads = docs(await ref.collection('Assignments').where('role', '==', 'lead').get());
  for (const lead of leads) {
    await ref.collection('Assignments').doc(lead.id).update({ rating });
    await recountRating(lead.lawyerId);
  }
  return { rating, comment };
}

// A lawyer's average from every rated order they led
async function recountRating(lawyerId) {
  if (!lawyerId) return;
  const snap = await db.collectionGroup('Assignments').where('lawyerId', '==', lawyerId).get();
  const ratings = snap.docs.map((d) => Number(d.data().rating)).filter((r) => r >= 1 && r <= 5);
  const average = ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100 : 0;
  await docAt('Staff/' + lawyerId).update({ rating: average, ratingCount: ratings.length });
}

// Orders with steps, newest first; placed and in_progress both show as in progress
async function listWithSteps(caller, env) {
  if (!caller.signedIn) return [];
  await resumePaid(env);
  const result = [];
  for (const o of await myOrders(caller)) {
    const steps = await orderSteps(o.orderNumber);
    if (!steps.length) continue;
    const done = o.orderStatus === 'completed';
    result.push({
      orderId: o.orderNumber,
      title: o.serviceName,
      status: done || o.orderStatus === 'cancelled' ? o.orderStatus : 'in_progress',
      price: Number(o.total),
      currency: o.currency,
      createdAt: toDate(o.createdAt)?.getTime() || 0,
      details: o.details || {},
      steps: clientSteps(steps),
      files: done ? steps.map((s) => s.result).filter(isUrl) : [],
    });
  }
  return result;
}

export default {
  id: 'my-orders',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    'orders:rate': {
      says: 'Rates one of their completed orders, 1 to 5 stars, with an optional comment',
      fields: { orderId: 'the order number', rating: 'number 1 to 5', comment: 'their words, optional' },
      need: ['orderId', 'rating'],
      changes: true,
    },
  },
  sides: ['client'],
  actions: {
    client: {
      getOrders: async (caller) => (await myOrders(caller)).slice(0, 100).map((o) => toOrder(o)),
      getOrder: (caller, data) => getOrder(caller, data),
      'orders:list': { guest: true, run: (caller, data, env) => listWithSteps(caller, env) },
      'orders:rate': (caller, data) => rateOrder(caller, data),
    },
  },
  tools: {
    my_order_details: {
      sides: ['client'],
      description: 'One of the signed-in client\'s orders in full (by its number AIL-…): services, prices, statuses, payment reference.',
      parameters: { type: 'object', properties: { order: { type: 'string' } }, required: ['order'] },
      run: async (ctx, args) => {
        if (!ctx.caller.signedIn) return { error: 'SIGN_IN_REQUIRED' };
        const wanted = String(args.order || '').trim().toUpperCase();
        const order = (await myOrders(ctx.caller)).find((o) => o.orderNumber === wanted);
        if (!order) return { error: 'ORDER_NOT_FOUND' };
        addPart(ctx, await orderCard(order.orderNumber));
        return toOrder(order, await orderItems(order.orderNumber));
      },
    },
    get_my_orders: {
      sides: ['client'],
      description: "The signed-in client's orders with the progress of each.",
      run: async (ctx) => {
        if (!ctx.caller.signedIn) return { error: 'SIGN_IN_REQUIRED' };
        const orders = await listWithSteps(ctx.caller, ctx.env);
        for (const o of orders.filter((o) => o.status !== 'completed').slice(0, 3)) {
          addPart(ctx, await orderCard(o.orderId));
        }
        return orders.slice(0, 10).map((o) => ({
          orderId: o.orderId,
          service: o.title,
          status: o.status,
          steps: o.steps.map((s) => `${s.label}: ${s.status}`).join('; '),
        }));
      },
    },
  },
};
