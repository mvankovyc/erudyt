import { z } from 'zod';
import { mediaSchema } from '../src/contract/schema';
import { isFinal, type Team } from './agents';
import { bareUrl, linkWorks, withoutTracking, type LinkCheck } from './links';
import type { ImageLoader, PhotoCandidate, PhotoSearch } from './photos';

export interface PhotoTools {
  team: Team;
  photos: PhotoSearch;
  loadImage: ImageLoader;
  checkLink: LinkCheck;
  log: (message: string) => void;
}

const findsSchema = z.object({
  finds: z.array(
    z.object({
      stepNumber: z.number().int(),
      /** The page of the original record, never a bare image file. */
      pageUrl: z.string(),
      title: z.string(),
      about: z.string(),
    }),
  ),
});
type Find = z.infer<typeof findsSchema>['finds'][number];

const photoSchema = z.object({
  photos: z.array(
    z.object({
      stepNumber: z.number().int(),
      candidate: z.number().int(),
      caption: z.string(),
      alt: z.string(),
    }),
  ),
});

export const placedSchema = z.array(
  z.object({ stepNumber: z.number().int(), media: mediaSchema }),
);
/** A chosen photo and the step it belongs to. */
export type Placed = z.infer<typeof placedSchema>[number];
type WrittenStep = { heading: string; markdown: string };

/**
 * The photo editor searches the web for original records. Code looks up those on Wikimedia and
 * adds its own search there, because only Wikimedia states a licence that code can confirm.
 * The editor then looks at the pictures. A step without one gets a checked link to the original.
 * A photo never stops an issue.
 */
export async function choosePhotos(
  tools: PhotoTools,
  sectionId: string,
  steps: readonly WrittenStep[],
  queries: string[][],
): Promise<Placed[]> {
  try {
    return await findPhotos(tools, sectionId, steps, queries);
  } catch (cause) {
    if (isFinal(cause)) throw cause;
    tools.log(`  photos skipped: ${cause instanceof Error ? cause.message : String(cause)}`);
    return [];
  }
}

const COMMONS_FILE = /^https:\/\/commons\.(?:m\.)?wikimedia\.org\/wiki\/(File:[^?#]+)/;

function commonsTitle(url: string): string | undefined {
  const title = COMMONS_FILE.exec(url)?.[1];
  try {
    return title && decodeURIComponent(title).replaceAll('_', ' ');
  } catch {
    return undefined;
  }
}

/** Finds nothing if searching is switched off or fails. The search by code still follows. */
async function searchWeb(tools: PhotoTools, steps: readonly WrittenStep[]): Promise<Find[]> {
  if (tools.team.settings.agents.photoeditor.searches === 0) return [];
  try {
    const { value, consulted } = await tools.team.ask('photoeditor', {
      name: 'photo_search',
      input: `Stage 1: search. For every step find 1–2 pages with an original image: a museum or archive record, an official site, or the file page on Wikimedia Commons (https://commons.wikimedia.org/wiki/File:…) if the image is there. pageUrl: the page of the record that you really found by searching, not an image file. title: what the image is, in Ukrainian. about: one sentence in Ukrainian with an interesting fact about it, without any command to the reader.
Steps:
${listSteps(steps)}`,
      schema: findsSchema,
    });
    const opened = new Set(consulted.map(bareUrl));
    const finds: Find[] = [];
    for (const item of value.finds) {
      const find = { ...item, pageUrl: withoutTracking(item.pageUrl) };
      if (!steps[find.stepNumber - 1] || !find.title.trim() || !find.about.trim()) continue;
      // A Commons record is looked up by name later. Any other page must come from the search.
      const real =
        commonsTitle(find.pageUrl) !== undefined ||
        (opened.has(bareUrl(find.pageUrl)) &&
          (await linkWorks(find.pageUrl, tools.checkLink, opened)));
      if (real) finds.push(find);
    }
    tools.log(`  found on the web: ${finds.length} of ${value.finds.length}`);
    return finds;
  } catch (cause) {
    if (isFinal(cause)) throw cause;
    tools.log(`  web search skipped: ${cause instanceof Error ? cause.message : String(cause)}`);
    return [];
  }
}

const listSteps = (steps: readonly WrittenStep[]) =>
  steps.map((step, index) => `${index + 1}. ${step.heading}\n${step.markdown}`).join('\n\n');

async function findPhotos(
  tools: PhotoTools,
  sectionId: string,
  steps: readonly WrittenStep[],
  wanted: string[][],
): Promise<Placed[]> {
  const finds = await searchWeb(tools, steps);
  const candidates: (PhotoCandidate & { step: number; image: string })[] = [];
  const deadline = Date.now() + tools.team.settings.searchMinutes * 60_000;
  for (const index of steps.keys()) {
    const records = finds
      .filter((find) => find.stepNumber === index + 1)
      .flatMap((find) => commonsTitle(find.pageUrl) ?? []);
    let count = 0;
    for (const query of [...records, ...(wanted[index] ?? [])]) {
      if (count >= 3) break;
      if (Date.now() > deadline) {
        tools.log('  photo search stopped: time limit reached');
        break;
      }
      const found = (await tools.photos(query)).filter(
        (photo) => !candidates.some((item) => item.url === photo.url),
      );
      tools.log(`  photos for “${query}”: ${found.length}`);
      for (const photo of found.slice(0, 3 - count)) {
        const image = await tools.loadImage(photo.url);
        if (!image) continue;
        candidates.push({ ...photo, step: index + 1, image });
        count += 1;
      }
    }
  }
  const embedded = candidates.length > 0 ? await pickPhotos(tools, sectionId, steps, candidates) : [];
  const placed = steps.flatMap((_step, index): Placed[] => {
    const stepNumber = index + 1;
    const photo = embedded.find((item) => item.stepNumber === stepNumber);
    if (photo) return [photo];
    const find = finds.find(
      (item) => item.stepNumber === stepNumber && commonsTitle(item.pageUrl) === undefined,
    );
    if (!find) return [];
    const media = {
      id: `${sectionId}-m${stepNumber}`,
      kind: 'link' as const,
      url: find.pageUrl,
      caption: `${find.title.trim()}. ${find.about.trim()}`,
      alt: find.title.trim(),
      cacheable: false,
    };
    return [{ stepNumber, media }];
  });
  tools.log(`  photos chosen: ${embedded.length} of ${candidates.length}, links: ${placed.length - embedded.length}`);
  return placed;
}

/** The second look: the editor sees the pictures themselves. */
async function pickPhotos(
  tools: PhotoTools,
  sectionId: string,
  steps: readonly WrittenStep[],
  candidates: readonly (PhotoCandidate & { step: number; image: string })[],
): Promise<Placed[]> {
  const { value } = await tools.team.ask('photoeditor', {
    name: 'photos',
    input: `Stage 2: choice. For every step pick at most one photo that shows exactly what the step is about. Write a caption and a description for blind readers (alt), both in Ukrainian. The pictures are given in the order of their numbers.
Steps:
${listSteps(steps)}
Candidates:
${candidates.map((item, index) => `${index + 1}. found for step ${item.step}: ${item.description}`).join('\n')}`,
    schema: photoSchema,
    searches: 0,
    images: candidates.map((item) => item.image),
  });
  const used = new Set<PhotoCandidate>();
  return steps.flatMap((_step, index): Placed[] => {
    const pick = value.photos.find((item) => item.stepNumber === index + 1);
    const photo = pick && candidates[pick.candidate - 1];
    if (!pick || !photo || used.has(photo) || !pick.caption.trim() || !pick.alt.trim()) return [];
    used.add(photo);
    const media = {
      id: `${sectionId}-m${index + 1}`,
      kind: 'image' as const,
      url: photo.url,
      caption: pick.caption,
      alt: pick.alt,
      ...(photo.creator ? { creator: photo.creator } : {}),
      creditUrl: photo.creditUrl,
      license: photo.license,
      cacheable: true,
    };
    return [{ stepNumber: index + 1, media }];
  });
}
