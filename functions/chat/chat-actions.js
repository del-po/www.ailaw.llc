// ==========================================================
// Core: actions the chat proposes and the person confirms
// The AI never changes anything by itself. A tool that would change data
// or send something calls proposeAction(): the proposal is kept in
// ChatActions/{id} and shown as a card with Confirm / Cancel. Confirm runs
// the very same door action a button would (same side, same permissions,
// same checks), as the person who confirms, once.
// ChatActions/{id}: side, ownerId (uid), conversationId, action, data,
// title, lines, danger, status (pending | done | failed | cancelled),
// result / error, createdAt, doneAt
// ==========================================================

import { ApiError, db, now, colAt } from '../shared/app.js';
import { addPart } from './chat.js';
import { readFile } from '../shared/files.js';

const actions = () => colAt('ChatActions');

// Files attached in the chat travel as { $chatFile: path }; on Confirm the
// function gets them as an upload would bring them: { name, type, data }
async function withFiles(value) {
  if (Array.isArray(value)) return Promise.all(value.map(withFiles));
  if (!value || typeof value !== 'object') return value;
  if (value.$chatFile) {
    const file = await readFile(value.$chatFile);
    if (!file) throw new ApiError('FILE_NOT_FOUND');
    return { name: value.name, type: value.type || file.contentType, data: file.content.toString('base64') };
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = await withFiles(v);
  return out;
}

// action: the door action to run on Confirm ('declarations:setStatus' …);
// title + lines: what the card says will happen; danger: deleting and the like;
// confirmLabel: the button's own words (e.g. Place order) instead of Confirm
export async function proposeAction(ctx, { action, data, title, lines = [], danger = false, confirmLabel = '' }) {
  const ref = actions().doc();
  const record = {
    side: ctx.side,
    ownerId: ctx.caller.uid || ctx.caller.ownerId,
    conversationId: ctx.conversationId || '',
    action,
    data,
    title,
    lines,
    danger,
    status: 'pending',
    createdAt: now(),
  };
  await ref.set(record);
  addPart(ctx, { type: 'action', actionId: ref.id, title, lines, danger, ...(confirmLabel ? { confirmLabel } : {}) });
  return {
    proposed: true,
    shownToUser: 'a card with Confirm / Cancel',
    note: 'Nothing has changed yet: tell them to check the card and press Confirm.',
  };
}

// Door routes: chat:confirmAction, chat:cancelAction, chat:actionStatus.
// routes: the door's own action table, so a confirmed action runs exactly
// as its button would.
export function actionRoutes(side, routes) {
  async function own(caller, data) {
    const snap = await actions().doc(String(data.actionId || '')).get();
    const a = snap.data();
    if (!a || a.side !== side || a.ownerId !== (caller.uid || caller.ownerId)) throw new ApiError('ACTION_NOT_FOUND');
    return { ref: snap.ref, ...a };
  }
  const state = (a) => ({ status: a.status, result: a.result ?? null, error: a.error ?? '' });

  return {
    'chat:confirmAction': {
      guest: true,
      run: async (caller, data, env, body) => {
        const a = await own(caller, data);
        if (a.status !== 'pending') return state(a);
        // Claimed first, so a double click can't run it twice
        const claimed = await db.runTransaction(async (t) => {
          const fresh = (await t.get(a.ref)).data();
          if (fresh.status !== 'pending') return false;
          t.update(a.ref, { status: 'running' });
          return true;
        });
        if (!claimed) return state((await a.ref.get()).data());
        // One door action, as its button would run it
        const runOne = async (action, data) => {
          const route = routes[action];
          if (!route) throw new ApiError('UNKNOWN_ACTION');
          if (!caller.signedIn && !route.guest) throw new ApiError('AUTH_REQUIRED');
          const run = typeof route === 'function' ? route : route.run;
          // meta tells the audit log the change came from the chat
          return run(caller, await withFiles(data || {}), env, body, { via: 'chat', chatActionId: a.ref.id });
        };
        try {
          let result;
          if (a.action === 'chat:together') {
            // Several changes on one card: one after another; the first that
            // fails stops the rest, and the card says which
            result = [];
            for (const [i, s] of (a.data?.steps || []).entries()) {
              try {
                result.push({ action: s.action, ok: true, result: await runOne(s.action, s.data) });
              } catch (err) {
                const done = result.length;
                await a.ref.update({ status: 'failed', error: err.code || 'SERVER_ERROR', result: JSON.parse(JSON.stringify(result)), doneAt: now() });
                return { status: 'failed', result: { done, failedAt: i + 1 }, error: err.code || 'SERVER_ERROR' };
              }
            }
          } else {
            result = await runOne(a.action, a.data);
          }
          // Only a short, plain copy of the result is kept
          const kept = JSON.parse(JSON.stringify(result ?? null) || 'null');
          await a.ref.update({ status: 'done', result: kept, doneAt: now() });
          return { status: 'done', result: kept, error: '' };
        } catch (err) {
          await a.ref.update({ status: 'failed', error: err.code || 'SERVER_ERROR', doneAt: now() });
          return { status: 'failed', result: null, error: err.code || 'SERVER_ERROR' };
        }
      },
    },
    'chat:cancelAction': {
      guest: true,
      run: async (caller, data) => {
        const a = await own(caller, data);
        if (a.status === 'pending') {
          await a.ref.update({ status: 'cancelled', doneAt: now() });
          return { status: 'cancelled', result: null, error: '' };
        }
        return state(a);
      },
    },
    'chat:actionStatus': { guest: true, run: async (caller, data) => state(await own(caller, data)) },
  };
}
