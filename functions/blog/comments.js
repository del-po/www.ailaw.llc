// ==========================================================
// Blog comments (used by blog.js, which lists them as its actions)
// Website (signed-in clients): read a post's comments, write one or reply
// to one, report one. Admin: Blog → Comments — the four tabs (Published,
// Pending, Reported, Trash), approve, keep (clear reports), trash,
// restore, delete for good, reply as AI Law, and the approval setting.
//
// Company/Website/BlogComments/{id}: slug (the post), parentId ('' for a
// comment, the comment's id for a reply; replies go one level deep), text,
// authorUid, authorName, clientId, byAdmin, status published / pending /
// trashed, statusBefore + trashedAt (in Trash), reports + reportedBy
// (who reported it, once each), createdAt, updatedAt.
// Blog/{slug}.comments counts the post's comments the website shows.
// Settings/blog.approveComments: new comments wait in Pending until
// approved (admin replies never wait).
// ==========================================================

import { ApiError, FieldValue, cleanText, colAt, docAt, iso, now, toDate } from '../shared/app.js';
import { docs } from '../shared/records.js';

const MAX_TEXT = 2000;
// One person: at most this many comments in 10 minutes
const BURST = 5;

const comments = () => colAt('BlogComments');

async function settings() {
  const snap = await docAt('Settings/blog').get();
  return { approveComments: snap.exists && snap.data().approveComments === true };
}

// A post's comments as the website shows them: published, with replies
// only under published comments
function visible(list) {
  const shown = list.filter((c) => c.status === 'published');
  const top = new Set(shown.filter((c) => !c.parentId).map((c) => c.id));
  return shown.filter((c) => !c.parentId || top.has(c.parentId));
}

// Keeps Blog/{slug}.comments equal to what the website shows
async function recount(slug) {
  const list = docs(await comments().where('slug', '==', slug).get());
  await docAt('Blog/' + slug)
    .update({ comments: visible(list).length })
    .catch(() => undefined);
}

const cleanComment = (text) => {
  const clean = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT);
  if (!clean) throw new ApiError('Write something first.');
  return clean;
};

const forSite = (c) => ({
  id: c.id,
  parentId: c.parentId || '',
  authorName: c.byAdmin ? 'AI Law' : c.authorName || 'Reader',
  byAdmin: c.byAdmin === true,
  text: c.text,
  createdAt: iso(c.createdAt),
});

// ---------- Website ----------

// isLive: blog.js's test that a post is on the site now
export async function postComments(data, isLive) {
  const slug = String(data.slug || '');
  const post = await docAt('Blog/' + slug).get();
  if (!post.exists || !isLive(post.data())) throw new ApiError('Article not found.');
  const list = visible(docs(await comments().where('slug', '==', slug).get()));
  return list.sort((a, b) => (toDate(a.createdAt) || 0) - (toDate(b.createdAt) || 0)).map(forSite);
}

export async function addComment(caller, data, isLive) {
  const slug = String(data.slug || '');
  const post = await docAt('Blog/' + slug).get();
  if (!post.exists || !isLive(post.data())) throw new ApiError('Article not found.');
  const text = cleanComment(data.text);

  // A reply goes under the comment it answers (one level deep)
  let parentId = '';
  if (data.parentId) {
    const parent = await comments().doc(String(data.parentId)).get();
    if (!parent.exists || parent.data().slug !== slug || parent.data().status !== 'published') {
      throw new ApiError('That comment is no longer there.');
    }
    parentId = parent.data().parentId || parent.id;
  }

  const recent = docs(await comments().where('authorUid', '==', caller.uid).get()).filter(
    (c) => (toDate(c.createdAt) || 0) > Date.now() - 10 * 60000,
  );
  if (recent.length >= BURST) throw new ApiError('Too many comments in a short time. Try again in a few minutes.');

  const { approveComments } = await settings();
  const record = {
    slug,
    parentId,
    text,
    authorUid: caller.uid,
    authorName: cleanText(caller.name || caller.email?.split('@')[0] || 'Reader', 80),
    clientId: caller.client?.id || '',
    byAdmin: false,
    status: approveComments ? 'pending' : 'published',
    reports: 0,
    reportedBy: [],
    createdAt: now(),
    updatedAt: now(),
  };
  const ref = await comments().add(record);
  await recount(slug);
  return { ...forSite({ id: ref.id, ...record }), pending: record.status === 'pending' };
}

// Each signed-in person reports a comment once
export async function reportComment(caller, data) {
  const ref = comments().doc(String(data.id || ''));
  const snap = await ref.get();
  if (!snap.exists || snap.data().status !== 'published') throw new ApiError('That comment is no longer there.');
  const by = snap.data().reportedBy || [];
  if (!by.includes(caller.uid)) {
    await ref.update({ reportedBy: FieldValue.arrayUnion(caller.uid), reports: by.length + 1, updatedAt: now() });
  }
  return { reported: true };
}

// ---------- Admin: Blog → Comments ----------

export async function adminComments() {
  const [list, posts, rules] = await Promise.all([
    comments().get(),
    colAt('Blog').select('title', 'author', 'coverUrl').get(),
    settings(),
  ]);
  const postOf = Object.fromEntries(posts.docs.map((d) => [d.id, d.data()]));
  const all = docs(list);
  const replies = {};
  for (const c of all) if (c.parentId) replies[c.parentId] = (replies[c.parentId] || 0) + 1;
  return {
    approveComments: rules.approveComments,
    comments: all.map((c) => ({
      id: c.id,
      slug: c.slug,
      postTitle: postOf[c.slug]?.title || c.slug,
      postAuthor: postOf[c.slug]?.author || '',
      postImage: postOf[c.slug]?.coverUrl || '',
      parentId: c.parentId || '',
      authorName: c.byAdmin ? c.authorName || 'AI Law' : c.authorName || 'Reader',
      byAdmin: c.byAdmin === true,
      text: c.text || '',
      status: c.status || 'published',
      reports: Number(c.reports) || 0,
      replies: replies[c.id] || 0,
      createdAt: iso(c.createdAt),
      trashedAt: iso(c.trashedAt),
    })),
  };
}

function idsOf(data) {
  const list = Array.isArray(data.ids) ? data.ids : [data.id];
  const clean = [...new Set(list.map((s) => String(s || '')).filter((s) => /^[A-Za-z0-9]{1,40}$/.test(s)))];
  if (!clean.length) throw new ApiError('No comment chosen.');
  if (clean.length > 1000) throw new ApiError('Too many comments at once.');
  return clean;
}

// to: published (Approve) | trashed | restore | keep (clear its reports)
export async function moveComments(data) {
  const to = String(data.to || '');
  if (!['published', 'trashed', 'restore', 'keep'].includes(to)) throw new ApiError('Unknown action.');
  const done = [];
  const skipped = [];
  const slugs = new Set();
  for (const id of idsOf(data)) {
    const ref = comments().doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      skipped.push(id);
      continue;
    }
    const c = snap.data();
    const change = { updatedAt: now() };
    if (to === 'trashed') {
      if (c.status === 'trashed') {
        skipped.push(id);
        continue;
      }
      Object.assign(change, { status: 'trashed', statusBefore: c.status || 'published', trashedAt: now() });
    } else if (to === 'restore') {
      if (c.status !== 'trashed') {
        skipped.push(id);
        continue;
      }
      Object.assign(change, {
        status: c.statusBefore === 'pending' ? 'pending' : 'published',
        statusBefore: FieldValue.delete(),
        trashedAt: FieldValue.delete(),
      });
    } else if (to === 'published') {
      Object.assign(change, { status: 'published', statusBefore: FieldValue.delete(), trashedAt: FieldValue.delete() });
    } else {
      Object.assign(change, { reports: 0, reportedBy: [] });
    }
    await ref.update(change);
    slugs.add(c.slug);
    done.push(id);
  }
  await Promise.all([...slugs].map(recount));
  return { done, skipped };
}

// Delete for good: only comments in Trash, with their replies
export async function purgeComments(data) {
  const done = [];
  const skipped = [];
  const slugs = new Set();
  for (const id of idsOf(data)) {
    const ref = comments().doc(id);
    const snap = await ref.get();
    if (!snap.exists || snap.data().status !== 'trashed') {
      skipped.push(id);
      continue;
    }
    const replies = await comments().where('parentId', '==', id).get();
    await Promise.all(replies.docs.map((r) => r.ref.delete()));
    await ref.delete();
    slugs.add(snap.data().slug);
    done.push(id);
  }
  await Promise.all([...slugs].map(recount));
  return { done, skipped };
}

// The admin answers on the website as AI Law; answering a comment that
// waits in Pending approves it too
export async function replyAsAdmin(caller, data) {
  const parentRef = comments().doc(String(data.id || ''));
  const parent = await parentRef.get();
  if (!parent.exists || parent.data().status === 'trashed') throw new ApiError('That comment is no longer there.');
  const p = parent.data();
  const text = cleanComment(data.text);
  const topId = p.parentId || parent.id;
  if (p.status === 'pending') await parentRef.update({ status: 'published', updatedAt: now() });
  const record = {
    slug: p.slug,
    parentId: topId,
    text,
    authorUid: caller.uid,
    authorName: cleanText(caller.name || 'AI Law', 80),
    clientId: '',
    byAdmin: true,
    status: 'published',
    reports: 0,
    reportedBy: [],
    createdAt: now(),
    updatedAt: now(),
  };
  const ref = await comments().add(record);
  await recount(p.slug);
  return { id: ref.id };
}

export async function saveCommentSettings(data) {
  const approveComments = data.approveComments === true;
  await docAt('Settings/blog').set({ approveComments, updatedAt: now() }, { merge: true });
  return { approveComments };
}
