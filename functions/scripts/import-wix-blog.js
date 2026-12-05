// ==========================================================
// One-time import: Wix blog → Company/Website/Blog (Firestore "ailaw")
// Reads every published Wix post through the Wix Blog API, turns its
// content into Markdown (what the admin blog editor uses), copies the cover
// and the pictures inside the post to Storage (Company/Website/Blog/{slug}/)
// and saves the post as published, on its original Wix publish date.
//
// Run from the functions folder:
//   node scripts/import-wix-blog.js --dry-run     first 3 posts, nothing saved,
//                                                  preview in scripts/wix-preview.json
//   node scripts/import-wix-blog.js               import everything
//   node scripts/import-wix-blog.js --overwrite   also replace posts already imported
//   node scripts/import-wix-blog.js --drafts      the unpublished Wix drafts instead, saved
//                                                  as drafts (add --dry-run / --overwrite as above)
//   node scripts/import-wix-blog.js --categories  the Wix categories' descriptions, pictures and
//                                                  order into Blog → Categories (matched by name)
//   node scripts/import-wix-blog.js --writers     each Wix post's real writer: their profiles into
//                                                  Blog → Writers, and the author set on every
//                                                  imported post (needs the key's Read Members
//                                                  permission)
//
// Needs (scripts/.env-wix, or the same names as environment variables):
//   WIX_API_KEY   Wix API key with Wix Blog read permission
//   WIX_SITE_ID   the id in the dashboard link: manage.wix.com/dashboard/<id>/…
// and the Firebase service account key saved as scripts/service-account.json
// ==========================================================

import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join as pathJoin } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cert, initializeApp } from 'firebase-admin/app';

const HERE = dirname(fileURLToPath(import.meta.url));
const DRY_RUN = process.argv.includes('--dry-run');
const OVERWRITE = process.argv.includes('--overwrite');
const DRAFTS = process.argv.includes('--drafts');
const CATEGORIES = process.argv.includes('--categories');
const WRITERS = process.argv.includes('--writers');

// Settings for every imported post
const AUTHOR = 'AI Law Editorial Team';
const DEFAULT_CATEGORY = 'Insights';

// ---------- Settings ----------

const envFile = pathJoin(HERE, '.env-wix');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const { WIX_API_KEY, WIX_SITE_ID } = process.env;
if (!WIX_API_KEY || !WIX_SITE_ID) {
  console.error('Missing WIX_API_KEY or WIX_SITE_ID (put them in functions/scripts/.env-wix).');
  process.exit(1);
}
const keyFile = pathJoin(HERE, 'service-account.json');
if (!existsSync(keyFile)) {
  console.error('Missing functions/scripts/service-account.json (Firebase → Project settings → Service accounts).');
  process.exit(1);
}

initializeApp({
  credential: cert(JSON.parse(readFileSync(keyFile, 'utf8'))),
  projectId: 'website-ai-law',
  storageBucket: 'website-ai-law.firebasestorage.app',
});

// The site's own helpers (loaded after the app is set up, so they use it)
const { docAt, slugify, cleanText } = await import('../shared/app.js');
const { blogFolder, saveFile, publicUrl } = await import('../shared/files.js');

// ---------- Wix API ----------

async function wix(path, options = {}) {
  const res = await fetch('https://www.wixapis.com' + path, {
    ...options,
    headers: {
      Authorization: WIX_API_KEY,
      'wix-site-id': WIX_SITE_ID,
      'Content-Type': 'application/json',
    },
  });
  if (!res.ok) throw new Error(`Wix ${res.status} on ${path}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function allPosts() {
  const posts = [];
  for (let offset = 0; ; offset += 100) {
    const page = DRAFTS
      ? await wix(
          `/blog/v3/draft-posts?status=UNPUBLISHED&paging.limit=100&paging.offset=${offset}&fieldsets=RICH_CONTENT`,
        )
      : await wix(`/blog/v3/posts?paging.limit=100&paging.offset=${offset}&fieldsets=RICH_CONTENT&fieldsets=URL`);
    const items = (DRAFTS ? page.draftPosts : page.posts) || [];
    posts.push(...items);
    const total = page.metaData?.total ?? 0;
    console.log(`  read ${posts.length}${total ? ' of ' + total : ''} posts`);
    if (!items.length || posts.length >= total) break;
  }
  return posts;
}

async function labels(kind) {
  const map = {};
  try {
    for (let offset = 0; ; offset += 100) {
      const page =
        kind === 'categories'
          ? await wix(`/blog/v3/categories?paging.limit=100&paging.offset=${offset}`)
          : await wix('/blog/v3/tags/query', {
              method: 'POST',
              body: JSON.stringify({ query: { paging: { limit: 100, offset } } }),
            });
      const items = page[kind] || [];
      for (const item of items) map[item.id] = item.label || item.title || '';
      if (items.length < 100) break;
    }
  } catch (e) {
    console.warn(`  couldn't read Wix ${kind} (${e.message.slice(0, 80)}), going on without them`);
  }
  return map;
}

// ---------- Pictures ----------

const wixImageUrl = (src) => {
  if (!src) return '';
  if (typeof src === 'string') return src.startsWith('http') ? src : 'https://static.wixstatic.com/media/' + src;
  if (src.url) return src.url.startsWith('http') ? src.url : 'https://static.wixstatic.com/media/' + src.url;
  if (src.id) return 'https://static.wixstatic.com/media/' + src.id;
  return '';
};

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

// Downloads a Wix picture into Storage → its Storage path ('' if it fails)
async function copyPicture(url, base) {
  if (!url) return '';
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const type = (res.headers.get('content-type') || '').split(';')[0].toLowerCase();
    const ext = EXT[type] || (url.match(/\.(jpe?g|png|webp|gif)(?:$|\?)/i)?.[0].replace(/\?$/, '').toLowerCase() ?? '.jpg');
    const path = base + ext.replace('.jpeg', '.jpg');
    if (!DRY_RUN) await saveFile(path, Buffer.from(await res.arrayBuffer()), type || 'image/jpeg');
    return path;
  } catch (e) {
    console.warn(`    picture skipped (${e.message}): ${url}`);
    return '';
  }
}

// ---------- Wix rich content → Markdown ----------

const escapeMd = (text) => String(text).replace(/([\\`*_[\]<>])/g, '\\$1');

function inline(nodes = []) {
  return nodes
    .map((n) => {
      if (n.type !== 'TEXT') return inline(n.nodes);
      let text = String(n.textData?.text ?? '');
      if (!text) return '';
      const decos = n.textData?.decorations || [];
      const has = (t) => decos.some((d) => d.type === t);
      // keep spaces outside the marks, or Markdown ignores them
      const [, lead, core, trail] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
      if (!core) return text;
      let out = escapeMd(core).replace(/\n/g, '  \n');
      if (has('ITALIC')) out = `*${out}*`;
      if (has('BOLD')) out = `**${out}**`;
      const link = decos.find((d) => d.type === 'LINK')?.linkData?.link?.url;
      if (link) out = `[${out}](${link.replace(/\)/g, '%29')})`;
      return lead + out + trail;
    })
    .join('');
}

// Block-level text that could be read as Markdown syntax at a line start
const safeStart = (line) => line.replace(/^(\s*)(#|>|[-+]\s|\d+[.)]\s)/, '$1\\$2');

async function blocks(nodes = [], ctx) {
  const out = [];
  for (const n of nodes) {
    switch (n.type) {
      case 'PARAGRAPH': {
        const text = inline(n.nodes).trim();
        if (text) out.push(safeStart(text));
        break;
      }
      case 'HEADING': {
        const level = Math.min(Math.max(Number(n.headingData?.level) || 2, 1), 6);
        const text = inline(n.nodes).trim();
        if (text) out.push('#'.repeat(level) + ' ' + text);
        break;
      }
      case 'BULLETED_LIST':
      case 'ORDERED_LIST': {
        const items = [];
        let i = 1;
        for (const item of n.nodes || []) {
          const body = (await blocks(item.nodes, ctx)).join('\n').split('\n');
          const mark = n.type === 'ORDERED_LIST' ? `${i++}. ` : '- ';
          items.push(mark + body[0] + body.slice(1).map((l) => '\n   ' + l).join(''));
        }
        if (items.length) out.push(items.join('\n'));
        break;
      }
      case 'BLOCKQUOTE': {
        const body = (await blocks(n.nodes, ctx)).join('\n\n');
        if (body) out.push(body.split('\n').map((l) => '> ' + l).join('\n'));
        break;
      }
      case 'CODE_BLOCK':
        out.push('```\n' + (n.nodes || []).map((t) => t.textData?.text || '').join('') + '\n```');
        break;
      case 'DIVIDER':
        out.push('---');
        break;
      case 'IMAGE': {
        const url = wixImageUrl(n.imageData?.image?.src);
        const path = await copyPicture(url, `${ctx.folder}/images/${++ctx.pictures}`);
        if (path) out.push(`![${escapeMd(n.imageData?.altText || '')}](${DRY_RUN ? url : await publicUrl(path)})`);
        break;
      }
      case 'GALLERY':
        for (const item of n.galleryData?.items || []) {
          const url = wixImageUrl(item.image?.media?.src);
          const path = await copyPicture(url, `${ctx.folder}/images/${++ctx.pictures}`);
          if (path) out.push(`![${escapeMd(item.altText || item.title || '')}](${DRY_RUN ? url : await publicUrl(path)})`);
        }
        break;
      case 'VIDEO': {
        const url = n.videoData?.video?.src?.url;
        if (url && url.startsWith('http')) out.push(`[Watch the video](${url})`);
        break;
      }
      case 'LINK_PREVIEW': {
        const link = n.linkPreviewData?.link?.url;
        if (link) out.push(`[${escapeMd(n.linkPreviewData?.title || link)}](${link})`);
        break;
      }
      case 'BUTTON': {
        const link = n.buttonData?.link?.url;
        const text = n.buttonData?.text || link;
        if (link) out.push(`[${escapeMd(text)}](${link})`);
        break;
      }
      case 'TABLE': {
        const rows = [];
        for (const row of n.nodes || []) {
          const cells = [];
          for (const cell of row.nodes || []) {
            cells.push((await blocks(cell.nodes, ctx)).join(' ').replace(/\|/g, '\\|').replace(/\n/g, ' '));
          }
          rows.push('| ' + cells.join(' | ') + ' |');
        }
        if (rows.length) {
          const cols = (rows[0].match(/ \| /g) || []).length + 1;
          rows.splice(1, 0, '|' + ' --- |'.repeat(cols));
          out.push(rows.join('\n'));
        }
        break;
      }
      case 'COLLAPSIBLE_LIST':
      case 'COLLAPSIBLE_ITEM':
      case 'COLLAPSIBLE_ITEM_TITLE':
      case 'COLLAPSIBLE_ITEM_BODY':
      case 'LIST_ITEM':
        out.push(...(await blocks(n.nodes, ctx)));
        break;
      default:
        if (n.nodes?.length) out.push(...(await blocks(n.nodes, ctx)));
        else ctx.skipped.add(n.type);
    }
  }
  return out;
}

// ---------- Slugs ----------

// Georgian → Latin, so every slug works with the site's slugify (a–z, 0–9, -)
const KA = {
  ა: 'a', ბ: 'b', გ: 'g', დ: 'd', ე: 'e', ვ: 'v', ზ: 'z', თ: 't', ი: 'i', კ: 'k', ლ: 'l', მ: 'm', ნ: 'n',
  ო: 'o', პ: 'p', ჟ: 'zh', რ: 'r', ს: 's', ტ: 't', უ: 'u', ფ: 'p', ქ: 'k', ღ: 'gh', ყ: 'q', შ: 'sh',
  ჩ: 'ch', ც: 'ts', ძ: 'dz', წ: 'ts', ჭ: 'ch', ხ: 'kh', ჯ: 'j', ჰ: 'h',
};
const latin = (text) => [...String(text)].map((c) => KA[c] ?? c).join('');
const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

// A slug of its own: one already taken by another post (e.g. a draft with
// the same title as a published post) gets -2, -3…; the same Wix post keeps
// its slug, so running again finds it
const used = new Set();
async function makeSlug(post) {
  const base =
    slugify(latin(decode(post.slug || post.seoSlug || post.title))).slice(0, 100).replace(/-+$/, '') ||
    'post-' + post.id.slice(0, 8);
  for (let i = 1; ; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    if (used.has(slug)) continue;
    const snap = await docAt('Blog/' + slug).get();
    if (snap.exists && snap.data().wixId !== post.id) continue;
    used.add(slug);
    return { slug, exists: snap.exists };
  }
}

// ---------- Categories (--categories) ----------

if (CATEGORIES) {
  const { colAt, now } = await import('../shared/app.js');
  console.log('Reading the Wix categories…');
  const wixCats = [];
  for (let offset = 0; ; offset += 100) {
    const page = await wix(`/blog/v3/categories?paging.limit=100&paging.offset=${offset}`);
    wixCats.push(...(page.categories || []));
    if ((page.categories || []).length < 100) break;
  }
  const mine = colAt('BlogCategories');
  const existing = (await mine.get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  let n = 0;
  for (const [i, c] of wixCats.entries()) {
    const name = String(c.label || c.title || '').trim();
    if (!name) continue;
    const found = existing.find((x) => String(x.name || '').toLowerCase() === name.toLowerCase());
    const ref = found ? mine.doc(found.id) : mine.doc();
    const cover = c.coverMedia?.image || c.coverImage || c.coverMedia?.wixMedia?.image;
    const path = cover ? await copyPicture(wixImageUrl(cover), `Company/Website/BlogCategories/${ref.id}/image-${Date.now().toString(36)}`) : '';
    const record = {
      name,
      slug: slugify(latin(decode(c.slug || name))).slice(0, 80) || 'category-' + (i + 1),
      description: String(c.description || '').slice(0, 500),
      order: Number(c.displayPosition ?? i) + 1,
      updatedAt: now(),
      ...(found ? {} : { createdAt: now() }),
      ...(path && !DRY_RUN ? { image: path, imageUrl: await publicUrl(path) } : found ? {} : { image: '', imageUrl: '' }),
    };
    if (DRY_RUN) console.log('  ready:', name, path ? '(+ picture)' : '');
    else await ref.set(record, { merge: true });
    n++;
    console.log(`  ${found ? 'updated' : 'added'}: ${name}${path ? ' + picture' : ''}`);
  }
  console.log(`\nDone: ${n} categories${DRY_RUN ? ' ready (dry run, nothing saved)' : ' saved'}.`);
  process.exit(0);
}

// ---------- Writers (--writers) ----------

if (WRITERS) {
  const { colAt, now } = await import('../shared/app.js');

  // Every Wix post and draft: which member wrote it
  console.log('Reading who wrote each Wix post…');
  const writerOf = {}; // Wix post/draft id → member id
  for (const kind of ['posts', 'draft-posts']) {
    for (let offset = 0; ; offset += 100) {
      const page = await wix(`/blog/v3/${kind}?paging.limit=100&paging.offset=${offset}`);
      const items = (kind === 'posts' ? page.posts : page.draftPosts) || [];
      for (const p of items) if (p.memberId) writerOf[p.id] = p.memberId;
      if (items.length < 100) break;
    }
  }
  const memberIds = [...new Set(Object.values(writerOf))];
  console.log(`  ${Object.keys(writerOf).length} posts, ${memberIds.length} writers`);

  // Each writer's Wix profile
  const people = {};
  for (const id of memberIds) {
    try {
      const { member } = await wix(`/members/v1/members/${id}?fieldsets=FULL`);
      const profile = member?.profile || {};
      const contact = member?.contact || {};
      const name =
        String(profile.nickname || [contact.firstName, contact.lastName].filter(Boolean).join(' ')).trim() || 'Writer';
      people[id] = {
        name,
        title: profile.title || '',
        photo: profile.photo?.url || '',
        cover: profile.cover?.url || '',
        firstName: contact.firstName || '',
        lastName: contact.lastName || '',
        phone: (contact.phones || [])[0] || '',
      };
      console.log(`  writer: ${name}`);
    } catch (e) {
      console.warn(`  couldn't read writer ${id} (${e.message.slice(0, 80)}) — their posts keep their author`);
    }
  }

  // Their profiles in Blog → Writers (matched by name)
  const mine = colAt('BlogWriters');
  const existing = (await mine.get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const usedSlugs = new Set(existing.map((w) => w.slug));
  for (const person of Object.values(people)) {
    const found = existing.find((w) => String(w.name || '').toLowerCase() === person.name.toLowerCase());
    const ref = found ? mine.doc(found.id) : mine.doc();
    let slug = found?.slug || slugify(latin(person.name)) || 'writer';
    if (!found) {
      const base = slug;
      for (let n = 2; usedSlugs.has(slug); n++) slug = `${base}-${n}`;
      usedSlugs.add(slug);
    }
    const record = {
      name: person.name,
      slug,
      title: found?.title || person.title,
      firstName: found?.firstName || person.firstName,
      lastName: found?.lastName || person.lastName,
      phone: found?.phone || person.phone,
      updatedAt: now(),
      ...(found
        ? {}
        : {
            role: 'writer',
            email: '',
            about: '',
            show: { firstName: false, lastName: false, phone: false, email: false },
            photo: '',
            photoUrl: '',
            cover: '',
            coverUrl: '',
            createdAt: now(),
          }),
    };
    for (const kind of ['photo', 'cover']) {
      if (person[kind] && !found?.[kind]) {
        const path = await copyPicture(person[kind], `Company/Website/BlogWriters/${ref.id}/${kind}-${Date.now().toString(36)}`);
        if (path && !DRY_RUN) Object.assign(record, { [kind]: path, [kind + 'Url']: await publicUrl(path) });
      }
    }
    if (!DRY_RUN) await ref.set(record, { merge: true });
  }

  // Each imported post gets its writer's name
  const posts = await colAt('Blog').select('wixId', 'author').get();
  let fixed = 0;
  for (const d of posts.docs) {
    const person = people[writerOf[d.data().wixId]];
    if (!person || d.data().author === person.name) continue;
    if (!DRY_RUN) await d.ref.update({ author: person.name, updatedAt: now() });
    fixed++;
  }
  console.log(`\nDone: ${Object.keys(people).length} writers, ${fixed} posts ${DRY_RUN ? 'would get' : 'got'} their writer.`);
  process.exit(0);
}

// ---------- Import ----------

console.log('Reading the Wix blog…');
const [posts, categories, tags] = await Promise.all([allPosts(), labels('categories'), labels('tags')]);
const list = DRY_RUN ? posts.slice(0, 3) : posts;
console.log(`${posts.length} ${DRAFTS ? 'drafts' : 'posts'} found${DRY_RUN ? ' — dry run on the first 3, nothing is saved' : ''}\n`);

const preview = [];
const skippedTypes = new Set();
let saved = 0,
  existing = 0,
  failed = 0;

for (const [i, post] of list.entries()) {
  let label = `[${i + 1}/${list.length}]`;
  try {
    const { slug, exists } = await makeSlug(post);
    label += ' ' + slug;
    const ref = docAt('Blog/' + slug);
    if (!DRY_RUN && !OVERWRITE && exists) {
      existing++;
      console.log(`${label} — already there, skipped`);
      continue;
    }
    const folder = blogFolder(slug);
    const ctx = { folder, pictures: 0, skipped: skippedTypes };
    const body = (await blocks(post.richContent?.nodes, ctx)).join('\n\n');

    const coverSrc = post.media?.wixMedia?.image || post.coverMedia?.image;
    const cover = await copyPicture(wixImageUrl(coverSrc), `${folder}/cover-${Date.now().toString(36)}`);

    const published = DRAFTS ? null : new Date(post.firstPublishedDate || post.lastPublishedDate || Date.now());
    const created = new Date(post.createdDate || post.firstPublishedDate || post.editedDate || Date.now());
    const record = {
      slug,
      title: cleanText(post.title, 200),
      deck: cleanText(post.excerpt || '', 500),
      body: body.slice(0, 200000),
      author: AUTHOR,
      category: cleanText(categories[(post.categoryIds || [])[0]] || DEFAULT_CATEGORY, 80),
      tags: [...(post.tagIds || []).map((id) => tags[id]), ...(post.hashtags || [])]
        .map((t) => String(t || '').trim())
        .filter(Boolean)
        .filter((t, k, all) => all.indexOf(t) === k),
      featured: post.featured === true,
      cover,
      status: DRAFTS ? 'draft' : 'published',
      publishedAt: published,
      createdAt: created,
      updatedAt: new Date(),
      wixId: post.id,
      wixUrl: !DRAFTS && post.url ? (post.url.base || '') + (post.url.path || '') : '',
    };

    if (DRY_RUN) preview.push(record);
    else await ref.set(record);
    saved++;
    console.log(`${label} — ${DRY_RUN ? 'ready' : 'saved'} (${ctx.pictures} pictures${cover ? ' + cover' : ''})`);
  } catch (e) {
    failed++;
    console.error(`${label} — FAILED: ${e.message}`);
  }
}

if (DRY_RUN) {
  writeFileSync(pathJoin(HERE, 'wix-preview.json'), JSON.stringify(preview, null, 2));
  console.log('\nPreview written to scripts/wix-preview.json');
}
console.log(`\nDone: ${saved} ${DRY_RUN ? 'ready' : 'saved'}, ${existing} already there, ${failed} failed.`);
if (skippedTypes.size) console.log('Content types left out:', [...skippedTypes].join(', '));
process.exit(0);
