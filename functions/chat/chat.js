// ==========================================================
// Core: the chat
//   - conversations: list, open, rename, delete (Chat/{id} + Messages)
//   - answer: one question → streamed answer, with the tools the door's
//     plugins allow (up to MAX_TOOL_ROUNDS rounds of tool calls)
//   - a failed or unfinished answer marks the conversation needsHuman, for
//     the Admin Panel's Communications
//   - a message the AI Law team writes there is { role: assistant, team: true }
// A conversation belongs to one person and one side, so a lawyer's case
// chats and their own client chats never mix.
// A scope ties a conversation to one piece of work (e.g. a lawyer's
// assignment): one thread per person and scope, with that work's context
// in the instructions and only that work's service. The door supplies it.
//   scope = { key, prompt, pluginIds }
// Without a scope, the client chat opens one service at a time
// (openService): the conversation remembers it as activeService, and its
// plugin's know-how and tools come along from then on.
// ==========================================================

import { ApiError, db, now, parseJson, today, toDate, colAt } from '../shared/app.js';
import { streamTurn } from '../shared/ai.js';
import { saveFile } from '../shared/files.js';
import { countQuestion } from '../doors/guard.js';
import { buildPrompt, toolsOf } from '../doors/loader.js';
import { chatById, chatSettings, clientByUid, serviceBySlug, setting } from '../shared/records.js';

const TITLE_LENGTH = 40;
const MAX_QUESTION_LENGTH = 4000;
const MAX_TOOL_ROUNDS = 5;
// The answer when the AI ran out of tool rounds without writing anything
const UNFINISHED = 'Sorry, I could not finish that. Please try again.';

const ms = (value) => toDate(value)?.getTime() || 0;

// ---------- Where conversations live ----------
// With whoever they belong to: a client's in Clients/{id}/Chats, a lawyer's
// in their provider record, an admin's in their admin record, a visitor's
// (or a login without a client record yet) in Company/Website/Chats. Each
// conversation also keeps its id as conversationId, so it can be found by
// id alone (chatById).

export async function chatsHome(caller, side) {
  if (side === 'admin' && caller.uid) return `Admins/${caller.uid}/Chats`;
  if (side === 'lawyer' && caller.lawyerId) return `Staff/${caller.lawyerId}/Chats`;
  if (caller.uid) {
    const client = await clientByUid(caller.uid);
    if (client) return `Clients/${client.id}/Chats`;
  }
  return 'VisitorChats';
}

// ---------- Conversations ----------

export async function listConversations(caller, side) {
  const snap = await colAt(await chatsHome(caller, side)).where('ownerId', '==', caller.ownerId).get();
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((c) => !c.deleted && !c.scope && (c.side || 'client') === side)
    .sort((a, b) => ms(b.updatedAt) - ms(a.updatedAt))
    .map((c) => ({ id: c.id, title: String(c.title), updatedAt: ms(c.updatedAt) }));
}

export async function getConversation(caller, side, data) {
  const conversation = await ownConversation(caller, side, data.conversationId);
  const messages = await conversationMessages(conversation.ref);
  return {
    id: conversation.id,
    title: String(conversation.title),
    updatedAt: ms(conversation.updatedAt),
    messages: messages.map(toClientMessage),
  };
}

export async function renameConversation(caller, side, data) {
  const conversation = await ownConversation(caller, side, data.conversationId);
  const title = String(data.title || '').trim().slice(0, 80);
  if (!title) throw new ApiError('INVALID_INPUT');
  await conversation.ref.update({ title });
  return { id: conversation.id, title };
}

export async function deleteConversation(caller, side, data) {
  const conversation = await ownConversation(caller, side, data.conversationId);
  await conversation.ref.update({ deleted: true });
  return { id: conversation.id };
}

async function ownConversation(caller, side, conversationId) {
  if (!conversationId || !/^[A-Za-z0-9_-]{1,64}$/.test(conversationId)) throw new ApiError('NOT_FOUND');
  const c = await chatById(conversationId);
  if (!c || c.deleted || c.ownerId !== caller.ownerId || (c.side || 'client') !== side) {
    throw new ApiError('NOT_FOUND');
  }
  return c;
}

async function conversationMessages(chatRef) {
  const snap = await chatRef.collection('Messages').orderBy('createdAt').get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((m) => !m.deleted);
}

function toClientMessage(m) {
  const parts = m.parts || [];
  const text = String(m.text || '');
  return {
    id: m.id,
    role: m.role,
    parts: text ? [{ type: 'text', text }, ...parts] : parts,
    createdAt: ms(m.createdAt),
  };
}

// The thread of one scope (an assignment), or an empty one
export async function scopedConversation(caller, side, key) {
  const snap = await colAt(await chatsHome(caller, side)).where('ownerId', '==', caller.ownerId).where('scope', '==', key).get();
  const c = snap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() })).find((x) => !x.deleted && x.side === side);
  if (!c) return { id: '', title: '', updatedAt: 0, messages: [] };
  const messages = await conversationMessages(c.ref);
  return { id: c.id, title: String(c.title), updatedAt: ms(c.updatedAt), messages: messages.map(toClientMessage) };
}

// ---------- Attached files ----------

const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

// files: [{ name, type, data (base64) }] → the message's file parts
async function saveAttachments(chatRef, messageId, files) {
  const parts = [];
  for (const f of (Array.isArray(files) ? files : []).slice(0, MAX_FILES)) {
    const name = String(f?.name || '').replace(/[\\/]/g, '_').trim().slice(0, 150);
    const content = Buffer.from(String(f?.data || ''), 'base64');
    if (!name || !content.length) continue;
    if (content.length > MAX_FILE_BYTES) throw new ApiError('FILE_TOO_LARGE');
    const contentType = String(f.type || 'application/octet-stream');
    const path = `${chatRef.path}/Files/${messageId}/${name}`;
    await saveFile(path, content, contentType);
    parts.push({ type: 'file', name, size: content.length, contentType, path });
  }
  return parts;
}

const attachedLine = (parts) => {
  const names = (parts || []).filter((p) => p.type === 'file').map((p) => p.name);
  return names.length ? `\n\n[Attached files: ${names.join(', ')}]` : '';
};

// ---------- Answer ----------

// emit({ type, ... }) sends one event to the page:
// start → text… / part… → done (or error)
export async function answer(caller, side, data, emit, env, plugins, scope = null) {
  const question = String(data.text || '').trim().slice(0, MAX_QUESTION_LENGTH);
  if (!question) throw new ApiError('INVALID_INPUT');

  // The assistant's own model settings (Settings/{side}.ai) over the shared ones
  const settings = { ...(await chatSettings()), ...((await setting(side)).ai || {}) };
  await countQuestion(caller, settings);

  // A scoped thread is found by its scope
  if (scope) {
    const thread = await scopedConversation(caller, side, scope.key);
    if (thread.id) data = { ...data, conversationId: thread.id };
  }

  let conversation;
  let earlier = [];
  if (data.conversationId) {
    conversation = await ownConversation(caller, side, data.conversationId);
    earlier = await conversationMessages(conversation.ref);
  } else {
    const home = colAt(await chatsHome(caller, side));
    const id = home.doc().id;
    conversation = {
      id,
      ref: home.doc(id),
      conversationId: id,
      ownerId: caller.ownerId,
      email: caller.email || '',
      side,
      ...(scope ? { scope: scope.key } : {}),
      title: question.length > TITLE_LENGTH ? question.slice(0, TITLE_LENGTH).trim() + '…' : question,
      deleted: false,
      createdAt: now(),
      updatedAt: now(),
      isNew: true,
    };
  }
  const chatRef = conversation.ref;

  // Editing an earlier question drops it and everything after it
  if (data.replaceFromMessageId) {
    const from = earlier.findIndex((m) => m.id === data.replaceFromMessageId);
    if (from >= 0) {
      const batch = db.batch();
      earlier.slice(from).forEach((m) => batch.update(chatRef.collection('Messages').doc(m.id), { deleted: true }));
      await batch.commit();
      earlier = earlier.slice(0, from);
    }
  }

  const userMessage = { id: chatRef.collection('Messages').doc().id, role: 'user', text: question, parts: [], deleted: false, createdAt: now() };
  // Files attached to the question: kept beside the conversation (Storage
  // mirrors the database: <the chat's path>/Files/<message>/<name>); the
  // AI sees their names, and tools take them by name (doors/loader.js)
  userMessage.parts = await saveAttachments(chatRef, userMessage.id, data.files);
  emit({ type: 'start', conversationId: conversation.id, title: String(conversation.title), userMessage: toClientMessage(userMessage) });

  const withNames = (m) => String(m.text || '') + attachedLine(m.parts);
  const history = earlier
    .slice(-Number(settings.HistoryMessages || 20))
    .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.role === 'user' ? withNames(m) : String(m.text || '') }))
    .filter((m) => m.content)
    .concat({ role: 'user', content: question + attachedLine(userMessage.parts) });

  const ctx = {
    caller,
    side,
    conversationId: conversation.id,
    // The person's own words, for tools that keep them with what they save
    question,
    // Every file attached in this conversation, newest last
    files: [...earlier, userMessage].flatMap((m) => (m.parts || []).filter((p) => p.type === 'file' && p.path)),
    parts: [],
    settings,
    env,
    emit,
    plugins,
    scope,
    activeService: conversation.activeService || '',
    services: [],
  };
  await settleServices(ctx);
  let text;
  try {
    text = await runAssistant(ctx, history);
  } catch (err) {
    // A conversation whose answer failed waits for a person (Admin Panel → Communications)
    if (!conversation.isNew) await chatRef.update({ needsHuman: true, needsHumanReason: 'answer failed' });
    throw err;
  }
  const unfinished = text === UNFINISHED;

  // Saved after the answer, so a failed first question leaves no empty chat behind
  const attention = unfinished ? { needsHuman: true, needsHumanReason: 'answer not finished' } : {};
  if (conversation.isNew) {
    const { id, isNew, ref, ...record } = conversation;
    await chatRef.set({ ...record, activeService: ctx.activeService, ...attention });
  } else {
    await chatRef.update({ updatedAt: now(), activeService: ctx.activeService, ...attention });
  }
  const { id: userId, ...userRecord } = userMessage;
  await chatRef.collection('Messages').doc(userId).set(userRecord);
  const reply = { role: 'assistant', text, parts: ctx.parts, deleted: false, createdAt: now() };
  const replyRef = await chatRef.collection('Messages').add(reply);

  emit({ type: 'done', reply: toClientMessage({ id: replyRef.id, ...reply }) });
}

// The service plugins in play: the scope's, or the client's open service
export async function settleServices(ctx) {
  if (ctx.scope) {
    ctx.services = ctx.scope.pluginIds || [];
    return;
  }
  const service = ctx.activeService ? await serviceBySlug(ctx.activeService) : null;
  ctx.services = service?.plugin ? [service.plugin] : [];
}

// Opens a service in this conversation: its know-how and tools are loaded
// for the rest of the turn and for every later message
export async function openService(ctx, slug) {
  ctx.activeService = slug;
  await settleServices(ctx);
  if (ctx.plugins) ctx.tools = toolsOf(ctx.plugins, ctx);
}

// Cards go into the saved message and straight to the page
export function addPart(ctx, part) {
  ctx.parts.push(part);
  ctx.emit({ type: 'part', part });
}

async function runAssistant(ctx, history) {
  ctx.tools = toolsOf(ctx.plugins, ctx);
  const prompt = (await buildPrompt(ctx.plugins, ctx)) + (ctx.scope?.prompt ? '\n\n' + ctx.scope.prompt : '');
  const who = ctx.caller.signedIn
    ? `The person is signed in${ctx.caller.name ? ' as ' + ctx.caller.name : ''}.`
    : 'The person is not signed in.';
  const messages = [
    { role: 'system', content: `${prompt}\n\n## Context\nToday is ${today()} (Tbilisi). ${who}` },
    ...history,
  ];
  // The tool list is rebuilt each round: opening a service adds its tools
  const toolList = () =>
    Object.entries(ctx.tools).map(([name, tool]) => ({
      type: 'function',
      function: tool.parameters
        ? { name, description: tool.description, parameters: tool.parameters }
        : { name, description: tool.description },
    }));

  // Text from every round is kept: models often write part of the answer in
  // the same turn as a tool call
  let written = '';
  const write = (text) => {
    written += text;
    ctx.emit({ type: 'text', text });
  };

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let first = true;
    const { content, toolCalls } = await streamTurn({
      messages,
      tools: toolList(),
      settings: ctx.settings,
      keys: ctx.env.keys,
      side: ctx.side,
      onText: (text) => {
        if (first && written && !written.endsWith('\n\n')) write('\n\n');
        first = false;
        write(text);
      },
    });
    if (!toolCalls.length) return written.trim();

    messages.push({ role: 'assistant', content: content || null, tool_calls: toolCalls });
    for (const call of toolCalls) {
      let result;
      try {
        const tool = ctx.tools[call.function.name];
        if (!tool) throw new ApiError('UNKNOWN_TOOL');
        result = await tool.run(ctx, parseJson(call.function.arguments, {}));
      } catch (err) {
        result = { error: err.code || 'TOOL_FAILED' };
        if (!err.code) console.error(err);
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }
  return written.trim() || UNFINISHED;
}
