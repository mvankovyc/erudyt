import { z } from 'zod';
import {
  emptyIndex,
  extrasFileSchema,
  INDEX_PATH,
  indexSchema,
  SYNC_PATH,
  syncSchema,
  type ContentIndex,
  type ExtrasFile,
  type SyncFile,
} from '../src/contract/content';
import {
  CONTRACT_VERSION,
  issueSchema,
  sectionSchema,
  TOPICS,
  type Issue,
  type Section,
} from '../src/contract/schema';
import { createTeam, isFinal, type Store } from './agents';
import type { LinkCheck } from './links';
import { catalogue, magazine, pickReview } from './magazine';
import type { Model } from './openai';
import type { ImageLoader, PhotoSearch } from './photos';
import { issueSaturday } from './schedule';
import {
  normalise,
  save,
  saved,
  writeSection,
  type StopAfter,
} from './section';
import { choosePlan, englishName, namesOf, readLists, TOPIC_NAMES, upcoming } from './topics';

export interface Tools {
  store: Store;
  model: Model;
  photos: PhotoSearch;
  loadImage: ImageLoader;
  checkLink: LinkCheck;
  now: Date;
  log: (message: string) => void;
}

export type Outcome =
  | { kind: 'published' | 'exists' | 'paused'; id: string }
  | { kind: 'draft'; id: string; problems: string[] };

/** Issues 1–3 came from ChatGPT before this generator existed. */
export const EARLIER_TOPICS = [
  'Швейцарія', 'Dior', 'Клод Моне', 'Квантова суперпозиція',
  'Сінгапур', 'Chanel', 'Густав Клімт', 'Когнітивні упередження',
  'Нідерланди', 'Prada', 'Ян Вермеєр', 'Нейропластичність',
];
const LAST_EARLIER_NUMBER = 3;
const UPCOMING_PATH = 'upcoming.md';

const subjectSchema = z.object({ name: z.string(), original: z.string().optional() });
const planSchema = z.object({
  country: subjectSchema.optional(),
  fashion: subjectSchema.optional(),
  art: subjectSchema.optional(),
  science: subjectSchema.optional(),
});

const freshSchema = z.object({
  questions: z.array(
    z.object({
      mistakeNumber: z.number().int(),
      prompt: z.string(),
      correct: z.string(),
      wrong: z.array(z.string()).min(2).max(3),
      explanation: z.string(),
    }),
  ),
});

export async function generateIssue(
  tools: Tools,
  options: { trial: boolean; stopAfter?: StopAfter | undefined },
): Promise<Outcome> {
  const { store, now, log } = tools;
  const { trial, stopAfter } = options;
  const index = (await saved(store, INDEX_PATH, indexSchema)) ?? emptyIndex();
  const sync = await saved(store, SYNC_PATH, syncSchema);
  const { date, unlocksAt } = issueSaturday(now);

  const synced = sync?.issues ?? [];
  const real = [
    LAST_EARLIER_NUMBER,
    ...index.issues.filter((item) => !item.trial).map((item) => item.number),
    ...synced.map((item) => item.number).filter((number) => number < 9000),
  ];
  const next = Math.max(...real) + 1;
  const past = [
    ...EARLIER_TOPICS,
    ...index.issues.flatMap((item) => item.topics),
    ...synced.flatMap((item) => item.topics.map((topic) => topic.title)),
  ];
  const lists = await readLists(store);
  await store.write(UPCOMING_PATH, upcoming(lists, past, next));

  const same = trial ? undefined : index.issues.find((item) => item.unlocksAt === unlocksAt);
  if (same) {
    log(`The issue for ${date} already exists: ${same.id}`);
    return { kind: 'exists', id: same.id };
  }

  // Trial issues use a separate range, so they never take a real number.
  const number = trial ? 9001 + index.issues.filter((item) => item.trial).length : next;
  const id = trial ? `trial-${number}` : `issue-${number}`;
  if (stopAfter === 'topics') return { kind: 'paused', id };

  // Read before any paid work, so that a mistake in the files costs nothing.
  const team = await createTeam(store, tools.model);
  const planPath = `work/${id}/0-topics.json`;
  let plan = await saved(store, planPath, planSchema);
  if (!plan) {
    plan = choosePlan(lists, past, next);
    await save(store, planPath, plan);
  }
  const names = namesOf(plan);
  log(`Topics: ${TOPICS.flatMap((topic) => (plan[topic] ? englishName(plan[topic]) : [])).join(', ')}`);

  const sections: Section[] = [];
  const problems: string[] = [];
  for (const topic of TOPICS) {
    const subject = plan[topic];
    if (!subject) {
      log(`${TOPIC_NAMES[topic]}: the topic list has run out, so the issue will not have this section`);
      continue;
    }
    const dir = `work/${id}/${topic}`;
    const path = `${dir}/6-section.json`;
    const job = { dir, id: `${id}-${topic}`, topic, subject, date };
    try {
      let section = await saved(store, path, sectionSchema);
      if (!section) {
        const result = await writeSection({ ...tools, team, stopAfter }, job);
        problems.push(...result.problems.map((problem) => `${TOPIC_NAMES[topic]}: ${problem}`));
        if (!result.section) continue;
        section = result.section;
        if (result.problems.length === 0) await save(store, path, section);
      }
      sections.push(section);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      log(`  error: ${message}`);
      problems.push(`${TOPIC_NAMES[topic]}: ${message}`);
      if (isFinal(cause)) break;
    }
  }
  if (stopAfter && problems.length === 0) return { kind: 'paused', id };

  const cover = sections.flatMap((section) => section.media).find((media) => media.kind === 'image');
  const candidate = {
    contractVersion: CONTRACT_VERSION,
    id,
    number,
    publishedOn: date,
    ...(trial ? {} : { unlocksAt }),
    title: names.join(' · '),
    revision: 1,
    origin: trial ? 'trial' : 'generated',
    ...(cover ? { coverMediaId: cover.id } : {}),
    sections,
  };
  const checked = issueSchema.safeParse(candidate);
  if (!checked.success && problems.length === 0) {
    problems.push(...checked.error.issues.map((item) => `${item.path.join('.')}: ${item.message}`));
  }
  if (problems.length > 0 || !checked.success) {
    await save(store, `drafts/${id}.json`, { problems, issue: candidate });
    log(`Draft saved, problems: ${problems.length}`);
    return { kind: 'draft', id, problems };
  }

  await publish(store, index, checked.data, now);
  await store.remove(`drafts/${id}.json`);
  await store.write(UPCOMING_PATH, upcoming(lists, [...past, ...names], trial ? next : next + 1));
  return { kind: 'published', id };
}

/** Nothing published is ever lost: a different file in the way is moved aside, not replaced. */
async function publish(store: Store, index: ContentIndex, issue: Issue, now: Date) {
  const path = `issues/${issue.id}.json`;
  const before = await store.read(path);
  if (before !== undefined && before !== `${JSON.stringify(issue, null, 2)}\n`) {
    const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, '-');
    await store.write(`archive/${issue.id}-${stamp}.json`, before);
  }
  await save(store, path, issue);
  const earlier: Issue[] = [];
  for (const item of index.issues.filter((entry) => !entry.trial)) {
    const found = issueSchema.safeParse(JSON.parse((await store.read(item.path)) ?? 'null'));
    if (found.success) earlier.push(found.data);
  }
  await store.write(`magazines/${issue.id}.md`, magazine(issue, pickReview(earlier)));
  // The index is written last, so the app never sees an issue that is not there.
  const next = {
    ...index,
    issues: [
      ...index.issues,
      {
        id: issue.id,
        number: issue.number,
        revision: issue.revision,
        path,
        trial: issue.origin === 'trial',
        ...(issue.unlocksAt ? { unlocksAt: issue.unlocksAt } : {}),
        topics: issue.sections.map((section) => section.title),
      },
    ],
  } satisfies ContentIndex;
  await store.write('magazines/README.md', catalogue(next));
  await save(store, INDEX_PATH, next);
}

/** Writes new questions about material the learner has read but got wrong. */
export async function generateRevision(tools: Tools): Promise<number> {
  const { store, model, now } = tools;
  const sync: SyncFile | undefined = await saved(store, SYNC_PATH, syncSchema);
  if (!sync || sync.mistakes.length === 0) return 0;
  const { date } = issueSaturday(now);
  const path = `revision/${date}.json`;
  if (await store.read(path)) return 0;
  const team = await createTeam(store, model);
  const { value } = await team.ask('quizmaker', {
    name: 'fresh_questions',
    input: `The learner answered these questions wrongly. For each one write one new question in Ukrainian that tests the same idea from another side. Rely only on the given text of the step.
${sync.mistakes.map((item, index) => `${index + 1}. [${item.sectionTitle}] Question: ${item.prompt}\nText: ${item.stepText}`).join('\n\n')}`,
    schema: freshSchema,
    searches: 0,
  });
  const extras: ExtrasFile['extras'] = value.questions.flatMap((question, index) => {
    const mistake = sync.mistakes[question.mistakeNumber - 1];
    const choices = [question.correct, ...question.wrong];
    if (!mistake || new Set(choices.map(normalise)).size !== choices.length) return [];
    return [
      {
        sectionId: mistake.sectionId,
        question: {
          id: `${mistake.sectionId}-x${date.replaceAll('-', '')}-${index + 1}`,
          revision: 1,
          stepId: mistake.stepId,
          prompt: question.prompt,
          choices: choices.map((text, n) => ({ id: `c${n + 1}`, text })),
          correctChoiceId: 'c1',
          explanation: question.explanation,
          sourceIds: mistake.sourceIds,
        },
      },
    ];
  });
  await save(store, path, extrasFileSchema.parse({ version: 1, extras }));
  const index = (await saved(store, INDEX_PATH, indexSchema)) ?? emptyIndex();
  await save(store, INDEX_PATH, { ...index, revision: [...index.revision, path] });
  return extras.length;
}
