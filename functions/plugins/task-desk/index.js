// ==========================================================
// Plugin: task desk (admin)
// Orders:
//   adminListOrders, adminGetOrder
//   adminUpdateOrder   statuses; paid → PaidAt and "in progress" here, the
//                      receipt and the next steps by the on-paid job
// Lawyer work:
//   admin:tasks         lawyer steps waiting to be done, and results waiting
//                       for approval (status review), oldest first
//   admin:completeStep  marks one done (with its file link) and moves on
//   admin:assign        gives an order to a lawyer (core/assignment.js:
//                       assignLawyer). A lead replaces the lead before and
//                       ends an open auction (core/auction.js: assignByHand),
//                       and the client hears of it; a reviewer joins
// ==========================================================

import { ApiError, cleanKey, db, iso, now, toDate } from '../../core/app.js';
import { toOrder } from '../../core/orders.js';
import { docs, lawyerById, orderById, orderByNumber, orderItems } from '../../core/records.js';
import { completeStep, resumePaid } from '../../core/steps.js';
import { ROLES, assignLawyer } from '../../core/assignment.js';
import { assignByHand } from '../../core/auction.js';

const ORDER_STATUSES = ['placed', 'in_progress', 'completed', 'cancelled'];
const PAYMENT_STATUSES = ['unpaid', 'paid', 'refunded'];

// ---------- Orders ----------

async function listOrders() {
  const snap = await db.collection('Orders').orderBy('createdAt', 'desc').limit(500).get();
  return docs(snap).map((o) => toOrder(o));
}

// One order with its items and the lawyers on it
async function getOrder(orderId) {
  const order = await orderById(cleanKey(orderId));
  if (!order) throw new ApiError('ORDER_NOT_FOUND');
  const assignments = docs(await db.collection(`Orders/${order.orderNumber}/Assignments`).get())
    .filter((a) => a.status !== 'cancelled')
    .map((a) => ({ lawyerId: a.lawyerId, lawyerName: a.lawyerName, role: a.role, status: a.status }));
  return { ...toOrder(order, await orderItems(order.orderNumber)), assignments };
}

async function updateOrder(data) {
  const order = await orderById(cleanKey(data.orderId));
  if (!order) throw new ApiError('ORDER_NOT_FOUND');
  const changes = { updatedAt: now() };

  if (data.orderStatus !== undefined) {
    if (!ORDER_STATUSES.includes(data.orderStatus)) throw new ApiError('INVALID_STATUS');
    changes.orderStatus = data.orderStatus;
    if (data.orderStatus === 'completed' && !order.completedAt) changes.completedAt = now();
  }
  if (data.paymentStatus !== undefined) {
    if (!PAYMENT_STATUSES.includes(data.paymentStatus)) throw new ApiError('INVALID_STATUS');
    changes.paymentStatus = data.paymentStatus;
    if (data.paymentStatus === 'paid' && !order.paidAt) {
      changes.paidAt = now();
      // Paid while still "placed" → work starts
      if ((changes.orderStatus || order.orderStatus) === 'placed') changes.orderStatus = 'in_progress';
    }
  }
  await db.doc('Orders/' + order.orderNumber).update(changes);
  return getOrder(order.orderId);
}

// ---------- Lawyer steps ----------

async function tasks(env) {
  await resumePaid(env);
  // Lawyer steps waiting to be done, and results waiting for AI Law's approval
  const snap = await db.collectionGroup('Steps').where('owner', '==', 'lawyer').where('status', 'in', ['active', 'review']).get();
  const list = [];
  for (const doc of snap.docs) {
    const s = doc.data();
    const order = (await orderByNumber(doc.ref.parent.parent.id)) || {};
    list.push({
      orderId: order.orderNumber,
      stepNo: Number(s.stepNo),
      status: s.status,
      result: s.result || '',
      note: s.note || '',
      dueAt: iso(s.dueAt),
      label: s.clientLabel,
      task: s.lawyerTask,
      needsFile: !!s.config?.needsFile,
      service: order.serviceName,
      clientName: order.customerName,
      clientEmail: order.customerEmail,
      price: Number(order.total),
      currency: order.currency,
      details: order.details || {},
      createdAt: toDate(order.createdAt)?.getTime() || 0,
      waitingSince: toDate(s.updatedAt)?.getTime() || 0,
    });
  }
  return list.sort((a, b) => a.waitingSince - b.waitingSince);
}

// ---------- Assigning a lawyer ----------

// A lead takes the order over (an open auction ends, the lead before is
// taken off; core/auction.js); a reviewer joins whoever is on it
async function assign(caller, data, env) {
  const order = await orderByNumber(cleanKey(data.orderNumber));
  if (!order) throw new ApiError('ORDER_NOT_FOUND');
  const lawyerId = cleanKey(data.lawyerId);
  const role = ROLES.includes(data.role) ? data.role : 'lead';
  if (role === 'lead') {
    await assignByHand(order.orderNumber, lawyerId, caller, env, { tasks: data.tasks, dueAt: data.dueAt, priority: data.priority });
    const lead = docs(await db.collection(`Orders/${order.orderNumber}/Assignments`).where('lawyerId', '==', lawyerId).get())
      .find((a) => a.role === 'lead' && a.status !== 'cancelled');
    return lead ? { assignmentId: lead.id, ...lead, assignedAt: iso(lead.assignedAt), dueAt: iso(lead.dueAt), history: undefined } : {};
  }
  return assignLawyer(order, await lawyerById(lawyerId), { ...data, role, by: caller.email || '', source: 'admin' }, env);
}

export default {
  id: 'task-desk',
  sides: ['admin'],
  actions: {
    admin: {
      adminListOrders: () => listOrders(),
      adminGetOrder: (caller, data) => getOrder(data.orderId),
      adminUpdateOrder: (caller, data) => updateOrder(data),
      'admin:tasks': (caller, data, env) => tasks(env),
      'admin:completeStep': async (caller, data, env) => {
        await completeStep(cleanKey(data.orderId), data.stepNo, data.result, [data.note, caller.email].filter(Boolean).join(' — '), env);
        return tasks(env);
      },
      'admin:assign': (caller, data, env) => assign(caller, data, env),
    },
  },
};
