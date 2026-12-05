// ==========================================================
// Core: assignments (Orders/{AIL-…}/Assignments/{AS-…})
// One record per lawyer per order. Besides who, role, tasks and fee:
//   status    assigned (new) → in_progress → submitted (result waiting for
//             AI Law's approval) → done; revision (sent back, open again);
//             cancelled
//   dueAt     the lawyer's deadline (or none)
//   priority  normal | high | urgent
//   payout    { status: unpaid | paid, paidAt, reference }: the lawyer's fee
//   history   [{ at, event, note, by }]: the assignment's whole story, kept
//             inside it. Events: assigned, opened, uploaded, submitted,
//             delivered, approved, revision, deadline, paid, cancelled
//   promisedHours  the delivery time the lawyer bid in the order's auction
//             (orders/assignment/auction.js); on an unpaid order the deadline (dueAt)
//             is set from it once the order is paid (startPromisedClock)
// assignLawyer is the one way an assignment is made: the admin's Assign
// button (orders/assignment/task-desk) and the auction both use it.
//
// Assignment model: a property of the service (Services/{slug}), not of
// one order:
//   assignmentModel  order-based    each order on its own: auction →
//                                   automatic → admin (orders/assignment/auction.js)
//                    service-based  the whole ongoing service belongs to
//                                   its lawyers; an order only enrols the
//                                   client, and never opens an auction
//   lawyers          service-based: the lawyers the service is given to
//                    (Staff ids). The service's plugin shares the clients
//                    among them (e.g. 1% declarations: data.js pickLawyer)
// A service without the field is order-based.
// ==========================================================

import { ApiError, FieldValue, cleanText, iso, now, uuid, colAt, docAt } from '../../shared/app.js';
import { join, makeFolder } from '../../shared/files.js';
import { pluginRecords } from '../../doors/loader.js';
import { docs, lawyerById, serviceBySlug } from '../../shared/records.js';
import { notify } from '../../notifications/communications.js';

// ---------- Assignment model ----------

export const ASSIGNMENT_MODELS = Object.freeze({
  'order-based': 'Order-Based',
  'service-based': 'Service-Based',
});

export const modelOf = (service) => (service?.assignmentModel === 'service-based' ? 'service-based' : 'order-based');
export const serviceBased = (service) => modelOf(service) === 'service-based';

// A service-based service's lawyers who can work now, in the service's own order
export async function serviceLawyers(service) {
  if (!serviceBased(service)) return [];
  const ids = Array.isArray(service.lawyers) ? service.lawyers : [];
  const found = await Promise.all(ids.map((id) => lawyerById(id)));
  return found.filter((l) => l && ['approved', 'active'].includes(l.status));
}

export const lawyerName = (lawyer) => `${lawyer.firstName || ''} ${lawyer.lastName || ''}`.trim();

export const PRIORITIES = ['normal', 'high', 'urgent'];
export const OPEN_STATUSES = ['assigned', 'in_progress', 'revision', 'submitted'];
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

export function addHistory(ref, event, note = '', by = '') {
  return ref.update({
    history: FieldValue.arrayUnion({ at: now(), event, note: String(note || '').slice(0, 2000), by: String(by || '') }),
  });
}

// Oldest first
export function historyOf(assignment) {
  return (Array.isArray(assignment.history) ? assignment.history : [])
    .map((h) => ({ at: iso(h.at), event: h.event, note: h.note || '', by: h.by || '' }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

// "2026-12-05" → the end of that Tbilisi day; '' or null → no deadline
export function dueDate(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (!DAY_TEXT.test(String(value))) throw new ApiError('INVALID_DEADLINE');
  return new Date(value + 'T23:59:59+04:00');
}

export const priorityOf = (value) => (PRIORITIES.includes(value) ? value : 'normal');

export const payoutOf = (a) => ({
  status: a.payout?.status === 'paid' ? 'paid' : 'unpaid',
  paidAt: iso(a.payout?.paidAt),
  reference: a.payout?.reference || '',
});

export const ROLES = ['lead', 'reviewer'];

// ---------- Making an assignment ----------

// The lawyer steps of the order's service, e.g. "1. File the declaration …"
async function lawyerTasks(order) {
  const service = order.serviceId ? await serviceBySlug(order.serviceId) : null;
  const plugin = service?.plugin ? (await pluginRecords())[service.plugin] : null;
  return (plugin?.steps || [])
    .filter((s) => s.owner === 'lawyer')
    .sort((a, b) => a.stepNo - b.stepNo)
    .map((s) => s.lawyerTask || s.clientLabel)
    .filter(Boolean);
}

// Gives the order to the lawyer: an Assignments record, their own folder
// under the order's "Internal" folder (never shown to the client) and a
// notification.
//   options: { role, tasks, dueAt ('yyyy-MM-dd' or a Date), priority, fee,
//              promisedHours, bidId, source ('admin' | 'auction' | 'auto'),
//              by (who did it), intro (the email's first line) }
// order and lawyer are the records (orderByNumber, lawyerById).
export async function assignLawyer(order, lawyer, options, env) {
  if (!['placed', 'in_progress'].includes(order.orderStatus)) throw new ApiError('ORDER_CLOSED');
  if (!order.folder || order.folder.startsWith('drive:')) throw new ApiError('ORDER_HAS_NO_FOLDER');
  if (!lawyer || !['approved', 'active'].includes(lawyer.status)) throw new ApiError('LAWYER_NOT_AVAILABLE');
  const role = ROLES.includes(options.role) ? options.role : 'lead';

  const existing = docs(await colAt(`Orders/${order.orderNumber}/Assignments`).where('lawyerId', '==', lawyer.id).get());
  if (existing.some((a) => a.status !== 'cancelled')) throw new ApiError('ALREADY_ASSIGNED');

  const name = `${lawyer.firstName} ${lawyer.lastName}`.trim();
  const internal = order.internalFolder && !order.internalFolder.startsWith('drive:')
    ? order.internalFolder
    : await makeFolder(join(order.folder, 'Internal'));
  const own = await makeFolder(join(internal, `${lawyer.id} - ${name} (${role})`));
  const service = order.serviceId ? await serviceBySlug(order.serviceId) : null;
  const list = options.tasks ? [cleanText(options.tasks, 2000)] : await lawyerTasks(order);
  const fee = options.fee !== undefined && options.fee !== null
    ? Number(options.fee)
    : role === 'lead' && service?.lawyerFee ? Number(service.lawyerFee) : 0;

  const assignmentId = 'AS-' + uuid().replace(/-/g, '').slice(0, 8).toUpperCase();
  const record = {
    lawyerId: lawyer.id,
    lawyerName: name,
    role,
    status: 'assigned',
    tasks: list,
    fee,
    minutes: 0,
    assignedAt: now(),
    startedAt: null,
    completedAt: null,
    notifiedAt: null,
    internalFolder: own,
    notes: '',
    dueAt: options.dueAt instanceof Date ? options.dueAt : dueDate(options.dueAt),
    priority: priorityOf(options.priority),
    promisedHours: Number(options.promisedHours) || null,
    bidId: options.bidId || '',
    source: options.source || 'admin',
    payout: { status: 'unpaid', paidAt: null, reference: '' },
    history: [{ at: now(), event: 'assigned', note: options.historyNote || '', by: options.by || '' }],
  };
  await docAt(`Orders/${order.orderNumber}/Assignments/${assignmentId}`).set(record);
  await docAt('Orders/' + order.orderNumber).update({ internalFolder: internal, updatedAt: now() });

  const link = `${env.origin}/assignments/${assignmentId}`;
  const due = record.dueAt ? record.dueAt.toISOString().slice(0, 10) : '';
  const sent = await notify(
    {
      audience: 'lawyer',
      to: lawyer.id,
      type: 'assignment.new',
      title: `New assignment: ${order.serviceName}`,
      body: [
        options.intro || '',
        `Order ${order.orderNumber}${role === 'lead' ? '' : ' · as ' + role}${due ? ' · due ' + due : ''}`,
      ].filter(Boolean).join(' '),
      link,
      emailSubject: `New assignment — ${order.orderNumber}`,
      emailText: [
        `Dear ${lawyer.firstName},`,
        '',
        options.intro || `You have a new assignment${role === 'lead' ? '' : ' as ' + role}:`,
        '',
        `• ${order.serviceName} — order ${order.orderNumber}`,
        list.length ? '• Your tasks: ' + list.join('; ') : '',
        record.promisedHours ? `• Your promised delivery time: ${record.promisedHours} h` : '',
        due ? '• Deadline: ' + due : '',
        record.promisedHours && !record.dueAt ? '• The deadline starts once the client pays; you will see it in your Workspace.' : '',
        '',
        `Open it in your Workspace: ${link}`,
        '',
        'AI Law LLC · www.ailaw.llc',
      ]
        .filter((line, i, all) => line !== '' || all[i - 1] !== '')
        .join('\n'),
    },
    env,
  );
  if (sent) await docAt(`Orders/${order.orderNumber}/Assignments/${assignmentId}`).update({ notifiedAt: now() });
  return { assignmentId, ...record, assignedAt: iso(record.assignedAt), dueAt: iso(record.dueAt), history: undefined };
}

// Takes a lawyer off an order: the assignment is cancelled and they hear of it
export async function cancelAssignment(order, assignmentId, env, by = '', why = '') {
  const ref = docAt(`Orders/${order.orderNumber}/Assignments/${assignmentId}`);
  const a = (await ref.get()).data();
  if (!a || a.status === 'cancelled') throw new ApiError('ASSIGNMENT_NOT_FOUND');
  await ref.update({ status: 'cancelled', cancelledAt: now() });
  await addHistory(ref, 'cancelled', why, by);
  const text = `You are no longer assigned to order ${order.orderNumber} (${order.serviceName}). There is nothing more to do on it.`;
  await notify(
    {
      audience: 'lawyer',
      to: a.lawyerId,
      type: 'assignment.closed',
      title: `Assignment closed: ${order.serviceName}`,
      body: `You are no longer assigned to order ${order.orderNumber}. There is nothing more to do on it.`,
      emailSubject: `Assignment closed — ${order.orderNumber}`,
      emailText: [`Dear ${a.lawyerName?.split(' ')[0] || 'colleague'},`, '', text, '', 'AI Law LLC · www.ailaw.llc'].join('\n'),
    },
    env,
  );
  return a;
}

// The order is paid: a lawyer who won it with a promised time while it was
// unpaid gets the deadline now (payment + their hours)
export async function startPromisedClock(orderNumber, paidAt = now()) {
  const snap = await colAt(`Orders/${orderNumber}/Assignments`).get();
  for (const d of snap.docs) {
    const a = d.data();
    if (a.status === 'cancelled' || a.dueAt || !(Number(a.promisedHours) > 0)) continue;
    const due = new Date(+paidAt + Number(a.promisedHours) * 3600 * 1000);
    await d.ref.update({ dueAt: due, remindedAt: null });
    await addHistory(d.ref, 'deadline', due.toISOString().slice(0, 16).replace('T', ' ') + ' UTC (promised time from payment)');
  }
}
