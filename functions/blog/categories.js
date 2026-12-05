// ==========================================================
// Blog categories (used by blog.js, which lists them as its actions)
// Admin: Blog → Categories — the list with each category's post count,
// create and edit (name, description, picture, URL slug), delete, and the
// order they show in (dragged by the handle).
//
// Company/Website/BlogCategories/{id}: name, slug, description, image (a
// Storage path) + imageUrl (its link), order, createdAt, updatedAt.
// Its picture: Storage Company/Website/BlogCategories/{id}/.
// A post names its category by name (Blog/{slug}.category): renaming a
// category renames it on its posts; deleting one leaves its posts without
// a category. Categories posts use that aren't in the list yet (e.g. from
// the Wix import) are added to it when the list is opened.
// ==========================================================

import { ApiError, cleanText, colAt, db, iso, now, slugify } from '../shared/app.js';
import { publicUrl, removeFolder, savePicture } from '../shared/files.js';
import { docs } from '../shared/records.js';

const ROOT = 'Company/Website/BlogCategories';
const MAX_NAME = 60;
const MAX_TEXT = 500;

const categories = () => colAt('BlogCategories');

// A picture uploaded for the blog (Storage: BlogMedia) — e.g. by the admin chat
export const isMediaPath = (path) =>
  typeof path === 'string' && path.startsWith('Company/Website/BlogMedia/') && !path.includes('..');

// Georgian → Latin, so every category gets a usable address
const KA = {
  ა: 'a', ბ: 'b', გ: 'g', დ: 'd', ე: 'e', ვ: 'v', ზ: 'z', თ: 't', ი: 'i', კ: 'k', ლ: 'l', მ: 'm', ნ: 'n',
  ო: 'o', პ: 'p', ჟ: 'zh', რ: 'r', ს: 's', ტ: 't', უ: 'u', ფ: 'p', ქ: 'k', ღ: 'gh', ყ: 'q', შ: 'sh',
  ჩ: 'ch', ც: 'ts', ძ: 'dz', წ: 'ts', ჭ: 'ch', ხ: 'kh', ჯ: 'j', ჰ: 'h',
};
export const slugOf = (text) => slugify([...String(text)].map((c) => KA[c] ?? c).join('')).slice(0, 80);

// Posts per category name, Trash not counted
async function postCounts() {
  const snap = await colAt('Blog').select('category', 'status').get();
  const counts = {};
  let total = 0;
  for (const d of snap.docs) {
    const p = d.data();
    if (p.status === 'trashed') continue;
    total++;
    const name = String(p.category || '').trim();
    if (name) counts[name] = (counts[name] || 0) + 1;
  }
  return { counts, total };
}

// Updates every post with this category name (in batches of 400)
async function renameOnPosts(from, to) {
  const snap = await colAt('Blog').where('category', '==', from).get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    for (const d of snap.docs.slice(i, i + 400)) batch.update(d.ref, { category: to, updatedAt: now() });
    await batch.commit();
  }
  return snap.size;
}

export async function adminCategories() {
  let list = docs(await categories().get());
  const { counts, total } = await postCounts();

  // Names posts use that the list doesn't have yet
  const known = new Set(list.map((c) => c.name.toLowerCase()));
  const missing = Object.keys(counts).filter((n) => !known.has(n.toLowerCase()));
  if (missing.length) {
    const used = new Set(list.map((c) => c.slug));
    let order = list.reduce((m, c) => Math.max(m, Number(c.order) || 0), 0);
    for (const name of missing.sort((a, b) => a.localeCompare(b))) {
      let slug = slugOf(name) || 'category';
      for (let i = 2; used.has(slug); i++) slug = `${slugOf(name) || 'category'}-${i}`;
      used.add(slug);
      await categories().add({ name, slug, description: '', image: '', imageUrl: '', order: ++order, createdAt: now(), updatedAt: now() });
    }
    list = docs(await categories().get());
  }

  return {
    total,
    categories: list
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || a.name.localeCompare(b.name))
      .map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug || '',
        description: c.description || '',
        image: c.imageUrl || '',
        posts: counts[c.name] || 0,
        updatedAt: iso(c.updatedAt),
      })),
  };
}

// Create (no id) or edit. data: name, description, urlSlug, image (an
// upload, optional), removeImage
export async function saveCategory(data) {
  const name = cleanText(data.name, MAX_NAME);
  if (!name) throw new ApiError('Give the category a name.');
  const description = String(data.description || '').trim().slice(0, MAX_TEXT);
  const slug = slugOf(data.urlSlug || name);
  if (!slug) throw new ApiError('The URL slug needs letters or numbers.');

  const all = docs(await categories().get());
  const id = data.id ? String(data.id) : '';
  const old = id ? all.find((c) => c.id === id) : null;
  if (id && !old) throw new ApiError('NOT_FOUND');
  const others = all.filter((c) => c.id !== id);
  if (others.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new ApiError('A category with this name already exists.');
  if (others.some((c) => c.slug === slug)) throw new ApiError('Another category already uses this URL slug.');

  const ref = id ? categories().doc(id) : categories().doc();
  const record = { name, slug, description, updatedAt: now() };
  if (!old) {
    Object.assign(record, {
      image: '',
      imageUrl: '',
      order: all.reduce((m, c) => Math.max(m, Number(c.order) || 0), 0) + 1,
      createdAt: now(),
    });
  }
  if (data.image) {
    const path = await savePicture(`${ROOT}/${ref.id}/image`, data.image);
    Object.assign(record, { image: path, imageUrl: await publicUrl(path) });
  } else if (isMediaPath(data.imagePath)) {
    // A picture already uploaded (the admin chat's attachments)
    Object.assign(record, { image: data.imagePath, imageUrl: await publicUrl(data.imagePath) });
  } else if (data.removeImage) {
    Object.assign(record, { image: '', imageUrl: '' });
  }
  await ref.set(record, { merge: true });

  // Renamed: its posts follow
  let renamed = 0;
  if (old && old.name !== name) renamed = await renameOnPosts(old.name, name);
  return { id: ref.id, renamed };
}

// Its posts stay, without a category
export async function deleteCategories(data) {
  const ids = (Array.isArray(data.ids) ? data.ids : [data.id]).map(String).filter(Boolean);
  if (!ids.length) throw new ApiError('No category chosen.');
  const done = [];
  for (const id of ids) {
    const ref = categories().doc(id);
    const snap = await ref.get();
    if (!snap.exists) continue;
    await renameOnPosts(snap.data().name, '');
    await removeFolder(`${ROOT}/${id}`).catch(() => undefined);
    await ref.delete();
    done.push(id);
  }
  return { done, skipped: ids.filter((id) => !done.includes(id)) };
}

// The order dragged in the list: ids top to bottom
export async function orderCategories(data) {
  const ids = (Array.isArray(data.ids) ? data.ids : []).map(String);
  const batch = db.batch();
  ids.forEach((id, i) => batch.update(categories().doc(id), { order: i + 1 }));
  await batch.commit();
  return { ordered: ids.length };
}

// For the website: the categories in their order
export async function publicCategories() {
  return docs(await categories().get())
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
    .map((c) => ({ name: c.name, slug: c.slug, description: c.description || '', image: c.imageUrl || '' }));
}
