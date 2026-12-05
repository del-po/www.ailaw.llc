// ==========================================================
// Blog writers (used by blog.js, which lists them as its actions)
// Admin: Blog → Writers — the list with each writer's post count, the
// writer's profile (create / edit), and Remove, which moves their posts
// to another writer. Website: the writers' public profiles.
//
// Company/Website/BlogWriters/{id}: name, slug (their profile's address),
// title, role (owner / writer / guest), photo + photoUrl, cover + coverUrl
// (Storage paths and their links), firstName, lastName, phone, email,
// show { firstName, lastName, phone, email } (which of these the public
// profile shows), about, createdAt, updatedAt.
// Pictures: Storage Company/Website/BlogWriters/{id}/.
// A post names its writer by name (Blog/{slug}.author): renaming a writer
// renames them on their posts. Writers posts use that aren't in the list
// yet are added to it when the list is opened.
// ==========================================================

import { ApiError, cleanText, colAt, db, iso, now } from '../shared/app.js';
import { publicUrl, removeFolder, savePicture } from '../shared/files.js';
import { docs } from '../shared/records.js';
import { isMediaPath, slugOf } from './categories.js';

const ROOT = 'Company/Website/BlogWriters';
const ROLES = ['owner', 'writer', 'guest'];
const EXTRA = ['firstName', 'lastName', 'phone', 'email'];

const writers = () => colAt('BlogWriters');

// Posts per writer name, Trash not counted
async function postCounts() {
  const snap = await colAt('Blog').select('author', 'status').get();
  const counts = {};
  for (const d of snap.docs) {
    const p = d.data();
    if (p.status === 'trashed') continue;
    const name = String(p.author || '').trim();
    if (name) counts[name] = (counts[name] || 0) + 1;
  }
  return counts;
}

// Every post (Trash included) by this writer → the other name
async function reassignPosts(from, to) {
  const snap = await colAt('Blog').where('author', '==', from).get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    for (const d of snap.docs.slice(i, i + 400)) batch.update(d.ref, { author: to, updatedAt: now() });
    await batch.commit();
  }
  return snap.size;
}

const toRow = (w, counts) => ({
  id: w.id,
  name: w.name,
  slug: w.slug || '',
  title: w.title || '',
  role: ROLES.includes(w.role) ? w.role : 'writer',
  photo: w.photoUrl || '',
  posts: counts[w.name] || 0,
});

export async function adminWriters() {
  let list = docs(await writers().get());
  const counts = await postCounts();

  const known = new Set(list.map((w) => w.name.toLowerCase()));
  const missing = Object.keys(counts).filter((n) => !known.has(n.toLowerCase()));
  if (missing.length) {
    const used = new Set(list.map((w) => w.slug));
    for (const name of missing) {
      const base = slugOf(name) || 'writer';
      let slug = base;
      for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
      used.add(slug);
      await writers().add(blank(name, slug));
    }
    list = docs(await writers().get());
  }

  const rank = { owner: 0, writer: 1, guest: 2 };
  return {
    writers: list
      .map((w) => toRow(w, counts))
      .sort((a, b) => rank[a.role] - rank[b.role] || b.posts - a.posts || a.name.localeCompare(b.name)),
  };
}

function blank(name, slug) {
  return {
    name,
    slug,
    title: '',
    role: 'writer',
    photo: '',
    photoUrl: '',
    cover: '',
    coverUrl: '',
    firstName: '',
    lastName: '',
    phone: '',
    email: '',
    show: { firstName: false, lastName: false, phone: false, email: false },
    about: '',
    createdAt: now(),
    updatedAt: now(),
  };
}

// One writer's whole profile, for the edit page
export async function adminWriter(data) {
  const snap = await writers().doc(String(data.id || '')).get();
  if (!snap.exists) throw new ApiError('NOT_FOUND');
  const w = { id: snap.id, ...snap.data() };
  const counts = await postCounts();
  return {
    ...toRow(w, counts),
    cover: w.coverUrl || '',
    firstName: w.firstName || '',
    lastName: w.lastName || '',
    phone: w.phone || '',
    email: w.email || '',
    show: { firstName: false, lastName: false, phone: false, email: false, ...(w.show || {}) },
    about: w.about || '',
    updatedAt: iso(w.updatedAt),
  };
}

// Create (no id) or edit. Pictures: photo / cover (uploads, optional), or
// photoPath / coverPath (already in BlogMedia), removePhoto / removeCover
export async function saveWriter(data) {
  const name = cleanText(data.name, 80);
  if (!name) throw new ApiError('Give the writer a name.');
  const slug = slugOf(data.urlSlug || name);
  if (!slug) throw new ApiError('The profile link needs letters or numbers.');

  const all = docs(await writers().get());
  const id = data.id ? String(data.id) : '';
  const old = id ? all.find((w) => w.id === id) : null;
  if (id && !old) throw new ApiError('NOT_FOUND');
  const others = all.filter((w) => w.id !== id);
  if (others.some((w) => w.name.toLowerCase() === name.toLowerCase())) throw new ApiError('A writer with this name already exists.');
  if (others.some((w) => w.slug === slug)) throw new ApiError('Another writer already uses this profile link.');
  const email = String(data.email || '').trim().slice(0, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError('That email address doesn’t look right.');

  const ref = id ? writers().doc(id) : writers().doc();
  const show = {};
  for (const k of EXTRA) show[k] = data.show?.[k] === true;
  const record = {
    ...(old ? {} : blank(name, slug)),
    name,
    slug,
    title: cleanText(data.title, 120),
    role: ROLES.includes(data.role) ? data.role : 'writer',
    firstName: cleanText(data.firstName, 60),
    lastName: cleanText(data.lastName, 60),
    phone: cleanText(data.phone, 40),
    email,
    show,
    about: String(data.about || '').trim().slice(0, 3000),
    updatedAt: now(),
  };
  for (const kind of ['photo', 'cover']) {
    const cap = kind[0].toUpperCase() + kind.slice(1);
    if (data[kind]) {
      const path = await savePicture(`${ROOT}/${ref.id}/${kind}`, data[kind]);
      Object.assign(record, { [kind]: path, [kind + 'Url']: await publicUrl(path) });
    } else if (isMediaPath(data[kind + 'Path'])) {
      // A picture already uploaded (the admin chat's attachments)
      Object.assign(record, { [kind]: data[kind + 'Path'], [kind + 'Url']: await publicUrl(data[kind + 'Path']) });
    } else if (data['remove' + cap]) {
      Object.assign(record, { [kind]: '', [kind + 'Url']: '' });
    }
  }
  await ref.set(record, { merge: true });

  let renamed = 0;
  if (old && old.name !== name) renamed = await reassignPosts(old.name, name);
  return { id: ref.id, renamed };
}

// Their posts move to another writer (moveTo: that writer's id) first
export async function removeWriter(data) {
  const ref = writers().doc(String(data.id || ''));
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError('NOT_FOUND');
  const name = snap.data().name;
  let moved = 0;
  const has = (await colAt('Blog').where('author', '==', name).limit(1).get()).size > 0;
  if (has) {
    const target = data.moveTo ? await writers().doc(String(data.moveTo)).get() : null;
    if (!target?.exists || target.id === ref.id) throw new ApiError('Choose who their posts go to.');
    moved = await reassignPosts(name, target.data().name);
  }
  await removeFolder(`${ROOT}/${ref.id}`).catch(() => undefined);
  await ref.delete();
  return { removed: ref.id, moved };
}

// For the website: what each writer's public profile shows
export async function publicWriters() {
  return docs(await writers().get()).map((w) => {
    const show = w.show || {};
    const extra = Object.fromEntries(EXTRA.filter((k) => show[k] && w[k]).map((k) => [k, w[k]]));
    return { name: w.name, slug: w.slug, title: w.title || '', photo: w.photoUrl || '', cover: w.coverUrl || '', about: w.about || '', ...extra };
  });
}
