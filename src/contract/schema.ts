import { z } from 'zod';

/**
 * The single data contract shared by the app, the import editor, the ChatGPT
 * conversion prompt, the fixtures and the Saturday generator.
 * Bump CONTRACT_VERSION on any breaking change.
 */
export const CONTRACT_VERSION = 1;

export const TOPICS = ['country', 'fashion', 'art', 'science'] as const;
export const topicSchema = z.enum(TOPICS);
export type Topic = z.infer<typeof topicSchema>;

export const TOPIC_LABELS: Record<Topic, string> = {
  country: 'Країна',
  fashion: 'Модний дім',
  art: 'Художник',
  science: 'Наука',
};

export function isSafeHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isRealDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

const id = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,119}$/, 'ID: лише малі латинські літери, цифри, крапка, _ та -');
const text = z.string().trim().min(1, 'Поле не може бути порожнім');
const httpsUrl = z.string().refine(isSafeHttpsUrl, 'Потрібне безпечне посилання https://');
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата має бути у форматі РРРР-ММ-ДД')
  .refine(isRealDate, 'Такої дати не існує');

export const sourceSchema = z.object({
  id,
  title: text,
  url: httpsUrl,
  publisher: z.string().optional(),
  accessedOn: isoDate.optional(),
});
export type Source = z.infer<typeof sourceSchema>;

/**
 * `image` is displayed; `link` points to a restricted original;
 * `unresolved` keeps a search hint and is never presented as a photograph.
 */
export const mediaSchema = z
  .object({
    id,
    kind: z.enum(['image', 'link', 'unresolved']),
    url: httpsUrl.optional(),
    /** Key of a photo stored on this device, resolved by the app. */
    localKey: z.string().min(1).optional(),
    caption: text,
    alt: text,
    creator: z.string().optional(),
    creditUrl: httpsUrl.optional(),
    license: z.string().optional(),
    searchHint: z.string().optional(),
    cacheable: z.boolean().default(false),
  })
  .superRefine((media, ctx) => {
    if (media.kind === 'image' && !media.url && !media.localKey) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'Додайте фото або посилання на нього' });
    }
    if (media.kind === 'link' && !media.url) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'Додайте посилання на оригінал' });
    }
  });
export type Media = z.infer<typeof mediaSchema>;

export const stepSchema = z.object({
  id,
  heading: text,
  markdown: text,
  mediaIds: z.array(id).default([]),
  sourceIds: z.array(id).default([]),
});
export type Step = z.infer<typeof stepSchema>;

export const choiceSchema = z.object({ id, text });
export type Choice = z.infer<typeof choiceSchema>;

export const questionSchema = z.object({
  id,
  revision: z.number().int().positive(),
  stepId: id,
  prompt: text,
  mediaId: id.optional(),
  /** Equivalent wording that does not depend on seeing the image. */
  nonVisualPrompt: text.optional(),
  choices: z.array(choiceSchema).min(2, 'Потрібно щонайменше два варіанти').max(6),
  correctChoiceId: id,
  explanation: text,
  sourceIds: z.array(id).default([]),
});
export type Question = z.infer<typeof questionSchema>;

export const sectionSchema = z.object({
  id,
  topic: topicSchema,
  title: text,
  originalTitle: z.string().optional(),
  minutes: z.number().int().min(1).max(180),
  steps: z.array(stepSchema).min(1, 'Додайте хоча б один крок'),
  media: z.array(mediaSchema).default([]),
  sources: z.array(sourceSchema).min(1, 'Додайте хоча б одне джерело'),
  questions: z.array(questionSchema).min(1, 'Додайте хоча б одне запитання'),
});
export type Section = z.infer<typeof sectionSchema>;

type Path = (string | number)[];

export const issueSchema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    id,
    number: z.number().int().positive(),
    publishedOn: isoDate,
    /** Until this instant the issue is shown as locked. Absent means open. */
    unlocksAt: z.iso.datetime({ offset: true }).optional(),
    title: text,
    revision: z.number().int().positive(),
    origin: z.enum(['imported', 'generated', 'trial', 'demo']).default('imported'),
    coverMediaId: id.optional(),
    /** Four, except in generated issues once a topic list has run out. */
    sections: z.array(sectionSchema).min(1).max(4, 'Випуск має містити не більше чотирьох розділів'),
  })
  .superRefine((issue, ctx) => {
    const fail = (path: Path, message: string) => ctx.addIssue({ code: 'custom', path, message });

    const unique = (items: { id: string }[], path: Path, seen = new Set<string>()) => {
      items.forEach((item, index) => {
        if (seen.has(item.id)) fail([...path, index, 'id'], `ID «${item.id}» повторюється`);
        seen.add(item.id);
      });
      return seen;
    };

    unique(issue.sections, ['sections']);

    const mayBeShort = issue.origin === 'generated' || issue.origin === 'trial';
    for (const topic of TOPICS) {
      const count = issue.sections.filter((section) => section.topic === topic).length;
      if (count > 1 || (count === 0 && !mayBeShort)) {
        fail(['sections'], `Розділ «${TOPIC_LABELS[topic]}» має бути рівно один, знайдено ${count}`);
      }
    }

    // These IDs are stored in progress and attempts, so they are unique issue-wide.
    const stepIds = new Set<string>();
    const questionIds = new Set<string>();
    const allMediaIds = new Set<string>();

    issue.sections.forEach((section, s) => {
      const base: Path = ['sections', s];
      unique(section.steps, [...base, 'steps'], stepIds);
      unique(section.questions, [...base, 'questions'], questionIds);
      unique(section.media, [...base, 'media'], allMediaIds);
      const sourceIds = unique(section.sources, [...base, 'sources']);
      const ownSteps = new Set(section.steps.map((step) => step.id));
      const ownMedia = new Set(section.media.map((media) => media.id));

      const checkRefs = (refs: string[], known: Set<string>, path: Path, label: string) =>
        refs.forEach((ref, index) => {
          if (!known.has(ref)) fail([...path, index], `${label} «${ref}» не знайдено в розділі`);
        });

      section.steps.forEach((step, i) => {
        const path = [...base, 'steps', i];
        checkRefs(step.mediaIds, ownMedia, [...path, 'mediaIds'], 'Зображення');
        checkRefs(step.sourceIds, sourceIds, [...path, 'sourceIds'], 'Джерело');
      });

      section.questions.forEach((question, i) => {
        const path = [...base, 'questions', i];
        const choiceIds = unique(question.choices, [...path, 'choices']);
        checkRefs(question.sourceIds, sourceIds, [...path, 'sourceIds'], 'Джерело');
        if (!ownSteps.has(question.stepId)) {
          fail([...path, 'stepId'], `Крок «${question.stepId}» не знайдено в розділі`);
        }
        if (!choiceIds.has(question.correctChoiceId)) {
          fail([...path, 'correctChoiceId'], 'Правильної відповіді немає серед варіантів');
        }
        const texts = question.choices.map((choice) => choice.text.toLocaleLowerCase('uk'));
        if (new Set(texts).size !== texts.length) {
          fail([...path, 'choices'], 'Варіанти відповіді мають відрізнятися');
        }
        if (question.mediaId && !ownMedia.has(question.mediaId)) {
          fail([...path, 'mediaId'], `Зображення «${question.mediaId}» не знайдено в розділі`);
        }
        if (question.mediaId && !question.nonVisualPrompt) {
          fail([...path, 'nonVisualPrompt'], 'Додайте рівноцінне запитання без зображення');
        }
      });
    });

    if (issue.coverMediaId && !allMediaIds.has(issue.coverMediaId)) {
      fail(['coverMediaId'], 'Обкладинку не знайдено серед зображень випуску');
    }
  });
export type Issue = z.infer<typeof issueSchema>;

export function isUnlocked(issue: Pick<Issue, 'unlocksAt'>, now: Date): boolean {
  return !issue.unlocksAt || new Date(issue.unlocksAt).getTime() <= now.getTime();
}
