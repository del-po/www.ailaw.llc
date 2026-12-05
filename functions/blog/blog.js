// ==========================================================
// Plugin: blog (client + admin)
// Client (public):  getPosts, getPost — published posts only; blog:view
//                   counts a view of an article (for Analytics)
// Admin:            blog:list, blog:get, blog:save, blog:cover, blog:delete —
//                   the admin blog editor (posts are written in Markdown);
//                   blog:preview shows the body as the site will
//                   Blog → Posts: blog:posts:list (every post, four tabs),
//                   blog:move (publish, schedule, to drafts, trash,
//                   restore — one post or many), blog:pin, blog:purge
//                   (delete for good, from Trash only), blog:report:get
// Comments (comments.js): website blog:comments, blog:comment,
//                   blog:comment:report; admin blog:comments:list, :move,
//                   :purge, :reply, :settings
// Categories (categories.js): website blog:categories; admin
//                   blog:categories:list, :save, :delete, :order
// Tags (tags.js): admin blog:tags:list, :save, :delete
// Writers (writers.js): website blog:writers; admin blog:writers:list,
//                   blog:writer:get, blog:writers:save, :remove
// Blog/{slug}: title, deck, body (Markdown), author, category, tags,
// featured, pinned, format ('html' from the editor; older posts, e.g. from
// the Wix import, 'markdown' until they are saved in the editor), cover (a
// Storage path) + coverUrl (its link, kept so
// lists don't look it up every time), status draft/scheduled/published/
// trashed, publishedAt; a trashed post keeps its status before
// (statusBefore) and when it was trashed (trashedAt). A scheduled post
// appears on its publishedAt time by itself: the public reads count it as
// published from then on.
// ==========================================================

import {
  ApiError,
  FieldValue,
  bucket,
  cleanText,
  db,
  formatDate,
  iso,
  now,
  slugify,
  toDate,
  today,
  colAt,
  docAt,
} from '../shared/app.js';
import { blogFolder, join, publicUrl, removeFolder, savePicture } from '../shared/files.js';
import { toHtml } from '../shared/markdown.js';
import { cleanHtml, textOf } from '../shared/rich-html.js';
import {
  addComment,
  adminComments,
  moveComments,
  postComments,
  purgeComments,
  replyAsAdmin,
  reportComment,
  saveCommentSettings,
} from './comments.js';
import { adminWriter, adminWriters, publicWriters, removeWriter, saveWriter } from './writers.js';
import { adminTags, deleteTags, saveTag } from './tags.js';
import { adminCategories, deleteCategories, orderCategories, publicCategories, saveCategory, slugOf } from './categories.js';
import { docs } from '../shared/records.js';

// What the editor can save; 'trashed' is set only by Move to trash
const STATUSES = ['draft', 'scheduled', 'published'];

// The cover's public link: kept on the post (coverUrl) for the cover it was
// made for (coverUrlOf), so a list of hundreds of posts doesn't look up
// every picture each time
async function coverLink(p) {
  if (!p.cover) return '';
  if (p.coverUrl && p.coverUrlOf === p.cover) return p.coverUrl;
  try {
    const url = await publicUrl(p.cover);
    await docAt('Blog/' + p.id).update({ coverUrl: url, coverUrlOf: p.cover });
    return url;
  } catch {
    return '';
  }
}

// Runs job on every item, a few at a time
async function inBatches(items, job, size = 25) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(job))));
  return out;
}

// A post's body as safe HTML: the editor's HTML, or older Markdown
const bodyHtml = (p) => (p.format === 'html' ? cleanHtml(p.body) : toHtml(String(p.body || '')));

// Pictures and videos the editor uploaded (Storage: BlogMedia), from a body
const MEDIA = 'Company/Website/BlogMedia/';
function mediaIn(body) {
  const found = new Set();
  for (const m of String(body || '').matchAll(/\/o\/(Company%2FWebsite%2FBlogMedia%2F[^?"'\s)]+)/g)) {
    try {
      const path = decodeURIComponent(m[1]);
      if (path.startsWith(MEDIA) && !path.includes('..')) found.add(path);
    } catch {
      // A broken address: nothing to remove
    }
  }
  return [...found];
}

async function toPost(p, withContent) {
  const text = p.format === 'html' ? textOf(p.body) : String(p.body || '').replace(/[#*_>`[\]()-]/g, ' ');
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const post = {
    slug: p.id,
    title: p.title || '',
    author: p.author || 'AI Law Editorial Team',
    date: formatDate(p.publishedAt || p.createdAt),
    category: p.category || 'Insights',
    deck: p.deck || '',
    image: await coverLink(p),
    featured: p.featured === true,
    tags: p.tags || [],
    readTimeMinutes: Math.max(1, Math.ceil(words / 210)),
    searchText: text.replace(/\s+/g, ' ').slice(0, 5000),
  };
  if (withContent) post.content = bodyHtml(p);
  return post;
}

// Published, or scheduled for a time that has come
const isLive = (p) =>
  p.status === 'published' || (p.status === 'scheduled' && !!toDate(p.publishedAt) && toDate(p.publishedAt) <= new Date());

async function posts() {
  const snap = await colAt('Blog').where('status', 'in', ['published', 'scheduled']).get();
  const live = docs(snap).filter(isLive);
  const pinned = new Set(live.filter((p) => p.pinned === true).map((p) => p.id));
  const list = await inBatches(live, (p) => toPost(p, false));
  // Pinned posts first, then the newest
  return list.sort(
    (a, b) =>
      Number(pinned.has(b.slug)) - Number(pinned.has(a.slug)) ||
      b.date.localeCompare(a.date) ||
      a.title.localeCompare(b.title),
  );
}

async function post(slug) {
  if (!/^[\p{L}\p{N}-]{1,120}$/u.test(String(slug || ''))) throw new ApiError('Invalid article slug.');
  const snap = await docAt('Blog/' + slug).get();
  if (!snap.exists || !isLive(snap.data())) throw new ApiError('Article not found.');
  return toPost({ id: snap.id, ...snap.data() }, true);
}

// ---------- Admin ----------

async function adminList() {
  return docs(await colAt('Blog').get())
    .map((p) => ({
      slug: p.id,
      title: p.title,
      category: p.category || '',
      featured: p.featured === true,
      status: p.status,
      publishedAt: iso(p.publishedAt),
      updatedAt: iso(p.updatedAt),
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// A post keeps its address (slug) once it exists; a new one gets one from
// its title (Georgian in Latin letters), with -2, -3… when it's taken
async function save(data) {
  let slug = slugify(data.slug || '');
  if (!slug) {
    const base = slugOf(data.title) || 'post';
    slug = base;
    for (let i = 2; (await docAt('Blog/' + slug).get()).exists; i++) slug = `${base}-${i}`;
  }
  const ref = docAt('Blog/' + slug);
  const snap = await ref.get();
  // Editing a post that's no longer there (deleted for good meanwhile)
  if (data.slug && !snap.exists) throw new ApiError('NOT_FOUND');
  const old = snap.data() || {};
  // Publish date of a published post: today or earlier, Tbilisi time
  let publishedDate = null;
  if (status0(data) === 'published' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(data.publishAt || ''))) {
    const d = new Date(data.publishAt + ':00+04:00');
    if (d <= new Date()) publishedDate = d;
  }
  const status = status0(data);
  // A scheduled post needs its time: "2026-12-05T09:00", Tbilisi time
  let scheduledAt = null;
  if (status === 'scheduled') {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(data.publishAt || ''))) throw new ApiError('PUBLISH_TIME_REQUIRED');
    scheduledAt = new Date(data.publishAt + ':00+04:00');
    if (scheduledAt <= new Date()) throw new ApiError('Pick a time in the future.');
  }
  const record = {
    slug,
    title: cleanText(data.title, 200),
    deck: cleanText(data.deck, 500),
    // The editor sends HTML (format 'html'); it is cleaned before it is kept
    body: data.format === 'html' ? cleanHtml(String(data.body || '').slice(0, 400000)) : String(data.body || '').slice(0, 200000),
    format: data.format === 'html' ? 'html' : 'markdown',
    author: cleanText(data.author || 'AI Law Editorial Team', 120),
    category: cleanText(data.category || '', 80),
    tags: (Array.isArray(data.tags) ? data.tags : String(data.tags || '').split(','))
      .map((t) => String(t).trim())
      .filter(Boolean),
    featured: data.featured === true,
    // A new cover the editor uploaded (BlogMedia), or none
    cover:
      typeof data.coverPath === 'string' && data.coverPath.startsWith(MEDIA) && !data.coverPath.includes('..')
        ? data.coverPath
        : data.removeCover
          ? ''
          : old.cover || '',
    status,
    publishedAt:
      status === 'scheduled'
        ? scheduledAt
        : status === 'published'
          ? publishedDate || (old.status !== 'scheduled' && old.publishedAt) || now()
          : old.status === 'scheduled'
            ? null
            : old.publishedAt || null,
    createdAt: old.createdAt || now(),
    updatedAt: now(),
  };
  // merge: what the editor doesn't edit stays (views, pinned, coverUrl…)
  await ref.set(record, { merge: true });
  return { slug, status };
}

const status0 = (data) => (STATUSES.includes(data.status) ? data.status : 'draft');

// Everything the editor needs for one post
async function adminGet(slug) {
  const snap = await docAt('Blog/' + slugify(slug)).get();
  if (!snap.exists) throw new ApiError('NOT_FOUND');
  const p = snap.data();
  return {
    slug: snap.id,
    title: p.title || '',
    deck: p.deck || '',
    // Always HTML for the editor: older Markdown posts are turned into it
    body: bodyHtml(p),
    format: p.format === 'html' ? 'html' : 'markdown',
    author: p.author || '',
    category: p.category || '',
    tags: (p.tags || []).join(', '),
    featured: p.featured === true,
    status: p.status || 'draft',
    cover: p.cover ? await publicUrl(p.cover) : '',
    publishedAt: iso(p.publishedAt),
    updatedAt: iso(p.updatedAt),
  };
}

async function saveCover(data) {
  const slug = slugify(data.slug);
  const ref = docAt('Blog/' + slug);
  if (!slug || !(await ref.get()).exists) throw new ApiError('SAVE_THE_POST_FIRST');
  const cover = await savePicture(join(blogFolder(slug), 'cover'), data.file);
  await ref.update({ cover, updatedAt: now() });
  return adminGet(slug);
}

// ---------- Blog → Posts ----------

// Every post with what the four tabs (Published, Scheduled, Drafts, Trash)
// show; the body isn't read, so hundreds of posts load quickly
const LIST_FIELDS = [
  'title', 'author', 'category', 'tags', 'featured', 'pinned', 'cover', 'coverUrl', 'coverUrlOf',
  'status', 'statusBefore', 'publishedAt', 'createdAt', 'updatedAt', 'trashedAt', 'views', 'likes', 'comments',
];

async function adminPosts() {
  const snap = await colAt('Blog').select(...LIST_FIELDS).get();
  const posts = await inBatches(docs(snap), async (p) => ({
    slug: p.id,
    title: p.title || p.id,
    author: p.author || '',
    category: p.category || '',
    tags: p.tags || [],
    pinned: p.pinned === true,
    image: await coverLink(p),
    // A scheduled post whose time has come is published
    status: p.status === 'scheduled' && isLive(p) ? 'published' : STATUSES.includes(p.status) || p.status === 'trashed' ? p.status : 'draft',
    statusBefore: p.statusBefore || '',
    publishedAt: iso(p.publishedAt),
    createdAt: iso(p.createdAt),
    updatedAt: iso(p.updatedAt),
    trashedAt: iso(p.trashedAt),
    views: Number(p.views) || 0,
    likes: Number(p.likes) || 0,
    comments: Number(p.comments) || 0,
  }));
  return { posts };
}

// The slugs of a request: one (slug) or many (slugs)
function slugsOf(data) {
  const list = Array.isArray(data.slugs) ? data.slugs : [data.slug];
  const clean = [...new Set(list.map((s) => String(s || '')).filter((s) => /^[\p{L}\p{N}-]{1,120}$/u.test(s)))];
  if (!clean.length) throw new ApiError('No post chosen.');
  if (clean.length > 1000) throw new ApiError('Too many posts at once.');
  return clean;
}

// to: published | scheduled (with publishAt, Tbilisi time) | draft |
// trashed | restore (back to the status it had before Trash)
async function changeStatus(data) {
  const to = String(data.to || '');
  if (!['published', 'scheduled', 'draft', 'trashed', 'restore'].includes(to)) throw new ApiError('Unknown status.');
  let scheduledAt = null;
  if (to === 'scheduled') {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(data.publishAt || ''))) throw new ApiError('PUBLISH_TIME_REQUIRED');
    scheduledAt = new Date(data.publishAt + ':00+04:00');
    if (scheduledAt <= new Date()) throw new ApiError('Pick a time in the future.');
  }
  const done = [];
  const skipped = [];
  for (const slug of slugsOf(data)) {
    const ref = docAt('Blog/' + slug);
    const snap = await ref.get();
    if (!snap.exists) {
      skipped.push(slug);
      continue;
    }
    const p = snap.data();
    const change = { updatedAt: now() };
    if (to === 'trashed') {
      if (p.status === 'trashed') {
        skipped.push(slug);
        continue;
      }
      change.status = 'trashed';
      change.statusBefore = p.status === 'scheduled' && isLive(p) ? 'published' : p.status || 'draft';
      change.trashedAt = now();
    } else if (to === 'restore') {
      if (p.status !== 'trashed') {
        skipped.push(slug);
        continue;
      }
      change.status = STATUSES.includes(p.statusBefore) ? p.statusBefore : 'draft';
      change.statusBefore = FieldValue.delete();
      change.trashedAt = FieldValue.delete();
    } else if (to === 'published') {
      change.status = 'published';
      // A post published before keeps its date; a draft or a scheduled
      // post is published now
      change.publishedAt = (p.status !== 'scheduled' && p.publishedAt) || now();
    } else if (to === 'scheduled') {
      change.status = 'scheduled';
      change.publishedAt = scheduledAt;
    } else {
      change.status = 'draft';
      // A scheduled post loses its time; a published one keeps its date
      if (p.status === 'scheduled') change.publishedAt = null;
    }
    if (to !== 'trashed' && to !== 'restore') {
      change.statusBefore = FieldValue.delete();
      change.trashedAt = FieldValue.delete();
    }
    await ref.update(change);
    done.push(slug);
  }
  return { done, skipped };
}

async function pin(data) {
  const [slug] = slugsOf(data);
  const ref = docAt('Blog/' + slug);
  if (!(await ref.get()).exists) throw new ApiError('NOT_FOUND');
  await ref.update({ pinned: data.pinned === true, updatedAt: now() });
  return { slug, pinned: data.pinned === true };
}

// Delete for good: only posts in Trash — the post, its views and its
// folder (cover and pictures)
async function purge(data) {
  const done = [];
  const skipped = [];
  for (const slug of slugsOf(data)) {
    const ref = docAt('Blog/' + slug);
    const snap = await ref.get();
    if (!snap.exists || snap.data().status !== 'trashed') {
      skipped.push(slug);
      continue;
    }
    await removeFolder(blogFolder(slug)).catch(() => undefined);
    // The pictures and videos added in the editor
    const media = mediaIn(snap.data().body);
    if (String(snap.data().cover || '').startsWith(MEDIA)) media.push(snap.data().cover);
    await Promise.all(media.map((path) => bucket().file(path).delete().catch(() => undefined)));
    // Its comments go with it
    const notes = await colAt('BlogComments').where('slug', '==', slug).get();
    await Promise.all(notes.docs.map((d) => d.ref.delete()));
    await db.recursiveDelete(ref);
    done.push(slug);
  }
  return { done, skipped };
}

// One post's figures: totals, and views per day for the last 30 days
async function report(data) {
  const [slug] = slugsOf(data);
  const ref = docAt('Blog/' + slug);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError('NOT_FOUND');
  const p = snap.data();
  const days = [];
  for (let i = 29; i >= 0; i--) days.push(formatDate(new Date(Date.now() - i * 86400000)));
  const counts = Object.fromEntries(docs(await ref.collection('Views').get()).map((v) => [v.id, Number(v.count) || 0]));
  return {
    slug,
    title: p.title || slug,
    publishedAt: iso(p.publishedAt),
    views: Number(p.views) || 0,
    likes: Number(p.likes) || 0,
    comments: Number(p.comments) || 0,
    days: days.map((day) => ({ day, views: counts[day] || 0 })),
  };
}

// ---------- Views ----------

// One view of a live article: its running total (Blog/{slug}.views) and the
// day's count (Blog/{slug}/Views/{yyyy-MM-dd}) for the trend in Analytics.
// The website counts an article once per visit.
async function countView(data) {
  const slug = String(data.slug || '');
  if (!/^[\p{L}\p{N}-]{1,120}$/u.test(slug)) throw new ApiError('Invalid article slug.');
  const ref = docAt('Blog/' + slug);
  const snap = await ref.get();
  if (!snap.exists || !isLive(snap.data())) throw new ApiError('Article not found.');
  const batch = db.batch();
  batch.update(ref, { views: FieldValue.increment(1) });
  batch.set(ref.collection('Views').doc(today()), { count: FieldValue.increment(1) }, { merge: true });
  await batch.commit();
  return { counted: true };
}

export default {
  id: 'blog',
  // Functions the chat may use as tools (doors/loader.js: chatTools)
  chat: {
    getPosts: { says: 'The published blog articles' },
    getPost: { says: 'One published article in full', fields: { slug: "the article's id" }, need: ['slug'] },
    'blog:preview': { says: 'How a text in Markdown will look on the site', fields: { body: 'the text' }, need: ['body'] },
  },
  sides: ['client', 'admin'],
  actions: {
    client: {
      getPosts: { public: true, run: () => posts() },
      getPost: { public: true, run: (_, data) => post(data.slug) },
      'blog:view': { public: true, run: (_, data) => countView(data) },
      // Comments: anyone reads them; a client login writes and reports
      'blog:categories': { public: true, run: () => publicCategories() },
      'blog:writers': { public: true, run: () => publicWriters() },
      'blog:comments': { public: true, run: (_, data) => postComments(data, isLive) },
      'blog:comment': (caller, data) => addComment(caller, data, isLive),
      'blog:comment:report': (caller, data) => reportComment(caller, data),
    },
    admin: {
      'blog:list': () => adminList(),
      'blog:get': (caller, data) => adminGet(data.slug),
      'blog:save': (caller, data) => save(data),
      'blog:cover': (caller, data) => saveCover(data),
      'blog:preview': (caller, data) => ({
        html: bodyHtml({ format: data.format === 'html' ? 'html' : 'markdown', body: String(data.body || '').slice(0, 400000) }),
      }),
      'blog:posts:list': () => adminPosts(),
      'blog:comments:list': () => adminComments(),
      'blog:categories:list': () => adminCategories(),
      'blog:tags:list': () => adminTags(),
      'blog:writers:list': () => adminWriters(),
      'blog:writer:get': (caller, data) => adminWriter(data),
      'blog:writers:save': (caller, data) => saveWriter(data),
      'blog:writers:remove': (caller, data) => removeWriter(data),
      'blog:tags:save': (caller, data) => saveTag(data),
      'blog:tags:delete': (caller, data) => deleteTags(data),
      'blog:categories:save': (caller, data) => saveCategory(data),
      'blog:categories:delete': (caller, data) => deleteCategories(data),
      'blog:categories:order': (caller, data) => orderCategories(data),
      'blog:comments:move': (caller, data) => moveComments(data),
      'blog:comments:purge': (caller, data) => purgeComments(data),
      'blog:comments:reply': (caller, data) => replyAsAdmin(caller, data),
      'blog:comments:settings': (caller, data) => saveCommentSettings(data),
      'blog:move': (caller, data) => changeStatus(data),
      'blog:pin': (caller, data) => pin(data),
      'blog:purge': (caller, data) => purge(data),
      'blog:report:get': (caller, data) => report(data),
      'blog:delete': async (caller, data) => {
        await docAt('Blog/' + slugify(data.slug)).delete();
        return { deleted: true };
      },
    },
  },
};
