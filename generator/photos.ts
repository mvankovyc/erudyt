import { z } from 'zod';

export interface PhotoCandidate {
  url: string;
  creditUrl: string;
  creator: string;
  license: string;
  description: string;
}

/** The picture itself as a data address, or undefined if it cannot be loaded. */
export type ImageLoader = (url: string) => Promise<string | undefined>;

export type PhotoSearch = (query: string) => Promise<PhotoCandidate[]>;

const commonsSchema = z.object({
  query: z
    .object({
      pages: z.record(
        z.string(),
        z.object({
          title: z.string(),
          imageinfo: z
            .array(
              z.object({
                thumburl: z.string().optional(),
                descriptionurl: z.string(),
                mime: z.string(),
                width: z.number(),
                extmetadata: z.record(z.string(), z.object({ value: z.unknown() })).optional(),
              }),
            )
            .optional(),
        }),
      ),
    })
    .optional(),
});

/** Only licences that clearly allow reuse. Anything else is ignored. */
const REUSABLE = /^(cc0|public domain|pd\b|cc by(-sa)? \d)/i;
/** Both serve the same Commons records, but Commons search is often too busy. */
const HOSTS = ['en.wikipedia.org', 'commons.wikimedia.org'];
const TYPES = new Set(['image/jpeg', 'image/png', 'image/svg+xml']);

const plain = (value: unknown) =>
  String(value ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Searches Wikimedia Commons slowly, or looks up one record if the query is «File:…».
 * No result is better than a wrong photo.
 */
export function commonsSearch(
  request: typeof fetch = fetch,
  wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
): PhotoSearch {
  return async (query) => {
    const params = {
      action: 'query',
      format: 'json',
      ...(query.startsWith('File:')
        ? { titles: query }
        : {
            generator: 'search',
            // Without this, scanned books crowd out the pictures.
            gsrsearch: `${query} filetype:bitmap|drawing`,
            gsrnamespace: '6',
            gsrlimit: '12',
          }),
      prop: 'imageinfo',
      iiprop: 'url|extmetadata|mime|size',
      iiurlwidth: '960',
    };
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const url = new URL(`https://${HOSTS[attempt % 2]!}/w/api.php`);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      await wait(attempt * 3000);
      try {
        const response = await request(url, {
          headers: { 'User-Agent': 'weekly-learning-generator/1.0' },
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) continue;
        const body: unknown = await response.json();
        if (body && typeof body === 'object' && 'error' in body) continue;
        const { query: result } = commonsSchema.parse(body);
        const photos = Object.values(result?.pages ?? {}).flatMap((page) => {
          const info = page.imageinfo?.[0];
          const license = plain(info?.extmetadata?.['LicenseShortName']?.value);
          if (!info?.thumburl || !TYPES.has(info.mime)) return [];
          // A drawing is sharp at any size, whatever size its file names.
          if (info.width < 500 && info.mime !== 'image/svg+xml') return [];
          if (!REUSABLE.test(license)) return [];
          // Files kept on Wikipedia itself are often not free to reuse.
          if (!info.thumburl.includes('/wikipedia/commons/')) return [];
          return [
            {
              url: info.thumburl.split('?')[0]!,
              creditUrl: encodeURI(decodeURI(info.descriptionurl)),
              creator: plain(info.extmetadata?.['Artist']?.value).slice(0, 120),
              license,
              description: `${page.title}. ${plain(info.extmetadata?.['ImageDescription']?.value)}`.slice(0, 400),
            },
          ];
        });
        if (photos.length > 0 || attempt >= 2) return photos;
      } catch {
        // Tried again below; photos never stop an issue.
      }
    }
    return [];
  };
}

const VIEWABLE = /^image\/(jpeg|png|webp)$/;

/** Loads pictures one by one. OpenAI's own downloads are often refused by Wikimedia. */
export function imageLoader(
  request: typeof fetch = fetch,
  wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
): ImageLoader {
  return async (url) => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await wait(attempt === 1 ? 1000 : attempt * 5000);
      try {
        const response = await request(url, {
          headers: { 'User-Agent': 'weekly-learning-generator/1.0' },
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) continue;
        const type = response.headers.get('content-type')?.split(';')[0] ?? '';
        if (!VIEWABLE.test(type)) return undefined;
        return `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`;
      } catch {
        // Tried again; a missing picture is only left out.
      }
    }
    return undefined;
  };
}
