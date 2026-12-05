// ==========================================================
// Plugin: documents (client)
// A signed-in client's files, downloaded through the door, so no storage
// link is ever shown. folderId and fileId are paths:
//   inside the client's own folder (Clients/<their folder>), or
//   "Orders/<order number>/…": the folder of one of their own orders
// Anything else, every "Internal" folder (lawyers' work), every "Versions"
// folder (old copies kept by the Admin Panel) and the "Profile" folder
// (their picture) is refused.
// ==========================================================

import { ApiError, formatDate, iso, colAt } from '../shared/app.js';
import { folderTime, join, listFolder, readFile } from '../shared/files.js';
import { clientByUid, docs, orderByNumber } from '../shared/records.js';
import { addPart } from '../chat/chat.js';

// Folders the client never sees: lawyers' work, old copies, and their
// profile picture (accounts/clients)
const HIDDEN = new Set(['Internal', 'Versions', 'Profile']);
const MAX_BYTES = 25 * 1024 * 1024;

async function root(caller) {
  const client = await clientByUid(caller.uid);
  if (!client?.folder || client.folder.startsWith('drive:')) throw new ApiError('NO_DOCUMENTS_FOLDER');
  return client.folder;
}

// A path inside the client's folder → its parts, or an error
function inside(path, code) {
  const parts = String(path || '').split('/').filter(Boolean);
  if (parts.some((p) => p === '..' || p === '.' || HIDDEN.has(p) || p.length > 200)) throw new ApiError(code);
  return parts;
}

// Where a path points: one of the caller's orders, or their own folder
async function locateFor(caller, parts, code) {
  if (parts[0] === 'Orders') {
    const order = parts[1] ? await orderByNumber(parts[1]) : null;
    if (!order || order.userId !== caller.uid) throw new ApiError(code);
    return join(...parts);
  }
  return join(await root(caller), ...parts);
}

async function getFolder(caller, data) {
  const parts = inside(data.folderId, 'FOLDER_NOT_FOUND');
  const path = await locateFor(caller, parts, 'FOLDER_NOT_FOUND');
  const content = await listFolder(path);
  if (parts.length && !content.folders.length && !content.files.length && !(await folderTime(path))) {
    throw new ApiError('FOLDER_NOT_FOUND');
  }

  // Order folders get their order's number and statuses
  const orders = {};
  const mine = docs(await colAt('Orders').where('userId', '==', caller.uid).get());
  mine.forEach((o) => {
    if (o.folder) orders[o.folder] = { orderNumber: o.orderNumber, orderStatus: o.orderStatus, paymentStatus: o.paymentStatus };
  });

  const folders = [];
  // Storage keeps each order in Orders/<number>; the client sees them at the
  // top of their documents, as before, named "<date> - <service>"
  if (!parts.length) {
    for (const o of mine) {
      if (!String(o.folder || '').startsWith('Orders/')) continue;
      folders.push({
        folderId: o.folder,
        name: `${formatDate(o.createdAt, 'yyyy-MM-dd')} - ${o.serviceName || o.orderNumber}`,
        updatedAt: iso(o.updatedAt || o.createdAt),
        order: orders[o.folder],
      });
    }
  }
  for (const f of content.folders) {
    if (HIDDEN.has(f.name)) continue;
    folders.push({
      folderId: join(...parts, f.name),
      name: f.name,
      updatedAt: await folderTime(f.path),
      ...(orders[f.path] ? { order: orders[f.path] } : {}),
    });
  }
  // Year folders newest first; everything else by name, newest dates first
  folders.sort((a, b) => b.name.localeCompare(a.name));

  return {
    folderId: parts.join('/'),
    path: [
      { folderId: '', name: 'Documents' },
      ...parts.map((name, i) => ({ folderId: parts.slice(0, i + 1).join('/'), name })),
    ],
    order: orders[path] || null,
    folders,
    files: content.files
      .map((f) => ({
        fileId: join(...parts, f.name),
        name: f.name,
        mimeType: f.contentType,
        size: f.size,
        updatedAt: iso(f.updatedAt),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

async function getDocument(caller, data) {
  const parts = inside(data.fileId, 'DOCUMENT_NOT_FOUND');
  if (!parts.length) throw new ApiError('DOCUMENT_NOT_FOUND');
  const file = await readFile(await locateFor(caller, parts, 'DOCUMENT_NOT_FOUND'));
  if (!file) throw new ApiError('DOCUMENT_NOT_FOUND');
  if (file.size > MAX_BYTES) throw new ApiError('DOCUMENT_TOO_LARGE');
  return { name: parts[parts.length - 1], mimeType: file.contentType, data: file.content.toString('base64') };
}

// ---------- Chat tools ----------

const chatError = (err) => {
  if (err instanceof ApiError) return { error: err.code };
  throw err;
};

const tools = {
  my_documents: {
    sides: ['client'],
    description:
      "The signed-in client's documents: a folder's subfolders and files (folderId '' = the top; then a folderId " +
      'from the answer). Files have a fileId for show_my_document.',
    parameters: { type: 'object', properties: { folderId: { type: 'string' } } },
    run: async (ctx, args) => {
      if (!ctx.caller.signedIn) return { error: 'SIGN_IN_REQUIRED' };
      try {
        const f = await getFolder(ctx.caller, { folderId: args?.folderId || '' });
        return { folderId: f.folderId, folders: f.folders, files: f.files };
      } catch (err) {
        return chatError(err);
      }
    },
  },
  show_my_document: {
    sides: ['client'],
    description: 'Shows the client a download button for one of their files (fileId from my_documents).',
    parameters: { type: 'object', properties: { fileId: { type: 'string' } }, required: ['fileId'] },
    run: async (ctx, args) => {
      if (!ctx.caller.signedIn) return { error: 'SIGN_IN_REQUIRED' };
      try {
        const parts = inside(args.fileId, 'DOCUMENT_NOT_FOUND');
        const file = await readFile(await locateFor(ctx.caller, parts, 'DOCUMENT_NOT_FOUND'));
        if (!file) return { error: 'DOCUMENT_NOT_FOUND' };
        addPart(ctx, { type: 'document', fileId: parts.join('/'), name: parts.at(-1) });
        return { shown: true };
      } catch (err) {
        return chatError(err);
      }
    },
  },
};

export default {
  id: 'documents',
  sides: ['client'],
  actions: {
    client: {
      getFolder: (caller, data) => getFolder(caller, data),
      getDocument: (caller, data) => getDocument(caller, data),
    },
  },
  tools,
};
