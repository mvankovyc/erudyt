import { z } from 'zod';
import type { Media, Section } from '../src/contract/schema';
import { isFinal, type Team } from './agents';
import type { PhotoCandidate, PhotoSearch } from './photos';

export interface PhotoTools {
  team: Team;
  photos: PhotoSearch;
  log: (message: string) => void;
}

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

/**
 * Code searches Wikimedia. The photo editor only looks at what was found, picks or rejects,
 * and writes captions. A photo never stops an issue.
 */
export async function addPhotos(
  tools: PhotoTools,
  section: Section,
  queries: string[][],
): Promise<Section> {
  try {
    return await findPhotos(tools, section, queries);
  } catch (cause) {
    if (isFinal(cause)) throw cause;
    tools.log(`  фото пропущено: ${cause instanceof Error ? cause.message : String(cause)}`);
    return section;
  }
}

async function findPhotos(
  tools: PhotoTools,
  section: Section,
  wanted: string[][],
): Promise<Section> {
  const candidates: (PhotoCandidate & { step: number })[] = [];
  const deadline = Date.now() + tools.team.settings.searchMinutes * 60_000;
  for (const index of section.steps.keys()) {
    for (const query of wanted[index] ?? []) {
      if (Date.now() > deadline) {
        tools.log('  пошук фото зупинено: минув дозволений час');
        break;
      }
      const found = (await tools.photos(query)).filter(
        (photo) => !candidates.some((item) => item.url === photo.url),
      );
      tools.log(`  фото «${query}»: ${found.length}`);
      candidates.push(...found.slice(0, 3).map((photo) => ({ ...photo, step: index + 1 })));
      if (found.length > 0) break;
    }
  }
  if (candidates.length === 0) return section;
  const { value } = await tools.team.ask('photoeditor', {
    name: 'photos',
    input: `Для кожного кроку обери щонайбільше одне фото, яке точно показує те, про що йдеться. Напиши підпис (caption) і опис для незрячих (alt). Зображення подано в порядку номерів.
Кроки: ${section.steps.map((step, index) => `${index + 1}. ${step.heading}`).join('; ')}
Кандидати:
${candidates.map((item, index) => `${index + 1}. знайдено для кроку ${item.step}: ${item.description}`).join('\n')}`,
    schema: photoSchema,
    searches: 0,
    images: candidates.map((item) => item.url),
  });
  const used = new Set<PhotoCandidate>();
  const media: Media[] = [];
  const steps = section.steps.map((step, index) => {
    const pick = value.photos.find((item) => item.stepNumber === index + 1);
    const photo = pick && candidates[pick.candidate - 1];
    if (!pick || !photo || used.has(photo) || !pick.caption.trim() || !pick.alt.trim()) return step;
    used.add(photo);
    const mediaId = `${section.id}-m${index + 1}`;
    media.push({
      id: mediaId,
      kind: 'image',
      url: photo.url,
      caption: pick.caption,
      alt: pick.alt,
      ...(photo.creator ? { creator: photo.creator } : {}),
      creditUrl: photo.creditUrl,
      license: photo.license,
      cacheable: true,
    });
    return { ...step, mediaIds: [mediaId] };
  });
  tools.log(`  обрано фото: ${media.length} з ${candidates.length}`);
  return { ...section, steps, media };
}
