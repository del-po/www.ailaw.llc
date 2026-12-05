// ==========================================================
// Blog tags (used by blog.js, which lists them as its actions)
// Admin: Blog → Tags — the list with each tag's post count, create and
// edit (name, URL slug), delete.
//
// Company/Website/BlogTags/{id}: name, slug, createdAt, updatedAt.
// A post lists its tags by name (Blog/{slug}.tags): renaming a tag renames
// it on its posts; deleting one takes it off them. Tags posts use that
// aren't in the list yet (e.g. from the Wix import) are added to it when
// the list is opened.
// ==========================================================

import { ApiError, cleanText, colAt, db, iso, now } from '../shared/app.js';
import { docs } from '../shared/records.js';
import { slugOf } from './categories.js';

const MAX_NAME = 100;

const tags = () => colAt('BlogTags');

// Posts per tag name, Trash not counted
async function postCounts() {
  const snap = await colAt('Blog').select('tags', 'status').get();
  const counts = {};
  for (const d of snap.docs) {
    const p = d.data();
    if (p.status === 'trashed') continue;
    for (const t of new Set((p.tags || []).map((x) => String(x).trim()).filter(Boolean))) counts[t] = (counts[t] || 0) + 1;
  }
  return counts;
}

// Every post with this tag: `to` in its place, or taken off when to is ''
async function retagPosts(from, to) {
  const snap = await colAt('Blog').where('tags', 'array-contains', from).get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    for (const d of snap.docs.slice(i, i + 400)) {
      const list = (d.data().tags || []).map((t) => (t === from ? to : t)).filter(Boolean);
      batch.update(d.ref, { tags: [...new Set(list)], updatedAt: now() });
    }
    await batch.commit();
  }
  return snap.size;
}

export async function adminTags() {
  let list = docs(await tags().get());
  const counts = await postCounts();

  // Names posts use that the list doesn't have yet
  const known = new Set(list.map((t) => t.name.toLowerCase()));
  const missing = Object.keys(counts).filter((n) => !known.has(n.toLowerCase()));
  if (missing.length) {
    const used = new Set(list.map((t) => t.slug));
    for (let i = 0; i < missing.length; i += 400) {
      const batch = db.batch();
      for (const name of missing.slice(i, i + 400)) {
        const base = slugOf(name) || 'tag';
        let slug = base;
        for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
        used.add(slug);
        known.add(name.toLowerCase());
        batch.set(tags().doc(), { name, slug, createdAt: now(), updatedAt: now() });
      }
      await batch.commit();
    }
    list = docs(await tags().get());
  }

  return {
    tags: list
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t) => ({ id: t.id, name: t.name, slug: t.slug || '', posts: counts[t.name] || 0, updatedAt: iso(t.updatedAt) })),
  };
}

// Create (no id) or edit: name, urlSlug
export async function saveTag(data) {
  const name = cleanText(data.name, MAX_NAME);
  if (!name) throw new ApiError('Give the tag a name.');
  if (name.includes(',')) throw new ApiError('A tag name can’t contain a comma.');
  const slug = slugOf(data.urlSlug || name);
  if (!slug) throw new ApiError('The URL slug needs letters or numbers.');

  const all = docs(await tags().get());
  const id = data.id ? String(data.id) : '';
  const old = id ? all.find((t) => t.id === id) : null;
  if (id && !old) throw new ApiError('NOT_FOUND');
  const others = all.filter((t) => t.id !== id);
  if (others.some((t) => t.name.toLowerCase() === name.toLowerCase())) throw new ApiError('A tag with this name already exists.');
  if (others.some((t) => t.slug === slug)) throw new ApiError('Another tag already uses this URL slug.');

  const ref = id ? tags().doc(id) : tags().doc();
  await ref.set({ name, slug, updatedAt: now(), ...(old ? {} : { createdAt: now() }) }, { merge: true });

  let renamed = 0;
  if (old && old.name !== name) renamed = await retagPosts(old.name, name);
  return { id: ref.id, renamed };
}

// Taken off their posts too
export async function deleteTags(data) {
  const ids = (Array.isArray(data.ids) ? data.ids : [data.id]).map(String).filter(Boolean);
  if (!ids.length) throw new ApiError('No tag chosen.');
  const done = [];
  for (const id of ids) {
    const ref = tags().doc(id);
    const snap = await ref.get();
    if (!snap.exists) continue;
    await retagPosts(snap.data().name, '');
    await ref.delete();
    done.push(id);
  }
  return { done, skipped: ids.filter((id) => !done.includes(id)) };
}
