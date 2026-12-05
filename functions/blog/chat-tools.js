// ==========================================================
// The admin chat's blog tools (chat/admin-assistant.js lists them): it can
// do in words what Blog in the admin panel does with buttons.
//   Posts      find and read posts; write or change one (from text, or from
//              an attached Word / PDF / text file, with attached pictures
//              as the cover or inside the text); publish, schedule, revert
//              to draft, move to trash, restore, delete for good, pin;
//              a post's report
//   Comments   find them; approve, keep, trash, restore, delete for good;
//              reply as AI Law; approval on or off
//   Categories, Tags, Writers   list; create and edit (attached pictures as
//              a category's image or a writer's photo / cover); delete,
//              order, remove (a writer's posts go to another writer)
// The chat gets them as 7 tools (blogChatTools, at the end). Reading
// answers straight away. Every change is proposed as a card and
// runs, on Confirm, the same admin action as its button
// (chat/chat-actions.js). Pictures and Word-file images are uploaded to
// Storage (Company/Website/BlogMedia) when the card is made.
// ==========================================================

import { createRequire } from 'node:module';
import { ApiError } from '../shared/app.js';
import { publicUrl, readFile, saveFile } from '../shared/files.js';
import { escapeHtml, toHtml } from '../shared/markdown.js';
import { textOf } from '../shared/rich-html.js';
import { proposeAction } from '../chat/chat-actions.js';
import blog from './blog.js';

const require = createRequire(import.meta.url);
const ROUTES = blog.actions.admin;
const MEDIA = 'Company/Website/BlogMedia/';
const CHANGE = ' Shows a Confirm card; nothing changes until the admin confirms.';

// ---------- Helpers ----------

// Runs a blog admin action as the person asking (reads only)
function ask(ctx, action, data = {}) {
  const route = ROUTES[action];
  if (!route) throw new ApiError('UNKNOWN_ACTION');
  const run = typeof route === 'function' ? route : route.run;
  return run(ctx.caller, data, ctx.env, {});
}

// Every tool answers with { error } instead of failing the conversation
const safe = (run) => async (ctx, args) => {
  try {
    return await run(ctx, args || {});
  } catch (err) {
    if (err instanceof ApiError) return { error: err.code };
    throw err;
  }
};

const str = (description) => ({ type: 'string', description });
const bool = (description) => ({ type: 'boolean', description });
const list = (description) => ({ type: 'array', items: { type: 'string' }, description });
const tool = (description, properties, required, run) => ({
  sides: ['admin'],
  description,
  parameters: { type: 'object', properties, ...(required.length ? { required } : {}) },
  run: safe(run),
});

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const matches = (q, ...fields) =>
  String(q || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => fields.join(' ').toLowerCase().includes(w));
const asList = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
const short = (text, n) => (text.length > n ? text.slice(0, n) + '…' : text);

// An attached file of this chat, by name (the newest with that name)
function attachment(ctx, name) {
  const files = [...(ctx.files || [])].reverse();
  const f = files.find((x) => x.name === name) || files.find((x) => same(x.name, name));
  if (!f) {
    const names = (ctx.files || []).map((x) => x.name);
    throw new ApiError(`FILE_NOT_ATTACHED: ${name} (attached: ${names.join(', ') || 'none'})`);
  }
  return f;
}

// A picture or video → Storage (BlogMedia) → { path, url }
async function toMedia(content, contentType, name) {
  const safeName = String(name || 'file')
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(-60);
  const path = `${MEDIA}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}-${safeName || 'file'}`;
  await saveFile(path, content, contentType);
  return { path, url: await publicUrl(path) };
}

// An attached picture → BlogMedia
async function attachedPicture(ctx, name) {
  const f = attachment(ctx, name);
  if (!/^image\//.test(f.contentType || '')) throw new ApiError('NOT_A_PICTURE: ' + f.name);
  const stored = await readFile(f.path);
  if (!stored) throw new ApiError('FILE_NOT_FOUND');
  return toMedia(stored.content, stored.contentType, f.name);
}

// An attached Word, PDF or text file → HTML for a post. Word keeps its
// headings, bold, lists, links and pictures (the pictures are uploaded)
async function fileToHtml(ctx, name) {
  const f = attachment(ctx, name);
  const stored = await readFile(f.path);
  if (!stored) throw new ApiError('FILE_NOT_FOUND');
  const type = String(f.contentType || '').toLowerCase();
  if (type.includes('wordprocessingml') || /\.docx$/i.test(f.name)) {
    const mammoth = require('mammoth');
    const result = await mammoth.convertToHtml(
      { buffer: stored.content },
      {
        // Word's title styles become the post's headings (the page has the title)
        styleMap: ["p[style-name='Title'] => h2:fresh", "p[style-name='Heading 1'] => h2:fresh", "p[style-name='Heading 2'] => h3:fresh", "p[style-name='Heading 3'] => h4:fresh"],
        convertImage: mammoth.images.imgElement(async (image) => {
          const media = await toMedia(await image.read(), image.contentType, 'word-image');
          return { src: media.url };
        }),
      },
    );
    return result.value;
  }
  if (type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
    const pdfParse = require('pdf-parse/lib/pdf-parse.js');
    return paragraphs((await pdfParse(stored.content)).text);
  }
  if (/\.md$/i.test(f.name) || type === 'text/markdown') return toHtml(stored.content.toString('utf8'));
  if (type.startsWith('text/') || /\.txt$/i.test(f.name)) return paragraphs(stored.content.toString('utf8'));
  throw new ApiError('CANNOT_READ_THIS_KIND: ' + f.name);
}

const paragraphs = (text) =>
  String(text || '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

// [[image: name]] in a body → that attached picture, uploaded
async function placePictures(ctx, html) {
  let out = html;
  const used = [];
  for (const m of [...html.matchAll(/\[\[\s*image\s*:\s*([^\]]+?)\s*\]\]/gi)]) {
    const media = await attachedPicture(ctx, m[1]);
    used.push(m[1]);
    const tag = `<img src="${escapeHtml(media.url)}" alt="${escapeHtml(m[1].replace(/\.[^.]+$/, ''))}">`;
    out = out.replace(m[0], tag);
  }
  // A placeholder alone in its paragraph: the picture stands on its own
  out = out.replace(/<p>\s*(<img [^>]+>)\s*<\/p>/g, '$1');
  return { html: out, used };
}

// Names → records (case doesn't matter); unknown ones listed
function pick(listed, names, what) {
  const found = [];
  const unknown = [];
  for (const n of asList(names)) {
    const hit = listed.find((x) => same(x.name, n) || x.id === n || same(x.slug, n));
    if (hit) found.push(hit);
    else unknown.push(n);
  }
  if (unknown.length) {
    const known = listed.map((x) => x.name).slice(0, 40).join(', ');
    throw new ApiError(`UNKNOWN_${what.toUpperCase()}: ${unknown.join(', ')} (there are: ${known || 'none'})`);
  }
  return found;
}

const postRow = (p) => ({
  slug: p.slug,
  title: p.title,
  status: p.status,
  writer: p.author,
  category: p.category,
  tags: p.tags,
  publishedAt: p.publishedAt.slice(0, 16),
  updatedAt: p.updatedAt.slice(0, 10),
  views: p.views,
  comments: p.comments,
  ...(p.pinned ? { pinned: true } : {}),
});

async function postsBySlug(ctx, slugs) {
  const { posts } = await ask(ctx, 'blog:posts:list');
  const wanted = asList(slugs);
  const found = wanted.map((s) => posts.find((p) => p.slug === s || same(p.title, s))).filter(Boolean);
  const missing = wanted.filter((s) => !posts.some((p) => p.slug === s || same(p.title, s)));
  if (missing.length) throw new ApiError('UNKNOWN_POSTS: ' + missing.join(', '));
  return found;
}

const STATUS_WORDS = { published: 'Published', scheduled: 'Scheduled', draft: 'Draft', trashed: 'In trash' };

// ---------- Posts ----------

const postTools = {
  blog_posts: tool(
    'Blog posts, newest first: slug, title, status (published, scheduled, draft, trashed), writer, category, tags, ' +
      'dates, views, comments. Filter by status, words, writer or category.',
    {
      status: { type: 'string', enum: ['all', 'published', 'scheduled', 'draft', 'trashed'] },
      query: str('words in the title, writer, category or tags'),
      writer: str(''),
      category: str(''),
      limit: { type: 'number', description: 'at most this many (default 30)' },
    },
    [],
    async (ctx, a) => {
      const { posts } = await ask(ctx, 'blog:posts:list');
      const rows = posts
        .filter((p) => !a.status || a.status === 'all' || p.status === a.status)
        .filter((p) => !a.writer || same(p.author, a.writer))
        .filter((p) => !a.category || same(p.category, a.category))
        .filter((p) => matches(a.query, p.title, p.author, p.category, ...p.tags))
        .sort((x, y) => (y.publishedAt || y.updatedAt).localeCompare(x.publishedAt || x.updatedAt));
      const counts = {};
      for (const p of posts) counts[p.status] = (counts[p.status] || 0) + 1;
      return { counts, found: rows.length, posts: rows.slice(0, Math.min(Number(a.limit) || 30, 100)).map(postRow) };
    },
  ),

  blog_post: tool(
    'One post in full: its settings and its text (HTML), for reading or before changing it.',
    { slug: str('the post’s slug, or its exact title') },
    ['slug'],
    async (ctx, a) => {
      const [row] = await postsBySlug(ctx, a.slug);
      const p = await ask(ctx, 'blog:get', { slug: row.slug });
      return {
        slug: p.slug,
        title: p.title,
        excerpt: p.deck,
        writer: p.author,
        category: p.category,
        tags: p.tags,
        featured: p.featured,
        status: p.status,
        publishedAt: p.publishedAt,
        cover: p.cover ? 'yes' : 'none',
        html: short(p.body, 30000),
      };
    },
  ),

  blog_save: tool(
    'Proposes writing a new post or changing one. A new post needs a title and a body (body, or bodyFromFile: an attached ' +
      'Word .docx, PDF, .txt or .md file, which keeps Word’s headings, bold, lists and pictures). For a change give the ' +
      'slug and only what changes. body is Markdown by default (bodyFormat "html" for HTML); put an attached picture inside ' +
      'the text with [[image: file name]]. coverFile: an attached picture as the cover. writer and category must be ' +
      'existing ones (blog_writers, blog_categories); new tags are fine. status: draft (default for new posts), published ' +
      '(now; with publishAt in the past it keeps that date) or scheduled (publishAt in the future). publishAt: ' +
      'yyyy-MM-ddTHH:mm, Tbilisi time.' +
      CHANGE,
    {
      slug: str('an existing post, or empty for a new one'),
      title: str(''),
      excerpt: str('a short summary for the blog list and search results'),
      body: str('the text: Markdown, or HTML with bodyFormat "html"'),
      bodyFormat: { type: 'string', enum: ['markdown', 'html'] },
      bodyFromFile: str('an attached file to use as the text'),
      coverFile: str('an attached picture to use as the cover'),
      removeCover: bool('take the cover off'),
      writer: str('an existing writer’s name'),
      category: str('an existing category’s name, or "" for none'),
      tags: list('tag names'),
      featured: bool(''),
      status: { type: 'string', enum: ['draft', 'published', 'scheduled'] },
      publishAt: str('yyyy-MM-ddTHH:mm, Tbilisi time'),
    },
    [],
    async (ctx, a) => {
      let old = null;
      if (a.slug) {
        const [row] = await postsBySlug(ctx, a.slug);
        old = await ask(ctx, 'blog:get', { slug: row.slug });
      }
      if (old?.status === 'trashed') return { error: 'IN_TRASH: restore it first (blog_move to restore)' };

      // The text: given, from a file, or as it is
      let body = old?.body || '';
      let source = '';
      if (a.bodyFromFile) {
        body = await fileToHtml(ctx, a.bodyFromFile);
        source = `from ${a.bodyFromFile}`;
      } else if (a.body) {
        body = a.bodyFormat === 'html' ? String(a.body) : toHtml(String(a.body));
      }
      const placed = await placePictures(ctx, body);
      body = placed.html;

      const title = String(a.title ?? old?.title ?? '').trim();
      if (!title) return { error: 'TITLE_REQUIRED' };
      if (!textOf(body) && !/<(img|video|iframe)/i.test(body)) return { error: 'BODY_REQUIRED' };

      // Writer and category from the lists
      let writer = old?.author || '';
      if (a.writer !== undefined) {
        const { writers } = await ask(ctx, 'blog:writers:list');
        writer = pick(writers, [a.writer], 'writer')[0].name;
      } else if (!old) {
        const { writers } = await ask(ctx, 'blog:writers:list');
        writer = (writers.find((w) => w.role === 'owner') ?? writers[0])?.name || '';
      }
      let category = old?.category || '';
      if (a.category !== undefined) {
        if (!String(a.category).trim()) category = '';
        else {
          const { categories } = await ask(ctx, 'blog:categories:list');
          category = pick(categories, [a.category], 'category')[0].name;
        }
      }
      const tags = a.tags !== undefined ? asList(a.tags) : asList(old?.tags || '');

      // A scheduled post whose time has come is published
      const oldStatus =
        old?.status === 'scheduled' && Date.parse(old.publishedAt) <= Date.now() ? 'published' : old?.status;
      const status = a.status || oldStatus || 'draft';
      const publishAt =
        a.publishAt || (status === 'scheduled' && oldStatus === 'scheduled' ? tbilisi(old.publishedAt) : '');
      if (status === 'scheduled' && !publishAt) return { error: 'PUBLISH_AT_REQUIRED for a scheduled post' };

      const cover = a.coverFile ? await attachedPicture(ctx, a.coverFile) : null;

      const changed = old ? Object.keys(a).filter((k) => !['slug', 'bodyFormat'].includes(k) && a[k] !== undefined) : [];
      return proposeAction(ctx, {
        action: 'blog:save',
        data: {
          slug: old?.slug || '',
          title,
          deck: String(a.excerpt ?? old?.deck ?? ''),
          body,
          format: 'html',
          author: writer,
          category,
          tags: tags.join(','),
          featured: a.featured ?? old?.featured ?? false,
          status,
          publishAt,
          ...(cover ? { coverPath: cover.path } : {}),
          ...(a.removeCover ? { removeCover: true } : {}),
        },
        title: old ? `Change the post "${title}"` : `New post "${title}"`,
        lines: [
          old ? `Changes: ${changed.join(', ') || 'none'}` : `${textOf(body).split(/\s+/).filter(Boolean).length} words ${source}`.trim(),
          `Status: ${status === 'scheduled' ? 'scheduled for ' + publishAt.replace('T', ' ') : STATUS_WORDS[status]}`,
          `Writer: ${writer || '—'} · Category: ${category || 'none'}${tags.length ? ' · Tags: ' + tags.join(', ') : ''}`,
          ...(cover ? [`Cover: ${a.coverFile}`] : a.removeCover ? ['Cover removed'] : []),
          ...(placed.used.length ? [`Pictures in the text: ${placed.used.join(', ')}`] : []),
        ],
      });
    },
  ),

  blog_move: tool(
    'Proposes changing posts’ status: publish (now), schedule (publishAt in the future), draft (revert to draft / take ' +
      'off the site), trash (move to trash; can be restored) or restore (out of trash, back to what it was).' +
      CHANGE,
    {
      slugs: list('the posts’ slugs or exact titles'),
      to: { type: 'string', enum: ['published', 'scheduled', 'draft', 'trashed', 'restore'] },
      publishAt: str('for scheduled: yyyy-MM-ddTHH:mm, Tbilisi time'),
    },
    ['slugs', 'to'],
    async (ctx, a) => {
      const posts = await postsBySlug(ctx, a.slugs);
      if (a.to === 'scheduled' && !a.publishAt) return { error: 'PUBLISH_AT_REQUIRED' };
      const verb = {
        published: 'Publish',
        scheduled: 'Schedule',
        draft: 'Revert to draft',
        trashed: 'Move to trash',
        restore: 'Restore from trash',
      }[a.to];
      return proposeAction(ctx, {
        action: 'blog:move',
        data: { slugs: posts.map((p) => p.slug), to: a.to, publishAt: a.publishAt || '' },
        title: `${verb}: ${posts.length === 1 ? `"${posts[0].title}"` : posts.length + ' posts'}`,
        lines: [
          ...posts.slice(0, 10).map((p) => `${p.title} (${STATUS_WORDS[p.status]})`),
          ...(posts.length > 10 ? [`…and ${posts.length - 10} more`] : []),
          ...(a.to === 'scheduled' ? [`Publishes ${String(a.publishAt).replace('T', ' ')}, Tbilisi time`] : []),
        ],
        danger: a.to === 'trashed',
      });
    },
  ),

  blog_delete_forever: tool(
    'Proposes deleting posts for good — only posts already in the trash; with their pictures, videos, views and ' +
      'comments. Can’t be undone.' +
      CHANGE,
    { slugs: list('the posts’ slugs or exact titles') },
    ['slugs'],
    async (ctx, a) => {
      const posts = await postsBySlug(ctx, a.slugs);
      const notTrash = posts.filter((p) => p.status !== 'trashed');
      if (notTrash.length) return { error: 'NOT_IN_TRASH: move them to the trash first', posts: notTrash.map((p) => p.title) };
      return proposeAction(ctx, {
        action: 'blog:purge',
        data: { slugs: posts.map((p) => p.slug) },
        title: `Delete for good: ${posts.length === 1 ? `"${posts[0].title}"` : posts.length + ' posts'}`,
        lines: [...posts.slice(0, 10).map((p) => p.title), 'This can’t be undone.'],
        danger: true,
      });
    },
  ),

  blog_pin: tool(
    'Proposes pinning a published post to the top of the blog, or unpinning it.' + CHANGE,
    { slug: str(''), pinned: bool('true to pin, false to unpin') },
    ['slug', 'pinned'],
    async (ctx, a) => {
      const [p] = await postsBySlug(ctx, a.slug);
      return proposeAction(ctx, {
        action: 'blog:pin',
        data: { slug: p.slug, pinned: a.pinned === true },
        title: `${a.pinned ? 'Pin' : 'Unpin'} "${p.title}"`,
        lines: [],
      });
    },
  ),

  blog_post_report: tool(
    'A post’s figures: views, comments, likes, and views per day for the last 30 days.',
    { slug: str('') },
    ['slug'],
    async (ctx, a) => {
      const [p] = await postsBySlug(ctx, a.slug);
      return ask(ctx, 'blog:report:get', { slug: p.slug });
    },
  ),
};

// ---------- Comments ----------

const commentTab = (c) =>
  c.status === 'trashed' ? 'trashed' : c.status === 'pending' ? 'pending' : c.reports > 0 ? 'reported' : 'published';

async function commentsById(ctx, ids) {
  const { comments } = await ask(ctx, 'blog:comments:list');
  const wanted = asList(ids);
  const found = comments.filter((c) => wanted.includes(c.id));
  if (found.length !== wanted.length) throw new ApiError('UNKNOWN_COMMENTS');
  return found;
}

const commentTools = {
  blog_comments: tool(
    'Comments and replies on the blog, newest first: id, post, who wrote it, text, tab (published, pending, reported, ' +
      'trashed), replies. Filter by tab, post or words. Also says whether new comments wait for approval.',
    {
      tab: { type: 'string', enum: ['all', 'published', 'pending', 'reported', 'trashed'] },
      post: str('a post’s slug or title'),
      query: str('words in the comment or the name'),
      limit: { type: 'number', description: 'default 30' },
    },
    [],
    async (ctx, a) => {
      const { comments, approveComments } = await ask(ctx, 'blog:comments:list');
      const rows = comments
        .filter((c) => !a.tab || a.tab === 'all' || commentTab(c) === a.tab)
        .filter((c) => !a.post || c.slug === a.post || matches(a.post, c.postTitle))
        .filter((c) => matches(a.query, c.text, c.authorName))
        .sort((x, y) => y.createdAt.localeCompare(x.createdAt));
      const counts = {};
      for (const c of comments) counts[commentTab(c)] = (counts[commentTab(c)] || 0) + 1;
      return {
        approveNewComments: approveComments,
        counts,
        found: rows.length,
        comments: rows.slice(0, Math.min(Number(a.limit) || 30, 100)).map((c) => ({
          id: c.id,
          post: c.postTitle,
          slug: c.slug,
          by: c.byAdmin ? 'AI Law' : c.authorName,
          text: short(c.text, 500),
          tab: commentTab(c),
          ...(c.parentId ? { replyTo: c.parentId } : {}),
          replies: c.replies,
          reports: c.reports,
          createdAt: c.createdAt.slice(0, 16),
        })),
      };
    },
  ),

  blog_comments_change: tool(
    'Proposes approving comments (pending), keeping reported ones (clears the reports), moving them to the trash, or ' +
      'restoring them from it.' +
      CHANGE,
    { ids: list('comment ids (blog_comments)'), to: { type: 'string', enum: ['approve', 'keep', 'trash', 'restore'] } },
    ['ids', 'to'],
    async (ctx, a) => {
      const found = await commentsById(ctx, a.ids);
      const to = { approve: 'published', keep: 'keep', trash: 'trashed', restore: 'restore' }[a.to];
      const verb = { approve: 'Approve', keep: 'Keep', trash: 'Move to trash', restore: 'Restore' }[a.to];
      return proposeAction(ctx, {
        action: 'blog:comments:move',
        data: { ids: found.map((c) => c.id), to },
        title: `${verb}: ${found.length} comment${found.length === 1 ? '' : 's'}`,
        lines: found.slice(0, 8).map((c) => `${c.authorName}: ${short(c.text, 80)}`),
        danger: a.to === 'trash',
      });
    },
  ),

  blog_comments_delete_forever: tool(
    'Proposes deleting comments for good — only ones in the trash, with their replies.' + CHANGE,
    { ids: list('comment ids') },
    ['ids'],
    async (ctx, a) => {
      const found = await commentsById(ctx, a.ids);
      if (found.some((c) => c.status !== 'trashed')) return { error: 'NOT_IN_TRASH: move them to the trash first' };
      return proposeAction(ctx, {
        action: 'blog:comments:purge',
        data: { ids: found.map((c) => c.id) },
        title: `Delete ${found.length} comment${found.length === 1 ? '' : 's'} for good`,
        lines: [...found.slice(0, 8).map((c) => `${c.authorName}: ${short(c.text, 80)}`), 'This can’t be undone.'],
        danger: true,
      });
    },
  ),

  blog_comment_reply: tool(
    'Proposes replying to a comment on the website as AI Law (replying to a pending comment approves it).' + CHANGE,
    { id: str('the comment’s id'), text: str('the reply') },
    ['id', 'text'],
    async (ctx, a) => {
      const [c] = await commentsById(ctx, [a.id]);
      return proposeAction(ctx, {
        action: 'blog:comments:reply',
        data: { id: c.id, text: String(a.text) },
        title: `Reply to ${c.authorName} on "${c.postTitle}"`,
        lines: [`They wrote: ${short(c.text, 160)}`, `Reply: ${short(String(a.text), 300)}`],
      });
    },
  ),

  blog_comment_approval: tool(
    'Proposes turning approval of new comments on (they wait in Pending) or off (they appear right away).' + CHANGE,
    { on: bool('') },
    ['on'],
    async (ctx, a) =>
      proposeAction(ctx, {
        action: 'blog:comments:settings',
        data: { approveComments: a.on === true },
        title: a.on ? 'New comments wait for approval' : 'New comments appear right away',
        lines: [],
      }),
  ),
};

// ---------- Categories, tags, writers ----------

const listTools = {
  blog_categories: tool('Blog categories in their order, with descriptions and post counts.', {}, [], async (ctx) => {
    const { categories, total } = await ask(ctx, 'blog:categories:list');
    return {
      allPosts: total,
      categories: categories.map((c) => ({ id: c.id, name: c.name, slug: c.slug, description: short(c.description, 200), posts: c.posts, picture: !!c.image })),
    };
  }),

  blog_category_save: tool(
    'Proposes creating a category, or changing one (give its current name as `category`). Renaming it renames it on its ' +
      'posts. imageFile: an attached picture as its image.' +
      CHANGE,
    {
      category: str('an existing category to change, or empty for a new one'),
      name: str(''),
      description: str(''),
      urlSlug: str('its address, e.g. legal-scholarship (made from the name if left out)'),
      imageFile: str('an attached picture'),
      removeImage: bool(''),
    },
    [],
    async (ctx, a) => {
      const { categories } = await ask(ctx, 'blog:categories:list');
      const old = a.category ? pick(categories, [a.category], 'category')[0] : null;
      const name = String(a.name ?? old?.name ?? '').trim();
      if (!name) return { error: 'NAME_REQUIRED' };
      const image = a.imageFile ? await attachedPicture(ctx, a.imageFile) : null;
      return proposeAction(ctx, {
        action: 'blog:categories:save',
        data: {
          ...(old ? { id: old.id } : {}),
          name,
          description: String(a.description ?? old?.description ?? ''),
          urlSlug: String(a.urlSlug ?? (old && same(old.name, name) ? old.slug : '')),
          ...(image ? { imagePath: image.path } : {}),
          ...(a.removeImage ? { removeImage: true } : {}),
        },
        title: old ? `Change the category "${old.name}"` : `New category "${name}"`,
        lines: [
          ...(old && !same(old.name, name) ? [`Renamed to "${name}" — on its ${old.posts} post(s) too`] : []),
          ...(a.description !== undefined ? [`Description: ${short(String(a.description), 120)}`] : []),
          ...(image ? [`Image: ${a.imageFile}`] : []),
        ],
      });
    },
  ),

  blog_categories_delete: tool(
    'Proposes deleting categories; their posts stay, without a category.' + CHANGE,
    { names: list('category names') },
    ['names'],
    async (ctx, a) => {
      const { categories } = await ask(ctx, 'blog:categories:list');
      const found = pick(categories, a.names, 'category');
      return proposeAction(ctx, {
        action: 'blog:categories:delete',
        data: { ids: found.map((c) => c.id) },
        title: `Delete ${found.length === 1 ? `the category "${found[0].name}"` : found.length + ' categories'}`,
        lines: found.map((c) => `${c.name} — ${c.posts} post(s) left without a category`),
        danger: true,
      });
    },
  ),

  blog_categories_order: tool(
    'Proposes the order categories show in on the blog: the names top to bottom (any left out keep their place after).' + CHANGE,
    { names: list('category names, first to last') },
    ['names'],
    async (ctx, a) => {
      const { categories } = await ask(ctx, 'blog:categories:list');
      const first = pick(categories, a.names, 'category');
      const rest = categories.filter((c) => !first.includes(c));
      const order = [...first, ...rest];
      return proposeAction(ctx, {
        action: 'blog:categories:order',
        data: { ids: order.map((c) => c.id) },
        title: 'New order of the categories',
        lines: order.map((c, i) => `${i + 1}. ${c.name}`),
      });
    },
  ),

  blog_tags: tool('Blog tags with their post counts. Filter by words.', { query: str('') }, [], async (ctx, a) => {
    const { tags } = await ask(ctx, 'blog:tags:list');
    const rows = tags.filter((t) => matches(a.query, t.name));
    return { found: rows.length, tags: rows.slice(0, 200).map((t) => ({ id: t.id, name: t.name, slug: t.slug, posts: t.posts })) };
  }),

  blog_tag_save: tool(
    'Proposes creating a tag, or renaming one (give its current name as `tag`; its posts follow).' + CHANGE,
    { tag: str('an existing tag to change, or empty for a new one'), name: str(''), urlSlug: str('') },
    ['name'],
    async (ctx, a) => {
      const { tags } = await ask(ctx, 'blog:tags:list');
      const old = a.tag ? pick(tags, [a.tag], 'tag')[0] : null;
      return proposeAction(ctx, {
        action: 'blog:tags:save',
        data: { ...(old ? { id: old.id } : {}), name: String(a.name).trim(), urlSlug: String(a.urlSlug ?? '') },
        title: old ? `Rename the tag "${old.name}" to "${a.name}"` : `New tag "${a.name}"`,
        lines: old ? [`On its ${old.posts} post(s) too`] : [],
      });
    },
  ),

  blog_tags_delete: tool(
    'Proposes deleting tags; they are taken off their posts.' + CHANGE,
    { names: list('tag names') },
    ['names'],
    async (ctx, a) => {
      const { tags } = await ask(ctx, 'blog:tags:list');
      const found = pick(tags, a.names, 'tag');
      return proposeAction(ctx, {
        action: 'blog:tags:delete',
        data: { ids: found.map((t) => t.id) },
        title: `Delete ${found.length === 1 ? `the tag "${found[0].name}"` : found.length + ' tags'}`,
        lines: found.map((t) => `${t.name} — taken off ${t.posts} post(s)`),
        danger: true,
      });
    },
  ),

  blog_writers: tool('Blog writers: name, title, role (owner, writer, guest), post count.', {}, [], async (ctx) => {
    const { writers } = await ask(ctx, 'blog:writers:list');
    return { writers: writers.map((w) => ({ id: w.id, name: w.name, title: w.title, role: w.role, posts: w.posts, photo: !!w.photo })) };
  }),

  blog_writer: tool('One writer’s whole profile.', { name: str('the writer’s name') }, ['name'], async (ctx, a) => {
    const { writers } = await ask(ctx, 'blog:writers:list');
    const [w] = pick(writers, [a.name], 'writer');
    return ask(ctx, 'blog:writer:get', { id: w.id });
  }),

  blog_writer_save: tool(
    'Proposes adding a writer, or changing one (give their current name as `writer`; renaming renames them on their ' +
      'posts). photoFile / coverFile: attached pictures. show: which of firstName, lastName, phone, email the public ' +
      'profile shows.' +
      CHANGE,
    {
      writer: str('an existing writer to change, or empty for a new one'),
      name: str(''),
      title: str('e.g. Professor at Tbilisi State University'),
      role: { type: 'string', enum: ['owner', 'writer', 'guest'] },
      firstName: str(''),
      lastName: str(''),
      phone: str(''),
      email: str(''),
      show: list('fields shown on the public profile: firstName, lastName, phone, email'),
      about: str(''),
      urlSlug: str('their profile’s address'),
      photoFile: str('an attached picture'),
      coverFile: str('an attached picture'),
    },
    [],
    async (ctx, a) => {
      const { writers } = await ask(ctx, 'blog:writers:list');
      const oldRow = a.writer ? pick(writers, [a.writer], 'writer')[0] : null;
      const old = oldRow ? await ask(ctx, 'blog:writer:get', { id: oldRow.id }) : null;
      const name = String(a.name ?? old?.name ?? '').trim();
      if (!name) return { error: 'NAME_REQUIRED' };
      const photo = a.photoFile ? await attachedPicture(ctx, a.photoFile) : null;
      const cover = a.coverFile ? await attachedPicture(ctx, a.coverFile) : null;
      const shown = a.show !== undefined ? asList(a.show) : null;
      const show = Object.fromEntries(
        ['firstName', 'lastName', 'phone', 'email'].map((k) => [k, shown ? shown.includes(k) : old?.show?.[k] === true]),
      );
      const value = (k) => String(a[k] ?? old?.[k] ?? '');
      return proposeAction(ctx, {
        action: 'blog:writers:save',
        data: {
          ...(old ? { id: old.id } : {}),
          name,
          urlSlug: String(a.urlSlug ?? (old && same(old.name, name) ? old.slug : '')),
          title: value('title'),
          role: a.role || old?.role || 'writer',
          firstName: value('firstName'),
          lastName: value('lastName'),
          phone: value('phone'),
          email: value('email'),
          show,
          about: value('about'),
          ...(photo ? { photoPath: photo.path } : {}),
          ...(cover ? { coverPath: cover.path } : {}),
        },
        title: old ? `Change ${old.name}’s profile` : `New writer "${name}"`,
        lines: [
          ...(old && !same(old.name, name) ? [`Renamed to "${name}" — on their ${old.posts} post(s) too`] : []),
          ...Object.keys(a)
            .filter((k) => !['writer', 'name', 'photoFile', 'coverFile'].includes(k) && a[k] !== undefined)
            .map((k) => `${k}: ${short(Array.isArray(a[k]) ? a[k].join(', ') : String(a[k]), 100)}`),
          ...(photo ? [`Photo: ${a.photoFile}`] : []),
          ...(cover ? [`Cover: ${a.coverFile}`] : []),
        ],
      });
    },
  ),

  blog_writer_remove: tool(
    'Proposes removing a writer; their posts (if any) go to another writer (moveTo).' + CHANGE,
    { name: str('the writer to remove'), moveTo: str('the writer who gets their posts') },
    ['name'],
    async (ctx, a) => {
      const { writers } = await ask(ctx, 'blog:writers:list');
      const [w] = pick(writers, [a.name], 'writer');
      const to = a.moveTo ? pick(writers, [a.moveTo], 'writer')[0] : null;
      if (w.posts && !to) return { error: 'MOVE_TO_REQUIRED', posts: w.posts, writers: writers.filter((x) => x.id !== w.id).map((x) => x.name) };
      if (to && to.id === w.id) return { error: 'MOVE_TO_SOMEONE_ELSE' };
      return proposeAction(ctx, {
        action: 'blog:writers:remove',
        data: { id: w.id, moveTo: to?.id || '' },
        title: `Remove the writer ${w.name}`,
        lines: w.posts ? [`Their ${w.posts} post(s) go to ${to.name}`] : ['They have no posts.'],
        danger: true,
      });
    },
  ),
};

// An ISO time → "yyyy-MM-ddTHH:mm" in Tbilisi (UTC+4)
function tbilisi(iso) {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : new Date(t + 4 * 3600 * 1000).toISOString().slice(0, 16);
}

// ---------- What the chat sees: 7 tools ----------
// The AI (OpenAI or Gemini) takes at most 128 tools in one request and the admin chat has many
// sections, so the blog's abilities above come as a few tools with a
// choice (what / to / do) instead of one tool each.

const inner = { ...postTools, ...commentTools, ...listTools };
const runInner = (name, ctx, args) => inner[name].run(ctx, args);

export const blogChatTools = {
  blog_find: tool(
    'Reads the blog. what: posts (list; filter by status all/published/scheduled/draft/trashed, query, writer, category), ' +
      'post (one in full, by slug or exact title), report (a post’s views per day), comments (filter by tab ' +
      'all/published/pending/reported/trashed, post, query), categories, tags (query), writers, writer (one profile, by name).',
    {
      what: { type: 'string', enum: ['posts', 'post', 'report', 'comments', 'categories', 'tags', 'writers', 'writer'] },
      slug: str('for post / report: the post’s slug or exact title'),
      name: str('for writer: the writer’s name'),
      status: { type: 'string', enum: ['all', 'published', 'scheduled', 'draft', 'trashed'] },
      tab: { type: 'string', enum: ['all', 'published', 'pending', 'reported', 'trashed'] },
      query: str('words to look for'),
      writer: str('posts by this writer'),
      category: str('posts in this category'),
      post: str('comments on this post (slug or title)'),
      limit: { type: 'number', description: 'at most this many (default 30)' },
    },
    ['what'],
    async (ctx, a) => {
      const map = {
        posts: 'blog_posts',
        post: 'blog_post',
        report: 'blog_post_report',
        comments: 'blog_comments',
        categories: 'blog_categories',
        tags: 'blog_tags',
        writers: 'blog_writers',
        writer: 'blog_writer',
      };
      if (!map[a.what]) return { error: 'UNKNOWN_WHAT' };
      return runInner(map[a.what], ctx, a);
    },
  ),

  blog_save: inner.blog_save,

  blog_move: tool(
    'Proposes changing posts: to published (now), scheduled (publishAt in the future), draft (revert to draft / off the ' +
      'site), trashed (move to trash; can be restored), restore (out of trash), delete_forever (only posts in trash; ' +
      'with their pictures and comments), pin or unpin (top of the blog). Several posts at once is fine.' +
      CHANGE,
    {
      slugs: list('the posts’ slugs or exact titles'),
      to: { type: 'string', enum: ['published', 'scheduled', 'draft', 'trashed', 'restore', 'delete_forever', 'pin', 'unpin'] },
      publishAt: str('for scheduled: yyyy-MM-ddTHH:mm, Tbilisi time'),
    },
    ['slugs', 'to'],
    async (ctx, a) => {
      if (a.to === 'delete_forever') return runInner('blog_delete_forever', ctx, a);
      if (a.to === 'pin' || a.to === 'unpin') {
        const slugs = asList(a.slugs);
        if (slugs.length !== 1) return { error: 'PIN_ONE_POST_AT_A_TIME' };
        return runInner('blog_pin', ctx, { slug: slugs[0], pinned: a.to === 'pin' });
      }
      return runInner('blog_move', ctx, a);
    },
  ),

  blog_comments_change: tool(
    'Proposes a change to comments: to approve (pending ones), keep (reported ones; clears the reports), trash, ' +
      'restore, delete_forever (only ones in trash, with their replies), reply (one comment id and text; shows on ' +
      'the site as AI Law), approval_on / approval_off (whether new comments wait for approval; no ids).' +
      CHANGE,
    {
      to: {
        type: 'string',
        enum: ['approve', 'keep', 'trash', 'restore', 'delete_forever', 'reply', 'approval_on', 'approval_off'],
      },
      ids: list('comment ids (blog_find what=comments)'),
      text: str('for reply: the reply'),
    },
    ['to'],
    async (ctx, a) => {
      if (a.to === 'approval_on' || a.to === 'approval_off') return runInner('blog_comment_approval', ctx, { on: a.to === 'approval_on' });
      if (a.to === 'reply') {
        const ids = asList(a.ids);
        if (ids.length !== 1 || !a.text) return { error: 'REPLY_NEEDS_ONE_ID_AND_TEXT' };
        return runInner('blog_comment_reply', ctx, { id: ids[0], text: a.text });
      }
      if (a.to === 'delete_forever') return runInner('blog_comments_delete_forever', ctx, a);
      return runInner('blog_comments_change', ctx, a);
    },
  ),

  blog_category_change: tool(
    'Proposes a change to categories. do: save (create, or change the one named in `category`; renaming renames it on ' +
      'its posts; imageFile: an attached picture), delete (names; their posts stay without a category), order (names ' +
      'top to bottom).' +
      CHANGE,
    {
      do: { type: 'string', enum: ['save', 'delete', 'order'] },
      category: str('save: the existing category to change, or empty for a new one'),
      name: str('save: its name'),
      description: str(''),
      urlSlug: str('its address, e.g. legal-scholarship'),
      imageFile: str('an attached picture'),
      removeImage: bool(''),
      names: list('delete / order: category names'),
    },
    ['do'],
    async (ctx, a) => {
      if (a.do === 'delete') return runInner('blog_categories_delete', ctx, a);
      if (a.do === 'order') return runInner('blog_categories_order', ctx, a);
      return runInner('blog_category_save', ctx, a);
    },
  ),

  blog_tag_change: tool(
    'Proposes a change to tags. do: save (create, or rename the one named in `tag`; its posts follow), delete (names; ' +
      'taken off their posts).' +
      CHANGE,
    {
      do: { type: 'string', enum: ['save', 'delete'] },
      tag: str('save: the existing tag to rename, or empty for a new one'),
      name: str('save: its name'),
      urlSlug: str(''),
      names: list('delete: tag names'),
    },
    ['do'],
    async (ctx, a) => (a.do === 'delete' ? runInner('blog_tags_delete', ctx, a) : runInner('blog_tag_save', ctx, a)),
  ),

  blog_writer_change: tool(
    'Proposes a change to writers. do: save (add, or change the one named in `writer`; renaming renames them on their ' +
      'posts; photoFile / coverFile: attached pictures; show: which of firstName, lastName, phone, email the public ' +
      'profile shows), remove (`writer`; their posts go to `moveTo`).' +
      CHANGE,
    {
      do: { type: 'string', enum: ['save', 'remove'] },
      writer: str('the existing writer to change or remove, or empty for a new one'),
      name: str('save: their name'),
      title: str('e.g. Professor at Tbilisi State University'),
      role: { type: 'string', enum: ['owner', 'writer', 'guest'] },
      firstName: str(''),
      lastName: str(''),
      phone: str(''),
      email: str(''),
      show: list('firstName, lastName, phone, email: shown on the public profile'),
      about: str(''),
      urlSlug: str('their profile’s address'),
      photoFile: str('an attached picture'),
      coverFile: str('an attached picture'),
      moveTo: str('remove: the writer who gets their posts'),
    },
    ['do'],
    async (ctx, a) => {
      if (a.do === 'remove') return runInner('blog_writer_remove', ctx, { name: a.writer || a.name, moveTo: a.moveTo });
      const { do: _do, ...rest } = a;
      return runInner('blog_writer_save', ctx, rest);
    },
  ),
};
