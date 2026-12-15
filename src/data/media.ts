import type { Issue } from '../contract/schema';
import type { ErudytDb } from './db';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
const MAX_CACHED_BYTES = 5 * 1024 * 1024;
const MAX_SIDE = 1600;

/** Downloaded copies can be fetched again, so they are kept out of backups. */
export const CACHE_PREFIX = 'cache:';
export const cacheKey = (url: string) => CACHE_PREFIX + url;

/**
 * Re-encodes a chosen photo. This proves that it is an image, keeps storage
 * small and removes embedded metadata such as the location.
 */
export async function savePhoto(db: ErudytDb, file: File): Promise<string> {
  if (!PHOTO_TYPES.includes(file.type)) throw new Error('Оберіть фото JPEG, PNG або WebP');
  if (file.size > MAX_PHOTO_BYTES) throw new Error('Фото завелике: найбільше 25 МБ');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Не вдалося прочитати фото');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.85),
  );
  if (!blob) throw new Error('Не вдалося обробити фото');
  const key = `photo:${crypto.randomUUID()}`;
  await db.photos.add({ key, blob, addedAt: Date.now() });
  return key;
}

/** Stores media marked as reusable for offline reading. Failures are harmless. */
export async function cacheMedia(db: ErudytDb, issues: readonly Issue[]): Promise<void> {
  const urls = issues
    .flatMap((issue) => issue.sections)
    .flatMap((section) => section.media)
    .flatMap((media) => (media.kind === 'image' && media.cacheable && media.url ? [media.url] : []));
  for (const url of new Set(urls)) {
    if (await db.photos.get(cacheKey(url))) continue;
    try {
      const response = await fetch(url, { referrerPolicy: 'no-referrer', credentials: 'omit' });
      if (response.status === 429) return;
      const blob = await response.blob();
      if (!response.ok || !PHOTO_TYPES.includes(blob.type) || blob.size > MAX_CACHED_BYTES) continue;
      await db.photos.put({ key: cacheKey(url), blob, addedAt: Date.now() });
    } catch {
      // Offline or blocked by the host: the caption and source link still show.
    }
  }
}
