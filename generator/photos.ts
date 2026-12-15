import { z } from 'zod';

export interface PhotoCandidate {
  url: string;
  creditUrl: string;
  creator: string;
  license: string;
  description: string;
}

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
const TYPES = new Set(['image/jpeg', 'image/png', 'image/svg+xml']);

const plain = (value: unknown) =>
  String(value ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Searches Wikimedia Commons slowly. No result is better than a wrong photo. */
export function commonsSearch(
  request: typeof fetch = fetch,
  wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
): PhotoSearch {
  return async (query) => {
    const url = new URL('https://commons.wikimedia.org/w/api.php');
    const params = {
      action: 'query',
      format: 'json',
      generator: 'search',
      gsrsearch: query,
      gsrnamespace: '6',
      gsrlimit: '8',
      prop: 'imageinfo',
      iiprop: 'url|extmetadata|mime|size',
      iiurlwidth: '960',
    };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    for (let attempt = 1; attempt <= 4; attempt += 1) {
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
        return Object.values(result?.pages ?? {}).flatMap((page) => {
          const info = page.imageinfo?.[0];
          const license = plain(info?.extmetadata?.['LicenseShortName']?.value);
          if (!info?.thumburl || !TYPES.has(info.mime) || info.width < 500) return [];
          if (!REUSABLE.test(license)) return [];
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
      } catch {
        // Tried again below; photos never stop an issue.
      }
    }
    return [];
  };
}
