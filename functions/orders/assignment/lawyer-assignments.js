// ==========================================================
// Plugin: assignments (lawyer)
//   staff:me           the signed-in lawyer (name, photo, unread
//                      notifications); the first visit turns
//                      "approved" into "active"
//   staff:assignments  their assignments, newest first; cancelled ones are
//                      left out, and a lawyer never sees anyone else's
//   staff:services     the service-based services they are a lawyer of
//                      (orders/assignment/assignment.js), each a card on Assignments
//   staff:declarations, staff:declarations:month,
//   staff:declarations:deliver
//                      1% declarations: their own clients' sheet, a
//                      month's figures, the filed declaration
//                      (small-business-declarations/workspace.js)
//   staff:case         one assignment in full: order details, steps,
//                      documents, and its chat thread; opening it the first
//                      time marks the assignment "in progress"
//   staff:document     downloads one file of the case
//   staff:upload       a working file → the lawyer's own folder under the
//                      order's "Internal" folder (never shown to the client)
//   staff:step         a step of the order: block (with the reason),
//                      unblock, update (an explanation, optionally shown to
//                      the client); the lead lawyer also marks their own
//                      step done (complete) when it needs no file.
//                      Reviewers may only add updates.
//   staff:deliver      the lead lawyer's result → the client's order folder
//                      (their Documents page) and to the client by email;
//                      the assignment is done. The result is an uploaded
//                      file, or (path) a file already in the case — how the
//                      case chat delivers
// Case chat tools: case_overview (answers), deliver_case_file (proposes;
// runs staff:deliver on Confirm).
// The case chat is scoped to the assignment (chatScope): one thread per
// assignment, with the case in the AI's instructions and only the
// service's own know-how.
// Assignments live inside each order: Orders/{AIL-…}/Assignments.
// ==========================================================

import { ApiError, cleanKey, cleanName, cleanText, db, iso, now, docAt } from '../../shared/app.js';
import { scopedConversation } from '../../chat/chat.js';
import { join, listFolder, readFile, saveFile } from '../../shared/files.js';
import { lawyerById, orderByNumber, orderItems, orderSteps, serviceBySlug, services } from '../../shared/records.js';
import { completeStep, mail } from '../steps.js';
import { proposeAction } from '../../chat/chat-actions.js';
import { addHistory, historyOf, payoutOf, priorityOf, serviceBased } from './assignment.js';
import {
  lawyerClientCount,
  lawyerDeliver,
  lawyerSetMonth,
  lawyerSheet,
} from '../../services/declarations/workspace.js';
import { PLUGIN as DECLARATIONS } from '../../services/declarations/data.js';
import { listFor } from '../../notifications/communications.js';
import { changeStep, progressSummary, progressView, tellClient } from '../progress.js';

const INTERNAL = 'Internal';
const MAX_BYTES = 15 * 1024 * 1024;
const FILE_TYPES = {
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'text/plain': '.txt',
};

async function me(caller) {
  const s = await lawyerById(caller.lawyerId);
  if (!s || s.userId !== caller.uid || ['suspended', 'left'].includes(s.status)) throw new ApiError('FORBIDDEN');
  if (s.status === 'approved') {
    await docAt('Staff/' + s.id).update({ status: 'active', updatedAt: now() });
    s.status = 'active';
  }
  return {
    lawyerId: s.id,
    firstName: s.firstName,
    lastName: s.lastName,
    email: s.email,
    photoUrl: s.photoUrl || '',
    status: s.status,
    unread: (await listFor('lawyer', s.id, 0)).unread,
  };
}

function toAssignment(id, a, order) {
  return {
    assignmentId: id,
    orderNumber: order.orderNumber || '',
    service: order.serviceName || '',
    client: order.customerName || '',
    role: a.role || 'lead',
    status: a.status || 'assigned',
    tasks: Array.isArray(a.tasks) ? a.tasks.join('\n') : String(a.tasks || ''),
    fee: a.fee === '' || a.fee == null ? null : Number(a.fee),
    currency: order.currency || 'GEL',
    assignedAt: iso(a.assignedAt),
    completedAt: iso(a.completedAt),
    dueAt: iso(a.dueAt),
    priority: priorityOf(a.priority),
    payout: payoutOf(a),
    rating: Number(a.rating) || null,
    // Why it was sent back, while it is open again
    // The order's progress bar (orders/progress.js)
    progress: progressSummary(order),
    revisionNote: a.status === 'revision' ? historyOf(a).filter((h) => h.event === 'revision').at(-1)?.note || '' : '',
    orderStatus: order.orderStatus || '',
    paymentStatus: order.paymentStatus || '',
  };
}

async function assignments(caller) {
  await me(caller);
  const snap = await db.collectionGroup('Assignments').where('lawyerId', '==', caller.lawyerId).get();
  const result = [];
  for (const doc of snap.docs) {
    const a = doc.data();
    if (a.status === 'cancelled') continue;
    const order = (await orderByNumber(doc.ref.parent.parent.id)) || { orderNumber: doc.ref.parent.parent.id };
    result.push(toAssignment(doc.id, a, order));
  }
  return result.sort((x, y) => y.assignedAt.localeCompare(x.assignedAt));
}

// ---------- Service-based services ----------

// The services given to this lawyer as a whole; clients: how many active
// clients of theirs the service has, where the service's tool counts them
async function myServices(caller) {
  await me(caller);
  const result = [];
  for (const s of await services()) {
    if (!serviceBased(s) || !(s.lawyers || []).includes(caller.lawyerId)) continue;
    result.push({
      slug: s.serviceId,
      name: s.name || s.serviceId,
      tool: s.plugin || '',
      clients: s.plugin === DECLARATIONS ? await lawyerClientCount(caller.lawyerId) : null,
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

// One of the caller's own assignments, with its order; anything else is refused
async function ownAssignment(caller, assignmentId) {
  const id = cleanKey(assignmentId, 'NOT_FOUND');
  const snap = await db.collectionGroup('Assignments').where('lawyerId', '==', caller.lawyerId).get();
  const doc = snap.docs.find((d) => d.id === id);
  if (!doc || doc.data().status === 'cancelled') throw new ApiError('NOT_FOUND');
  const order = await orderByNumber(doc.ref.parent.parent.id);
  if (!order) throw new ApiError('NOT_FOUND');
  return { ref: doc.ref, assignment: { id, ...doc.data() }, order };
}

// ---------- Documents ----------

// The case's files: the client's (the order folder) and every lawyer's
// working folder under Internal. Paths are relative to the order folder.
async function caseDocuments(order) {
  if (!order.folder || order.folder.startsWith('drive:')) return [];
  const groups = [];
  const top = await listFolder(order.folder);
  groups.push({ title: 'Client', files: top.files.map((f) => toFile(f, f.name)) });

  const internal = (await listFolder(join(order.folder, INTERNAL))).folders;
  for (const folder of internal) {
    const content = await listFolder(folder.path);
    groups.push({
      title: folder.name,
      files: content.files.map((f) => toFile(f, join(INTERNAL, folder.name, f.name))),
    });
  }
  return groups;
}

const toFile = (f, path) => ({ path, name: f.name, type: f.contentType, size: f.size, updatedAt: iso(f.updatedAt) });

function insideCase(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  if (!parts.length || parts.some((p) => p === '..' || p === '.')) throw new ApiError('DOCUMENT_NOT_FOUND');
  return parts;
}

async function document(caller, data) {
  const { order } = await ownAssignment(caller, data.assignmentId);
  const file = await readFile(join(order.folder, ...insideCase(data.path)));
  if (!file) throw new ApiError('DOCUMENT_NOT_FOUND');
  if (file.size > 25 * 1024 * 1024) throw new ApiError('DOCUMENT_TOO_LARGE');
  return { name: data.path.split('/').pop(), mimeType: file.contentType, data: file.content.toString('base64') };
}

// An uploaded file, checked: { name, type, data (base64) }
function checkUpload(file) {
  const type = String(file?.type || '').toLowerCase();
  if (!FILE_TYPES[type]) throw new ApiError('INVALID_FILE_TYPE');
  const content = Buffer.from(String(file.data || ''), 'base64');
  if (!content.length) throw new ApiError('INVALID_FILE');
  if (content.length > MAX_BYTES) throw new ApiError('FILE_TOO_LARGE');
  const name = cleanName(String(file.name || '').replace(/\.[^.]+$/, '')).slice(0, 120) || 'Document';
  return { type, content, name: name + FILE_TYPES[type] };
}

// The lawyer's own working folder for this assignment
function ownFolder(order, assignment) {
  return assignment.internalFolder && !assignment.internalFolder.startsWith('drive:')
    ? assignment.internalFolder
    : join(order.folder, INTERNAL, `${assignment.lawyerId} - ${assignment.lawyerName} (${assignment.role})`);
}

async function upload(caller, data) {
  const { order, assignment, ref } = await ownAssignment(caller, data.assignmentId);
  if (!order.folder || order.folder.startsWith('drive:')) throw new ApiError('ORDER_HAS_NO_FOLDER');
  const file = checkUpload(data.file);
  await saveFile(join(ownFolder(order, assignment), file.name), file.content, file.type);
  await started(ref, assignment);
  await addHistory(ref, 'uploaded', file.name, caller.email);
  return caseDocuments(order);
}

// A file already in the case (e.g. the lawyer's own working folder), as an upload
async function caseFile(order, relative) {
  const parts = insideCase(relative);
  const stored = await readFile(join(order.folder, ...parts));
  if (!stored) throw new ApiError('DOCUMENT_NOT_FOUND');
  if (stored.size > MAX_BYTES) throw new ApiError('FILE_TOO_LARGE');
  return { name: cleanName(parts.at(-1)), type: stored.contentType, content: stored.content };
}

// ---------- Delivery ----------

async function deliver(caller, data, env) {
  const { order, assignment, ref } = await ownAssignment(caller, data.assignmentId);
  if (assignment.role !== 'lead') throw new ApiError('ONLY_LEAD_DELIVERS');
  if (assignment.status === 'done') throw new ApiError('ALREADY_DELIVERED');
  if (assignment.status === 'submitted') throw new ApiError('WAITING_FOR_APPROVAL');
  if (!order.folder || order.folder.startsWith('drive:')) throw new ApiError('ORDER_HAS_NO_FOLDER');
  const file = data.path ? await caseFile(order, data.path) : checkUpload(data.file);
  const note = cleanText(data.note, 2000);
  const path = await saveFile(join(order.folder, file.name), file.content, file.type);

  // A service with steps: the lawyer's step is done with this file, and the
  // service's own delivery step sends it on
  const steps = await orderSteps(order.orderNumber);
  // A result already waiting for AI Law's approval: nothing goes to the client meanwhile
  if (steps.some((s) => s.owner === 'lawyer' && s.status === 'review')) throw new ApiError('WAITING_FOR_APPROVAL');
  const waiting = steps.find((s) => s.owner === 'lawyer' && s.status === 'active');
  // A step that needs approval: submitted, and done once AI Law approves it
  const review = waiting?.config?.needsApproval === true;
  if (waiting) {
    await completeStep(order.orderNumber, waiting.stepNo, 'file:' + path, note, env);
    if (!review) await tellClient(order.orderNumber, { type: 'order.step', step: waiting.clientLabel }, env);
  } else {
    await mail(env, {
      to: order.customerEmail,
      subject: `AI Law — ${order.serviceName} (${order.orderNumber})`,
      text: [
        order.customerName ? `Dear ${order.customerName},` : 'Hello,',
        '',
        `The work on your order ${order.orderNumber} (${order.serviceName}) is ready. The document is attached, and it is also in your account under Documents.`,
        note ? '\n' + note : '',
        '',
        'Questions? Just reply to this email.',
        '',
        'AI Law LLC · www.ailaw.llc',
      ].join('\n'),
      attachments: [{ filename: file.name, content: file.content, contentType: file.type }],
    });
    // Without steps, the lead's delivery completes the order
    if (!steps.length) {
      await docAt('Orders/' + order.orderNumber).update({ orderStatus: 'completed', completedAt: now(), updatedAt: now() });
    }
  }
  await ref.update({
    status: review ? 'submitted' : 'done',
    completedAt: review ? null : now(),
    startedAt: assignment.startedAt || now(),
    notes: note || assignment.notes || '',
  });
  await addHistory(ref, review ? 'submitted' : 'delivered', [file.name, note].filter(Boolean).join(' — '), caller.email);
  return caseOf(caller, { assignmentId: data.assignmentId });
}

// ---------- Progress: the order's steps ----------

const STEP_OPS = ['block', 'unblock', 'update', 'complete'];

async function stepChange(caller, data, env) {
  const { order, assignment, ref } = await ownAssignment(caller, data.assignmentId);
  const op = String(data.op || '');
  if (!STEP_OPS.includes(op)) throw new ApiError('INVALID_REQUEST');
  if (['completed', 'cancelled'].includes(order.orderStatus)) throw new ApiError('ORDER_CLOSED');
  if (assignment.status === 'done' && op !== 'update') throw new ApiError('ALREADY_DELIVERED');
  // A reviewer explains; the lead lawyer runs the work
  if (assignment.role !== 'lead' && op !== 'update') throw new ApiError('ONLY_LEAD_DELIVERS');
  const step = (await orderSteps(order.orderNumber)).find((s) => s.stepNo === Number(data.stepNo));
  if (!step) throw new ApiError('STEP_NOT_FOUND');
  // Lawyers change their own steps; AI Law's steps they may only explain
  if (step.owner !== 'lawyer' && op !== 'update') throw new ApiError('NOT_YOUR_STEP');

  if (op === 'complete') {
    if (step.status !== 'active') throw new ApiError('STEP_NOT_STARTED');
    if (step.config?.needsFile) throw new ApiError('FILE_LINK_REQUIRED');
    const note = cleanText(data.text ?? '', 2000);
    await completeStep(order.orderNumber, step.stepNo, 'Done by ' + (assignment.lawyerName || caller.email), note, env);
    await addHistory(ref, step.config?.needsApproval ? 'submitted' : 'step done', step.clientLabel, caller.email);
    if (!step.config?.needsApproval) await tellClient(order.orderNumber, { type: 'order.step', step: step.clientLabel }, env);
  } else {
    const heard = await changeStep(order.orderNumber, step.stepNo, op, data, { role: 'lawyer', by: caller.email });
    await addHistory(ref, op === 'update' ? 'step update' : op === 'block' ? 'step blocked' : 'step unblocked', [step.clientLabel, data.text].filter(Boolean).join(' — '), caller.email);
    await tellClient(order.orderNumber, heard, env);
  }
  return caseOf(caller, { assignmentId: data.assignmentId });
}

// ---------- The case ----------

async function started(ref, assignment) {
  if (assignment.status === 'assigned') {
    await ref.update({ status: 'in_progress', startedAt: now() });
    await addHistory(ref, 'opened');
    assignment.status = 'in_progress';
  }
}

async function caseOf(caller, data) {
  const { order, assignment, ref } = await ownAssignment(caller, data.assignmentId);
  await started(ref, assignment);
  const steps = await orderSteps(order.orderNumber);
  const fresh = { id: assignment.id, ...(await ref.get()).data() };
  return {
    assignment: toAssignment(fresh.id, fresh, order),
    history: historyOf(fresh),
    details: order.details || {},
    notes: order.customerNotes || '',
    items: (await orderItems(order.orderNumber)).map((i) => ({ name: i.name, quantity: Number(i.quantity) })),
    steps: steps.map((s) => ({ label: s.clientLabel, owner: s.owner, status: s.status, task: s.lawyerTask || '' })),
    progress: await progressView(order, steps, 'lawyer'),
    documents: await caseDocuments(order),
    chat: await scopedConversation(caller, 'lawyer', 'assignment:' + assignment.id),
  };
}

// The case chat's scope: this assignment's facts, and only its service's know-how
async function chatScope(caller, data) {
  if (!data.assignmentId) return null;
  const { order, assignment } = await ownAssignment(caller, data.assignmentId);
  const service = order.serviceId ? await serviceBySlug(order.serviceId) : null;
  const documents = (await caseDocuments(order)).flatMap((g) => g.files.map((f) => `${g.title}: ${f.name}`));
  const tasks = Array.isArray(assignment.tasks) ? assignment.tasks : [];
  const prompt = [
    '## This assignment',
    'You are helping with this one assignment only. Do not discuss other clients or cases.',
    `Service: ${order.serviceName} · Order ${order.orderNumber}`,
    `Your role: ${assignment.role}`,
    `Client: ${order.customerName || '—'}`,
    Object.keys(order.details || {}).length ? `Order details: ${JSON.stringify(order.details)}` : '',
    order.customerNotes ? `Client's note: ${order.customerNotes}` : '',
    tasks.length ? 'Tasks:\n' + tasks.map((t, i) => `${i + 1}. ${t}`).join('\n') : '',
    documents.length ? 'Documents in the case (names only; you cannot open them):\n' + documents.join('\n') : '',
  ]
    .filter(Boolean)
    .join('\n');
  return { key: 'assignment:' + assignment.id, prompt, pluginIds: service?.plugin ? [service.plugin] : [] };
}

// ---------- Case chat tools ----------

// The assignment a case-chat thread belongs to ("assignment:<id>")
function scopedId(ctx) {
  const key = String(ctx.scope?.key || '');
  if (!key.startsWith('assignment:')) throw new ApiError('NOT_IN_A_CASE');
  return key.slice('assignment:'.length);
}

const caseTool = (description, parameters, run) => ({
  sides: ['lawyer'],
  description,
  parameters,
  run: async (ctx, args) => {
    try {
      return await run(ctx, args || {});
    } catch (err) {
      if (err instanceof ApiError) return { error: err.code };
      throw err;
    }
  },
});

const tools = {
  case_overview: caseTool(
    'This case now: the steps and their status, the client details, and every document with its path ' +
      '(paths are what deliver_case_file needs).',
    { type: 'object', properties: {} },
    async (ctx) => {
      // Read only: unlike opening the case, this changes nothing
      const { order, assignment } = await ownAssignment(ctx.caller, scopedId(ctx));
      const steps = await orderSteps(order.orderNumber);
      return {
        assignment: toAssignment(assignment.id, assignment, order),
        details: order.details || {},
        notes: order.customerNotes || '',
        steps: steps.map((st) => ({ label: st.clientLabel, owner: st.owner, status: st.status, task: st.lawyerTask || '' })),
        documents: (await caseDocuments(order)).flatMap((g) => g.files.map((f) => ({ group: g.title, name: f.name, path: f.path }))),
      };
    },
  ),
  deliver_case_file: caseTool(
    "Proposes delivering a file already in the case (path from case_overview, usually the lawyer's own folder) to " +
      'the client as the result, with an optional note: it goes to their Documents page and by email, and the ' +
      'assignment is done. Only the lead lawyer delivers. Shows a Confirm card; nothing happens until they confirm.',
    { type: 'object', properties: { path: { type: 'string' }, note: { type: 'string' } }, required: ['path'] },
    async (ctx, a) => {
      const id = scopedId(ctx);
      const { order, assignment } = await ownAssignment(ctx.caller, id);
      if (assignment.role !== 'lead') return { error: 'ONLY_LEAD_DELIVERS' };
      if (assignment.status === 'done') return { error: 'ALREADY_DELIVERED' };
      await caseFile(order, a.path);
      return proposeAction(ctx, {
        action: 'staff:deliver',
        data: { assignmentId: id, path: a.path, note: a.note || '' },
        title: `Deliver "${a.path.split('/').pop()}" to the client`,
        lines: [
          `${order.serviceName} · ${order.orderNumber}`,
          "It goes to the client's Documents page and by email; your assignment is done.",
          ...(a.note ? [`Note: ${a.note}`] : []),
        ],
      });
    },
  ),
};

export default {
  id: 'assignments',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    'staff:me': { says: 'The signed-in lawyer: name, photo, unread notifications' },
    'staff:assignments': { says: 'Their assignments (orders given to them), newest first, with status and deadline' },
    'staff:services': { says: 'The services they are a lawyer of, e.g. 1% declarations' },
    'staff:case': {
      says: 'One assignment in full: the order details, its steps, documents and history',
      fields: { assignmentId: 'the assignment id (from their assignments)' },
      need: ['assignmentId'],
    },
    'staff:step': {
      says: 'Changes a step of an assignment: complete it, block it (with the reason), unblock it, or add an update',
      fields: {
        assignmentId: 'the assignment id',
        stepNo: 'number the step number',
        op: 'complete | block | unblock | update',
        text: 'the reason, the update, or a note',
      },
      need: ['assignmentId', 'stepNo', 'op'],
      changes: true,
    },
    'staff:upload': {
      says: "Puts a working file into the order's Internal folder (never shown to the client)",
      fields: { assignmentId: 'the assignment id', file: 'file the file to upload' },
      need: ['assignmentId', 'file'],
      changes: true,
    },
    'staff:declarations': {
      says: "1% declarations: the lawyer's own clients for a year, each with key, name, registration ID and every month's income, tax and whether it was delivered",
      fields: { year: 'the year, e.g. 2026 (default: the current reporting year)' },
    },
    'staff:declarations:month': {
      says: "1% declarations: saves one client's figures for a month (income and/or tax)",
      fields: {
        key: "the client's key (from staff_declarations)",
        month: 'the month as yyyy-MM, e.g. 2026-11',
        income: 'number the income in GEL',
        tax: 'number the tax in GEL, from rs.ge',
      },
      need: ['key', 'month'],
      changes: true,
    },
    'staff:declarations:deliver': {
      says:
        "1% declarations: files a client's declaration for a month and sends it to them. The PDF is renamed to the standard " +
        'name by itself. Before proposing it, read the attached PDF (read_file) and check that its tax and month match; ' +
        "say so if they don't. Without a file, the month's declaration is sent again",
      fields: {
        key: "the client's key (from staff_declarations)",
        month: 'the month as yyyy-MM',
        file: 'file the declaration PDF',
      },
      need: ['key', 'month'],
      changes: true,
    },
  },
  sides: ['lawyer'],
  actions: {
    lawyer: {
      'staff:me': (caller) => me(caller),
      'staff:assignments': (caller) => assignments(caller),
      'staff:case': (caller, data) => caseOf(caller, data),
      'staff:document': (caller, data) => document(caller, data),
      'staff:upload': (caller, data) => upload(caller, data),
      'staff:deliver': (caller, data, env) => deliver(caller, data, env),
      'staff:step': (caller, data, env) => stepChange(caller, data, env),
      'staff:services': (caller) => myServices(caller),
      'staff:declarations': async (caller, data) => {
        await me(caller);
        return lawyerSheet(caller.lawyerId, data);
      },
      'staff:declarations:month': async (caller, data) => {
        await me(caller);
        return lawyerSetMonth(caller.lawyerId, data);
      },
      'staff:declarations:deliver': async (caller, data, env) => {
        await me(caller);
        return lawyerDeliver(caller.lawyerId, data, env);
      },
    },
  },
  chatScope,
  tools,
};
