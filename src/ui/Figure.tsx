import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import type { Media } from '../contract/schema';
import { cacheKey } from '../data/media';
import { db } from './store';

/** Prefers the copy on this device, then the network. */
function useImageSource(media: Media): string | undefined {
  const key = media.localKey ?? (media.url ? cacheKey(media.url) : '');
  const photo = useLiveQuery(async () => (await db.photos.get(key)) ?? null, [key]);
  const [local, setLocal] = useState<string>();
  useEffect(() => {
    if (!photo) return undefined;
    const url = URL.createObjectURL(photo.blob);
    setLocal(url);
    return () => {
      setLocal(undefined);
      URL.revokeObjectURL(url);
    };
  }, [photo]);
  if (photo === undefined) return undefined;
  return photo ? local : media.url;
}

export function MediaImage({ media, alt = media.alt }: { media: Media; alt?: string }) {
  const src = useImageSource(media);
  const [failed, setFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => setFailed(false), [src]);

  if (failed) return <p className="notice">Фото не завантажилося. Можливо, потрібен інтернет.</p>;
  if (!src) return null;
  const image = (
    <img src={src} alt={alt} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
  );
  return (
    <>
      <button
        className="image-button"
        aria-label={`Збільшити зображення: ${alt}`}
        onClick={() => dialog.current?.showModal()}
      >
        {image}
      </button>
      <dialog ref={dialog} aria-label={alt}>
        <button className="button" onClick={() => dialog.current?.close()}>
          Закрити
        </button>
        {image}
      </dialog>
    </>
  );
}

export function Figure({ media }: { media: Media }) {
  return (
    <figure>
      {media.kind === 'image' && <MediaImage media={media} />}
      {media.kind === 'unresolved' && <p className="notice">Фото ще не додано.</p>}
      <figcaption>
        {[media.caption, media.creator, media.license].filter(Boolean).join(' · ')}
        {media.kind === 'link' && media.url && (
          <>
            {' · '}
            <a href={media.url} target="_blank" rel="noreferrer">
              Переглянути оригінал
            </a>
          </>
        )}
        {media.creditUrl && (
          <>
            {' · '}
            <a href={media.creditUrl} target="_blank" rel="noreferrer">
              Джерело фото
            </a>
          </>
        )}
      </figcaption>
    </figure>
  );
}
