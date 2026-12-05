// ==========================================================
// Plugin: ordering (client + admin)
// Client:
//   placeOrder   checkout from the cart the browser keeps: { items: [{ slug, quantity }],
//                customerName, fields (what the services ask for), paymentMethod }
//                Only "invoice" is accepted for now: AI Law confirms payments by hand.
//                A visitor without a login orders as a guest: { guest: { name,
//                email, code } }, the code from checkout:guestCode. Only
//                services anyone may order; each order makes a new guest
//                client record (an email proves nothing about who is ordering)
//   checkout:guestCode  emails a guest a 6-digit code that confirms their
//                address: valid 15 minutes, 5 tries; at most 5 codes an hour
//                per address and per browser, 3 guest orders a day per address
//   start_order  the chat's tool: one service, with the details the client
//                confirmed; the order then runs the service's workflow, or its
//                plugin's steps when the service has none (services/workflow.js)
// Admin:
//   admin:createOrder      an order taken by phone or Telegram, for an
//                          existing client or a new guest (always a new
//                          client record: an email proves nothing about who
//                          is ordering, so it is never matched to a record)
//   admin:remakeAgreement  a fresh PDF from the order as it is now
//   admin:resendEmail      the confirmation email again
// After every order (setupOrder, retried by the daily job when it fails):
//   1. its Storage folder, inside the client's own folder:
//      Clients/ID-…_Name/2026/<date> - <service> (guests too); the
//      service's plugin may add its own folders inside (onOrderFolder)
//   2. the Legal Services Agreement PDF (+ invoice page when paying by invoice
//      and something is due); ongoing services get the Ongoing agreement
//   3. the confirmation email with the PDF attached
//   4. the service's workflow, for an order of one service (startWorkflow)
//   5. its auction, when the rules start one on placing (orders/assignment/auction.js)
// sendReceipt is used by the on-paid job.
// ==========================================================

import { createHash, randomInt } from 'node:crypto';
import {
  ApiError,
  COMPANY,
  cleanKey,
  cleanText,
  formatDate,
  log,
  newCode,
  now,
  parseJson,
  titleCase,
  validEmail,
  colAt,
  docAt,
} from '../shared/app.js';
import { openService } from '../chat/chat.js';
import { proposeAction } from '../chat/chat-actions.js';
import { buildPdf, clientFolder, join, makeFolder, readFile, saveFile, orderFolder } from '../shared/files.js';
import { pluginRecords } from '../doors/loader.js';
import { createOrder, orderCard, orderFolderReady, paymentInfo, toOrder } from '../orders/orders.js';
import {
  chatById,
  chatSettings,
  clientById,
  orderById,
  orderByNumber,
  orderItems,
  orderSteps,
  platform,
  serviceBySlug,
} from '../shared/records.js';
import { mail, startSteps } from '../orders/steps.js';
import { workflowOf } from '../services/workflow.js';
import { agreementBlocks, agreementData, invoiceBlocks } from './agreement.js';
import { auctionOn } from '../orders/assignment/auction.js';

// ---------- After an order ----------

export async function setupOrder(orderNumber, env) {
  const order = await orderByNumber(orderNumber);
  if (!order) return;
  const ref = docAt('Orders/' + orderNumber);

  if (!validEmail(order.customerEmail)) {
    await log('setup ' + orderNumber, 'CustomerEmail is missing or invalid');
    return;
  }

  // 1. Folders: the order's own (Orders/<number>), and the client's, which
  // is made here when they don't have one yet (e.g. a guest's first order)
  if (!order.folder || order.folder.startsWith('drive:')) {
    const client = await clientById(order.clientId);
    if (!client) {
      await log('setup ' + orderNumber, 'Client ' + order.clientId + ' not found');
      return;
    }
    if (!client.folder || client.folder.startsWith('drive:')) {
      const folder = await makeFolder(clientFolder(client.id, client.displayName || order.customerName));
      await docAt('Clients/' + client.id).update({ folder, updatedAt: now() });
    }
    order.folder = await makeFolder(orderFolder(orderNumber));
    await ref.update({ folder: order.folder, updatedAt: now() });
  }
  await orderFolderReady(order, await orderItems(orderNumber));

  // 2. Agreement
  if (!order.agreement || order.agreement.startsWith('drive:')) {
    const d = await documentData(order);
    const withInvoice = d.paymentMethod === 'invoice' && !d.ongoing && Number(d.total) > 0;
    const kind = d.ongoing ? 'Ongoing Legal Services Agreement' : 'Legal Services Agreement';
    const title = kind + (withInvoice ? ' and Invoice - ' : ' - ') + d.number;
    const pdf = await buildPdf([...agreementBlocks(d), ...(withInvoice ? invoiceBlocks(d) : [])]);
    order.agreement = await saveFile(join(order.folder, title + '.pdf'), pdf, 'application/pdf');
    await ref.update({ agreement: order.agreement, updatedAt: now() });
  }

  // 3. Confirmation email
  if (!order.emailedAt) {
    const sent = await sendConfirmation(order, env);
    if (sent) await ref.update({ emailedAt: now(), updatedAt: now() });
  }
}

async function documentData(order) {
  const bank = await chatSettings();
  return agreementData(order, await orderItems(order.orderNumber), {
    recipient: bank.BankRecipient || COMPANY.name,
    iban: bank.BankIban || '',
  });
}

async function sendConfirmation(order, env) {
  const d = await documentData(order);
  const invoice = d.paymentMethod === 'invoice' && !d.ongoing && Number(d.total) > 0;
  const services = d.lines
    .map((l) => `• ${l.name}${l.quantity > 1 ? ' × ' + l.quantity : ''} — ` + (d.ongoing ? `${d.rate} ${d.currency} ${d.unitLabel}` : `${l.total} ${d.currency}`))
    .join('\n');
  const payment = d.ongoing
    ? `Nothing is due now. Each service is invoiced at ${d.rate} ${d.currency} ${d.unitLabel} when we provide it.\n` +
      'The agreement runs until you cancel it.'
    : invoice
      ? `Payment: please transfer ${d.total} ${d.currency} to\n${d.bank.recipient}, IBAN ${d.bank.iban}\n` +
        `with the reference ${d.number}. The invoice is on the second page of the attached PDF.\n` +
        'We start as soon as the payment arrives.'
      : 'Payment: received at checkout. We are starting on your order.';
  const file = order.agreement.startsWith('drive:') ? null : await readFile(order.agreement);

  return mail(env, {
    to: order.customerEmail,
    subject: `Your order ${d.number} — AI Law`,
    text: [
      d.client.name ? `Dear ${d.client.name},` : 'Hello,',
      '',
      `Thank you for your order ${d.number}.`,
      '',
      services,
      d.ongoing ? '' : `Total: ${d.total} ${d.currency}`,
      '',
      payment,
      '',
      `Attached is your ${d.ongoing ? 'Ongoing ' : ''}Legal Services Agreement${invoice ? ' with the invoice' : ''}.`,
      d.client.code ? `Your client code: ${d.client.code}.` : '',
      '',
      'Questions? Just reply to this email.',
      '',
      `AI Law LLC · ${COMPANY.website}`,
    ]
      .filter((line, i, all) => line !== '' || all[i - 1] !== '')
      .join('\n'),
    attachments: file
      ? [{ filename: order.agreement.split('/').pop(), content: file.content, contentType: 'application/pdf' }]
      : [],
  });
}

// The receipt, once an order is paid
export async function sendReceipt(order, env) {
  const d = await documentData(order);
  return mail(env, {
    to: order.customerEmail,
    subject: `Payment received — order ${d.number}`,
    text: [
      d.client.name ? `Dear ${d.client.name},` : 'Hello,',
      '',
      `We have received your payment for order ${d.number}.`,
      '',
      `Amount: ${d.total} ${d.currency}`,
      `Date: ${formatDate(order.paidAt, 'dd.MM.yyyy')}`,
      'Services:',
      d.lines.map((l) => `• ${l.name}${l.quantity > 1 ? ' × ' + l.quantity : ''}`).join('\n'),
      '',
      'We have started working on your order and will send the results to this email.',
      '',
      'Questions? Just reply to this email.',
      '',
      `AI Law LLC · ${COMPANY.website}`,
    ].join('\n'),
  });
}

// A failed setup must not cancel the order: the daily job retries it
async function setupSafely(orderNumber, env) {
  try {
    await setupOrder(orderNumber, env);
  } catch (err) {
    await log('setup ' + orderNumber, err);
  }
}

// A checkout or admin order of one service runs that service's workflow
// (Admin Panel → Services → Workflow); an order of several services, or of
// a service without one, has no steps
export async function startWorkflow(orderNumber, env) {
  try {
    const order = await orderByNumber(orderNumber);
    if (!order?.serviceId || (await orderSteps(orderNumber)).length) return;
    const steps = await workflowOf(await serviceBySlug(order.serviceId));
    if (steps.length) await startSteps(orderNumber, steps, env);
  } catch (err) {
    await log('workflow ' + orderNumber, err);
  }
}

// ---------- Client ----------

const PAYMENT_METHODS = ['invoice'];

async function placeOrder(caller, data, env) {
  const items = Array.isArray(data.items) ? data.items : [];
  const paymentMethod = data.paymentMethod || 'invoice';
  if (!PAYMENT_METHODS.includes(paymentMethod)) throw new ApiError('PAYMENT_METHOD_UNAVAILABLE');
  const fields = data.fields && typeof data.fields === 'object' ? data.fields : {};
  // A visitor without a login: their confirmed email makes a guest record,
  // once the cart is known to hold only services anyone may order (so a
  // refused order leaves no record behind)
  if (!caller.signedIn) await guestCart(items);
  const guest = caller.signedIn ? null : await guestClient(caller, data.guest);
  const { order } = await createOrder(caller, items, {
    ...(guest ? { client: guest, guest: true } : {}),
    customerName: data.customerName,
    fields,
    billingAddress: data.billingAddress,
    customerNotes: data.customerNotes,
    paymentMethod,
    referral: data.referral,
  });
  await setupSafely(order.orderNumber, env);
  await startWorkflow(order.orderNumber, env);
  await auctionOn('placed', order.orderNumber, env);
  return paymentInfo(order);
}

// ---------- Guests: their email confirmed with a code ----------

const CODE_MINUTES = 15;
const CODE_TRIES = 5;
const CODES_PER_HOUR = 5;
const GUEST_ORDERS_PER_DAY = 3;
const sha = (text) => createHash('sha256').update(String(text)).digest('hex');
const codeRef = (email) => docAt('Tickets/guestcode_' + sha(email).slice(0, 32));
const browserRef = (caller) => docAt('Tickets/guestbrowser_' + sha(caller.ownerId).slice(0, 32));

function guestEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!validEmail(email)) throw new ApiError('INVALID_EMAIL');
  return email;
}

// Times within the last hour, the new one added; too many → refused
async function countHour(ref, field = 'sent') {
  const hourAgo = Date.now() - 60 * 60 * 1000;
  const times = ((await ref.get()).data()?.[field] || []).map(Number).filter((t) => t > hourAgo);
  if (times.length >= CODES_PER_HOUR) throw new ApiError('TOO_MANY_CODES');
  return [...times, Date.now()];
}

async function sendGuestCode(caller, data, env) {
  if (caller.signedIn) throw new ApiError('ALREADY_SIGNED_IN');
  const email = guestEmail(data.email);
  const name = cleanText(data.name ?? '', 100).replace(/\s+/g, ' ');
  const ref = codeRef(email);
  const sent = await countHour(ref);
  const browser = await countHour(browserRef(caller));
  const code = String(randomInt(0, 1000000)).padStart(6, '0');
  await ref.set({ hash: sha(email + ':' + code), expiresAt: new Date(Date.now() + CODE_MINUTES * 60 * 1000), tries: 0, sent });
  await browserRef(caller).set({ sent: browser });
  const ok = await mail(env, {
    to: email,
    subject: `${code} is your AI Law confirmation code`,
    text: [
      name ? `Hello ${name.split(' ')[0]},` : 'Hello,',
      '',
      `Your confirmation code is ${code}.`,
      '',
      `Type it in at checkout to confirm your email and place your order. It works for ${CODE_MINUTES} minutes.`,
      "If you didn't try to order at AI Law, ignore this email: nothing happens without the code.",
      '',
      `AI Law LLC · ${COMPANY.website}`,
    ].join('\n'),
  });
  if (!ok) throw new ApiError('EMAIL_FAILED');
  return { sent: true, minutes: CODE_MINUTES };
}

async function guestCart(items) {
  if (!items.length) throw new ApiError('CART_EMPTY');
  for (const item of items) {
    const service = await serviceBySlug(String(item?.slug || ''));
    if (!service || service.status !== 'active') throw new ApiError('PRODUCT_UNAVAILABLE');
    if ((service.requires || 'user') !== 'guest') throw new ApiError('SIGN_IN_REQUIRED');
  }
  if (!(await platform()).orderingOpen) throw new ApiError('ORDERING_PAUSED');
}

// The guest's code checked (once: it is used up), then their new guest record
async function guestClient(caller, input = {}) {
  const email = guestEmail(input.email);
  const name = cleanText(input.name ?? '', 100, 'INVALID_NAME').replace(/\s+/g, ' ');
  if (name.length < 2) throw new ApiError('NAME_REQUIRED');
  const ref = codeRef(email);
  const ticket = (await ref.get()).data();
  if (!ticket?.hash) throw new ApiError('CODE_REQUIRED');
  if (Date.now() > +ticket.expiresAt.toDate()) throw new ApiError('CODE_EXPIRED');
  if (ticket.tries >= CODE_TRIES) throw new ApiError('CODE_EXPIRED');
  if (sha(email + ':' + String(input.code || '').trim()) !== ticket.hash) {
    await ref.update({ tries: (ticket.tries || 0) + 1 });
    throw new ApiError('WRONG_CODE');
  }
  // Used up, whatever happens next; the hourly count stays
  await ref.update({ hash: '', tries: CODE_TRIES });

  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const recent = (await colAt('Orders').where('customerEmail', '==', email).get()).docs.filter(
    (d) => !d.data().userId && +(d.data().createdAt?.toDate?.() || 0) > dayAgo,
  );
  if (recent.length >= GUEST_ORDERS_PER_DAY) throw new ApiError('TOO_MANY_ORDERS');

  const words = titleCase(name).split(' ');
  return newGuest({ firstName: words[0], lastName: words.slice(1).join(' '), email, verified: true });
}

// A new guest client record with its own folder: from the website (email
// confirmed with a code) or added by an admin
async function newGuest({ firstName, lastName, email, phone = '', verified = false }) {
  const clientId = await newCode('ID', 'Clients');
  const record = {
    clientId,
    type: 'guest',
    status: 'active',
    firstName,
    lastName,
    displayName: [firstName, lastName].filter(Boolean).join(' '),
    email,
    phone,
    passport: '',
    idNumber: '',
    address: '',
    notes: '',
    userId: '',
    role: 'client',
    providers: [],
    emailVerified: verified,
    photoUrl: '',
    folder: '',
    createdAt: now(),
    updatedAt: now(),
    lastLoginAt: null,
  };
  record.folder = await makeFolder(clientFolder(clientId, record.displayName));
  await docAt('Clients/' + clientId).set(record);
  return { id: clientId, ...record };
}

// Checks the AI's details against the plugin's fields
function checkDetails(fields, details) {
  const data = {};
  for (const f of fields) {
    const raw = details[f.field];
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      if (f.required) throw new ApiError('MISSING_' + String(f.field).toUpperCase());
      continue;
    }
    let value = String(raw).trim();
    if (f.type === 'number') {
      value = Number(value.replace(',', '.').replace(/\s/g, ''));
      if (!Number.isFinite(value) || value < 0) throw new ApiError('INVALID_' + String(f.field).toUpperCase());
    } else if (f.type === 'month' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
      throw new ApiError('INVALID_' + String(f.field).toUpperCase());
    }
    data[f.field] = value;
  }
  return data;
}

// The chat's ordering: the tool only shows the order on a card with a
// "Place order" button; pressing it runs checkout:chatOrder through the
// client door (placeChatOrder below), so nothing is ordered unasked.
const startOrder = {
  sides: ['client'],
  description:
    'Shows the client a card with the order (service, price and the details they gave) and a "Place order" button. ' +
    'Use it once the client has given every detail the service needs. Nothing is ordered until they press the button; ' +
    'tell them to check the card and press Place order.',
  parameters: {
    type: 'object',
    properties: {
      service_id: { type: 'string' },
      details: {
        type: 'string',
        description: 'The confirmed details as a JSON object keyed by field name, e.g. {"period":"2026-10","income":"1500"}',
      },
    },
    required: ['service_id', 'details'],
  },
  run: async (ctx, args) => {
    if (!ctx.caller.signedIn) return { error: 'SIGN_IN_REQUIRED' };
    const service = await serviceBySlug(String(args.service_id || ''));
    if (!service) throw new ApiError('SERVICE_NOT_FOUND');
    if (ctx.activeService !== service.serviceId) await openService(ctx, service.serviceId);
    if (!(await platform()).orderingOpen) {
      const { orderingPausedText } = await platform();
      return {
        error: 'ORDERING_PAUSED',
        instruction:
          orderingPausedText ||
          'New orders are paused for the moment. Tell the client kindly, and that they can order a little later.',
      };
    }
    const plugin = (await pluginRecords())[service.plugin] || {};
    const details = checkDetails(plugin.fields || [], parseJson(args.details, {}));
    const price = Number(service.price) || 0;
    return proposeAction(ctx, {
      action: 'checkout:chatOrder',
      data: { slug: service.serviceId, details, conversationId: ctx.conversationId || '' },
      title: `Order: ${service.name || service.serviceId}`,
      lines: [
        ...(price ? [`Price: ${price} ${service.currency || COMPANY.currency || 'GEL'}`] : []),
        ...Object.entries(details).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`),
      ],
      confirmLabel: 'Place order',
    });
  },
};

// Runs when the client presses "Place order" on the chat's card
async function placeChatOrder(caller, data, env) {
  const service = await serviceBySlug(String(data.slug || ''));
  if (!service) throw new ApiError('SERVICE_NOT_FOUND');
  const plugin = (await pluginRecords())[service.plugin] || {};
  const details = checkDetails(plugin.fields || [], data.details || {});
  const conversationId = cleanText(data.conversationId || '', 64);
  const { order } = await createOrder(caller, [{ slug: service.serviceId, quantity: 1 }], {
    source: 'chat',
    conversationId,
    details,
  });
  await setupSafely(order.orderNumber, env);
  // The service's own workflow, or else its plugin's steps
  await startSteps(order.orderNumber, await workflowOf(service, true), env);
  await auctionOn('placed', order.orderNumber, env);

  const current = await orderByNumber(order.orderNumber);
  // The order and how to pay, as a message in the same conversation
  const chat = conversationId ? (await chatById(conversationId))?.ref : null;
  if (chat) {
    await chat.collection('Messages').add({
      role: 'assistant',
      text: `Your order ${current.orderNumber} is placed.`,
      parts: [
        await orderCard(current.orderNumber),
        { type: 'payment', amount: Number(current.total), currency: current.currency, reference: current.orderNumber },
      ],
      deleted: false,
      createdAt: now(),
    });
    await chat.update({ updatedAt: now() });
  }
  return {
    orderNumber: current.orderNumber,
    total: Number(current.total),
    currency: current.currency,
    message:
      `Order ${current.orderNumber} is placed. Pay ${current.total} ${current.currency} by bank transfer ` +
      `with ${current.orderNumber} as the reference; the details are in your email.`,
  };
}

// ---------- Admin ----------

// The client an admin order is for: an existing one by code, or a new guest.
// A new guest is always a new record with its own folder, even when the
// email is already on file (the email is only where things are sent)
async function orderClient(data) {
  if (data.clientId) {
    const client = await clientById(cleanKey(data.clientId));
    if (!client) throw new ApiError('CLIENT_NOT_FOUND');
    return client;
  }
  const guest = data.guest || {};
  const email = String(guest.email || '').trim().toLowerCase();
  if (!validEmail(email)) throw new ApiError('INVALID_EMAIL');
  const firstName = titleCase(cleanText(guest.firstName, 80));
  const lastName = titleCase(cleanText(guest.lastName, 80));
  if (!firstName) throw new ApiError('MISSING_NAME');
  return newGuest({ firstName, lastName, email, phone: cleanText(guest.phone, 30) });
}

async function adminCreateOrder(caller, data, env) {
  const client = await orderClient(data);
  if (!validEmail(client.email)) throw new ApiError('CLIENT_HAS_NO_EMAIL');
  const paid = data.payment === 'paid';
  const { order } = await createOrder(caller, Array.isArray(data.items) ? data.items : [], {
    client,
    source: 'manual',
    customerNotes: data.customerNotes,
    paymentMethod: paid ? 'checkout' : 'invoice',
  });
  await setupSafely(order.orderNumber, env);
  await startWorkflow(order.orderNumber, env);
  await auctionOn('placed', order.orderNumber, env);
  // Already paid: the on-paid job sends the receipt and starts the work
  if (paid) await docAt('Orders/' + order.orderNumber).update({ paymentStatus: 'paid', updatedAt: now() });
  return toOrder(await orderByNumber(order.orderNumber), await orderItems(order.orderNumber));
}

async function adminOrder(data) {
  const order = await orderById(cleanKey(data.orderId));
  if (!order) throw new ApiError('ORDER_NOT_FOUND');
  return order;
}

// The agreement is made again from the order's current details (same file name)
async function remakeAgreement(caller, data, env) {
  const order = await adminOrder(data);
  await docAt('Orders/' + order.orderNumber).update({ agreement: '', updatedAt: now() });
  await setupOrder(order.orderNumber, env);
  const fresh = await orderByNumber(order.orderNumber);
  if (!fresh.agreement) throw new ApiError('AGREEMENT_FAILED');
  return toOrder(fresh, await orderItems(order.orderNumber));
}

async function resendEmail(caller, data, env) {
  const order = await adminOrder(data);
  await docAt('Orders/' + order.orderNumber).update({ emailedAt: null, updatedAt: now() });
  await setupOrder(order.orderNumber, env);
  const fresh = await orderByNumber(order.orderNumber);
  if (!fresh.emailedAt) throw new ApiError('EMAIL_FAILED');
  return toOrder(fresh, await orderItems(order.orderNumber));
}

export default {
  id: 'ordering',
  sides: ['client', 'admin'],
  actions: {
    client: {
      // Visitors too, as guests (their email confirmed with a code)
      placeOrder: { guest: true, run: (caller, data, env) => placeOrder(caller, data, env) },
      'checkout:guestCode': { guest: true, run: (caller, data, env) => sendGuestCode(caller, data, env) },
      // The chat's "Place order" card (signed-in clients)
      'checkout:chatOrder': (caller, data, env) => placeChatOrder(caller, data, env),
    },
    admin: {
      'admin:createOrder': (caller, data, env) => adminCreateOrder(caller, data, env),
      'admin:remakeAgreement': (caller, data, env) => remakeAgreement(caller, data, env),
      'admin:resendEmail': (caller, data, env) => resendEmail(caller, data, env),
    },
  },
  tools: { start_order: startOrder },
};
