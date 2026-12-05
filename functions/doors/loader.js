// ==========================================================
// Core: the plugin loader
// A plugin is know-how for one job. It has up to two parts:
//   1. A record in Firestore (Plugins/{id}), always:
//        enabled   on/off switch
//        sides     which doors use it: client, lawyer, admin
//        kind      "service" for a service's own plugin; everything else
//                  is a general plugin, always loaded for its sides
//        menu      a service's one line in the client chat's service menu
//        version   which code version runs, when the code has several
//        items     [{ audience: [sides], title, text }]: know-how the AI
//                  reads; each item only reaches the sides it names
//        fields    details the chat collects before ordering
//        steps     the work, copied into each order
//        tools     { client: [names], lawyer: [names] }: shared tools
//                  (marked onDemand) this service switches on
// A service plugin's know-how and tools reach the AI only while that
// service is in play: opened in the client chat, or the service of a
// lawyer's assignment (ctx.services: the plugin ids in play).
//   2. A code folder (plugins/{id}), only when it needs its own tools,
//      actions or step types. Code with several versions exports
//      { versions: { v1: {...}, v2: {...} }, defaultVersion }.
// A plugin with no code folder (e.g. declarations) is pure data.
// Every function a plugin labels for the chat (plugin.chat, see chatTools
// below) is also a tool of its side's chat, with nothing else to write.
// ==========================================================

import { colAt } from '../shared/app.js';
import { proposeAction } from '../chat/chat-actions.js';
import { basicTools } from '../chat/chat.js';
import { cached, docs, setting } from '../shared/records.js';
import { registerCapabilities } from '../orders/steps.js';

export async function pluginRecords() {
  return cached('plugins', 60, async () => {
    const map = {};
    docs(await colAt('Plugins').get()).forEach((p) => (map[p.id] = p));
    return map;
  });
}

// The plugins one door uses: code modules (with their records) and
// data-only records, each switched on and meant for this side
export async function loadPlugins(side, modules) {
  const records = await pluginRecords();
  const loaded = [];
  const withCode = new Set();

  for (const raw of modules) {
    const record = records[raw.id] || {};
    const module = raw.versions
      ? { ...raw, ...raw.versions[record.version || raw.defaultVersion] }
      : raw;
    withCode.add(raw.id);
    const sides = record.sides || module.sides || [];
    if (record.enabled === false || !sides.includes(side)) continue;
    if (module.capabilities) registerCapabilities(module.capabilities);
    loaded.push({ ...module, record });
  }

  for (const record of Object.values(records)) {
    if (withCode.has(record.id) || record.enabled === false) continue;
    if ((record.sides || []).includes(side)) loaded.push({ id: record.id, record });
  }
  return loaded;
}

// Door routes from every loaded plugin: { 'action': handler }
export function actionsOf(plugins, side) {
  const routes = {};
  plugins.forEach((p) => Object.assign(routes, p.actions?.[side] || {}));
  return routes;
}

const inPlay = (p, ctx) => p.record.kind !== 'service' || (ctx.services || []).includes(p.id);

// AI tools this side may use now: general plugins' tools, the tools of the
// services in play, and shared on-demand tools those services switch on
export function toolsOf(plugins, ctx) {
  const side = ctx.side;
  const switchedOn = new Set(
    plugins.filter((p) => p.record.kind === 'service' && inPlay(p, ctx)).flatMap((p) => p.record.tools?.[side] || []),
  );
  const tools = {};
  plugins.forEach((p) => {
    if (!inPlay(p, ctx)) return;
    Object.entries(p.tools || {}).forEach(([name, tool]) => {
      if (tool.sides && !tool.sides.includes(side)) return;
      if (tool.onDemand && !switchedOn.has(name)) return;
      tools[name] = tool;
    });
  });
  // Labelled functions next to them, and the basic abilities every chat has
  // (chat/chat.js: read a file, make a PDF); a hand-written tool of the same
  // name wins
  const all = { ...basicTools, ...chatTools(plugins, ctx), ...tools };
  // The AI (OpenAI or Gemini) refuses a request with more than 128 tools (the chat then says
  // "unavailable"): this shows in the logs before that happens
  const count = Object.keys(all).length;
  if (count > MAX_TOOLS) console.error(`${side} chat has ${count} tools; the AI accepts at most ${MAX_TOOLS}`);
  else if (count > MAX_TOOLS - 10) console.warn(`${side} chat has ${count} tools (the AI accepts at most ${MAX_TOOLS})`);
  return all;
}

const MAX_TOOLS = 128;

// ---------- Every labelled function as a chat tool ----------
// A plugin labels its functions for the chat in `chat`, keyed by action:
//   says     what it does, in a line, for the AI
//   fields   { name: 'what it is' }; the first word may give the kind:
//            'number …', 'yes/no …', 'list …' (of words), 'object …',
//            'file …' (the name of a file attached in the chat) or
//            'files …' (several such names)
//   perSide  instead of the above: { admin: {…}, lawyer: {…}, client: {…} }
//            when the same function does different things per side
//   need     the fields it can't do without
//   changes  true when it changes or sends something: the chat then shows
//            a Confirm card, and the function runs on Confirm through the
//            door, exactly as its button would (same checks, audit log)
// Functions that only read answer at once. Several changes can go on one
// card together (do_together), e.g. two clients' declarations at once.
const KINDS = { number: 'number', 'yes/no': 'boolean', list: 'array', object: 'object', file: 'file', files: 'files' };
const MAX_RESULT = 30000;

function fieldSchema(text) {
  const [first, ...rest] = String(text).split(' ');
  const kind = KINDS[first];
  const description = kind ? rest.join(' ') : String(text);
  if (!kind || kind === 'file') {
    return { type: 'string', description: kind === 'file' ? description + ' (the name of a file attached in this chat)' : description };
  }
  if (kind === 'files') return { type: 'array', items: { type: 'string' }, description: description + ' (files attached in this chat)' };
  if (kind === 'array') return { type: 'array', items: { type: 'string' }, description };
  return { type: kind, description };
}

const toolName = (action) => action.replace(/[^A-Za-z0-9_]/g, '_');

// A file attached in this chat (the newest of that name), for a function
function attached(ctx, name) {
  const files = [...(ctx.files || [])].reverse();
  const file = files.find((f) => f.name === name) || files.find((f) => f.name.toLowerCase() === String(name).toLowerCase());
  if (!file) throw Object.assign(new Error('FILE_NOT_ATTACHED'), { code: 'FILE_NOT_ATTACHED' });
  return { $chatFile: file.path, name: file.name, type: file.contentType };
}

// The tool's arguments → the function's data: attached files by name
function toData(label, args, ctx) {
  const data = {};
  for (const [key, value] of Object.entries(args || {})) {
    if (value === undefined || value === null || value === '') continue;
    const kind = String(label.fields?.[key] || '').split(' ')[0];
    if (kind === 'file') {
      data[key] = attached(ctx, value);
    } else if (kind === 'files') {
      data[key] = (Array.isArray(value) ? value : [value]).map((v) => attached(ctx, v));
    } else {
      data[key] = value;
    }
  }
  return data;
}

// What the card lists: one line per field given
const shown = (v) =>
  v?.$chatFile ? v.name : Array.isArray(v) ? v.map(shown).join(', ') : typeof v === 'object' ? JSON.stringify(v) : v;
const linesOf = (data) => Object.entries(data).map(([k, v]) => `${k}: ${shown(v)}`);

export function chatTools(plugins, ctx) {
  const side = ctx.side;
  const routes = actionsOf(plugins, side);
  const tools = {};
  const changing = {};
  for (const p of plugins) {
    if (!inPlay(p, ctx)) continue;
    for (const [action, given] of Object.entries(p.chat || {})) {
      // One label for every side, or perSide: { admin: {…}, lawyer: {…} }
      const label = given?.perSide ? given.perSide[side] : given;
      if (!label) continue;
      const route = routes[action];
      if (!route || (label.sides && !label.sides.includes(side))) continue;
      if (!ctx.caller?.signedIn && !route.guest && !route.public) continue;
      const name = toolName(action);
      const properties = Object.fromEntries(Object.entries(label.fields || {}).map(([k, v]) => [k, fieldSchema(v)]));
      const parameters = { type: 'object', properties, ...(label.need?.length ? { required: label.need } : {}) };
      if (label.changes) changing[name] = { action, label };
      tools[name] = {
        description: label.says + (label.changes ? ' Shows a Confirm card; nothing changes until they confirm.' : ''),
        parameters,
        run: async (c, args) => {
          try {
            const data = toData(label, args, c);
            if (label.changes) {
              return proposeAction(c, { action, data, title: label.says, lines: linesOf(data), danger: label.danger === true });
            }
            const run = typeof route === 'function' ? route : route.run;
            const result = await run(c.caller, data, c.env, {});
            const text = JSON.stringify(result ?? null);
            return text.length > MAX_RESULT ? { partial: true, result: text.slice(0, MAX_RESULT) } : result;
          } catch (err) {
            return { error: err.code || 'FAILED' };
          }
        },
      };
    }
  }
  if (Object.keys(changing).length) {
    tools.do_together = {
      description:
        'Several changes on ONE Confirm card, done one after another when they confirm (e.g. the tax and the ' +
        'declaration of two clients). steps: [{ tool, args }], each tool one of: ' +
        Object.keys(changing).join(', ') +
        '. Use it whenever the person asks for more than one change at once.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'What the card says will happen, in a few words' },
          steps: {
            type: 'array',
            items: {
              type: 'object',
              properties: { tool: { type: 'string' }, args: { type: 'object' } },
              required: ['tool', 'args'],
            },
          },
        },
        required: ['title', 'steps'],
      },
      run: async (c, args) => {
        try {
          const steps = [];
          const lines = [];
          for (const s of (args.steps || []).slice(0, 25)) {
            const known = changing[s.tool];
            if (!known) return { error: 'UNKNOWN_TOOL', tool: s.tool };
            const data = toData(known.label, s.args, c);
            steps.push({ action: known.action, data });
            lines.push(`${known.label.says} — ${linesOf(data).join(', ')}`);
          }
          if (!steps.length) return { error: 'NO_STEPS' };
          return proposeAction(c, { action: 'chat:together', data: { steps }, title: String(args.title || 'Several changes'), lines });
        } catch (err) {
          return { error: err.code || 'FAILED' };
        }
      },
    };
  }
  return tools;
}

// The instructions for one conversation: the door's own, then each
// plugin's text and the items meant for this side
export async function buildPrompt(plugins, ctx) {
  const door = await setting(ctx.side);
  const parts = [];

  const own = (door.instructions || [])
    .filter((i) => i.active !== false && i.text)
    .sort((a, b) => Number(a.order) - Number(b.order))
    .map((i) => `## ${i.title}\n${i.text}`);
  parts.push(...own);

  for (const p of plugins) {
    if (!inPlay(p, ctx)) continue;
    if (p.prompt) {
      const text = await p.prompt(ctx, p.record);
      if (text) parts.push(text);
    }
    const items = (p.record.items || []).filter(
      (i) => i.active !== false && (i.audience || []).includes(ctx.side) && i.text,
    );
    items.forEach((i) => parts.push(`## ${i.title}\n${i.text}`));
  }
  return parts.join('\n\n');
}
