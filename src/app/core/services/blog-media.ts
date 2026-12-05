// The blog editor's uploads: a picture or video goes straight from the
// browser to Storage (Company/Website/BlogMedia/, allowed for admin logins
// by storage.rules) and comes back as its link. Firebase Storage loads
// only when the editor first uploads something.

export interface UploadedMedia {
  path: string; // Storage path, e.g. Company/Website/BlogMedia/lq2x…-photo.jpg
  url: string; // the public link the post shows
}

export async function uploadBlogMedia(file: File, progress: (share: number) => void = () => undefined): Promise<UploadedMedia> {
  // The app and the signed-in admin come from the site's Firebase module
  await import('./firebase-sdk');
  const { getApp } = await import('firebase/app');
  const { getStorage, ref, uploadBytesResumable, getDownloadURL } = await import('firebase/storage');

  const safe = file.name
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(-60);
  const path = `Company/Website/BlogMedia/${Date.now().toString(36)}-${safe || 'file'}`;
  const target = ref(getStorage(getApp()), path);
  const task = uploadBytesResumable(target, file, { contentType: file.type });
  await new Promise<void>((resolve, reject) =>
    task.on('state_changed', (s) => progress(s.totalBytes ? s.bytesTransferred / s.totalBytes : 0), reject, () => resolve()),
  );
  return { path, url: await getDownloadURL(target) };
}
