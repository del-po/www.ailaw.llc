// ==========================================================
// One-off: moves every client's files to the single Clients folder
//   clients/users/ID-… - Name          → Clients/ID-…_Name
//   clients/verified/ID-… - Name       → Clients/ID-…_Name
//   clients/guests/yyyy/<date> - <service> - ID-… - Name
//                                      → Clients/ID-…_Name/yyyy/<date> - <service>
// Clients without a folder (guests) get one. Every path stored anywhere in
// Firestore (orders, their items/steps/assignments, declarations months,
// notifications…) is rewritten to the new place.
//
// Dry run (shows what would happen):  node scripts/migrate-client-folders.mjs
// Do it:                              node scripts/migrate-client-folders.mjs --apply
// Needs: gcloud auth application-default login (as the project owner) and
//   FIREBASE_CONFIG='{"projectId":"website-ai-law","storageBucket":"website-ai-law.firebasestorage.app"}'
// ==========================================================

import { bucket, db, now } from '../core/app.js';
import { clientFolder, join, makeFolder, moveFolder } from '../core/files.js';
import { rewritePaths } from '../plugins/accounts/index.js';

const APPLY = process.argv.includes('--apply');
const say = (...a) => console.log(APPLY ? '' : '[dry run]', ...a);

// ---------- 1. Work out where everything goes ----------

const clients = (await db.collection('Clients').get()).docs.filter((d) => !d.id.startsWith('_'));
const moves = []; // { from, to } folder prefixes, most specific first

for (const doc of clients) {
  const c = doc.data();
  const target = clientFolder(doc.id, c.displayName || [c.firstName, c.lastName].join(' '));
  const old = c.folder && !c.folder.startsWith('drive:') ? c.folder : '';
  if (old && old !== target) moves.push({ from: old, to: target, client: doc.id });
  if (!old) moves.push({ from: '', to: target, client: doc.id }); // new folder only
}

// Guest order folders: their own folder under clients/guests → inside the client
const orders = (await db.collection('Orders').get()).docs.filter((d) => !d.id.startsWith('_'));
for (const doc of orders) {
  const o = doc.data();
  if (!o.folder?.startsWith('clients/guests/')) continue;
  const parts = o.folder.split('/'); // clients, guests, yyyy, "<stamp> - <service> - ID-… - Name"
  const year = parts[2];
  const name = parts[3];
  const cut = name.indexOf(' - ' + o.clientId);
  const short = cut > 0 ? name.slice(0, cut) : name;
  const client = clients.find((d) => d.id === o.clientId);
  if (!client) {
    console.log('!! order', doc.id, 'has no client record', o.clientId, '— left alone');
    continue;
  }
  const c = client.data();
  const base = clientFolder(client.id, c.displayName || [c.firstName, c.lastName].join(' '));
  moves.unshift({ from: o.folder, to: join(base, year, short), order: doc.id });
}

for (const m of moves) say(m.from ? `move  ${m.from}\n   →  ${m.to}` : `new   ${m.to}  (client ${m.client})`);

// ---------- 2. Storage ----------

for (const m of moves) {
  if (!APPLY) continue;
  if (m.from) await moveFolder(m.from, m.to);
  else await makeFolder(m.to);
}

// Declarations clients need their SmallBusinessDeclarations folder
const declarations = (await db.collection('ServiceTools/SmallBusinessDeclarations/Clients').get()).docs;
for (const d of declarations) {
  const clientId = d.data().clientId;
  const m = moves.find((x) => x.client === clientId);
  const c = clients.find((x) => x.id === clientId)?.data();
  const base = m?.to || c?.folder;
  if (!base) continue;
  say(`ensure ${base}/SmallBusinessDeclarations`);
  if (APPLY) await makeFolder(join(base, 'SmallBusinessDeclarations'));
}

// ---------- 3. Firestore: every stored path, everywhere ----------

const pathMoves = moves.filter((m) => m.from);
const swap = (value) => pathMoves.reduce((v, m) => rewritePaths(v, m.from, m.to), value);

async function walk(collection) {
  for (const doc of (await collection.get()).docs) {
    const data = doc.data();
    const changes = {};
    for (const [key, value] of Object.entries(data)) {
      const next = swap(value);
      if (JSON.stringify(next) !== JSON.stringify(value)) changes[key] = next;
    }
    // Clients that had no folder get theirs
    if (collection.path === 'Clients') {
      const m = moves.find((x) => x.client === doc.id);
      if (m && data.folder !== m.to) changes.folder = m.to;
    }
    if (Object.keys(changes).length) {
      say('update', doc.ref.path, Object.keys(changes).join(', '));
      if (APPLY) await doc.ref.update({ ...changes, ...(data.updatedAt !== undefined ? { updatedAt: now() } : {}) });
    }
    for (const sub of await doc.ref.listCollections()) await walk(sub);
  }
}
for (const top of await db.listCollections()) await walk(top);

// ---------- 4. Anything left under the old clients/ ----------

if (!APPLY) {
  console.log('\nDry run finished. Nothing was changed.');
} else {
  const [left] = await bucket().getFiles({ prefix: 'clients/' });
  const leftover = left.filter((f) => !f.name.endsWith('/.keep'));
  if (leftover.length === 0) for (const f of left) await f.delete();
  console.log(
    leftover.length
      ? `\n${leftover.length} file(s) still under clients/ (not moved):\n` + leftover.map((f) => '  ' + f.name).join('\n')
      : '\nDone: nothing left under clients/.',
  );
}
