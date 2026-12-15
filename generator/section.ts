import { z } from 'zod';
import { isSafeHttpsUrl, TOPIC_LABELS, type Section, type Topic } from '../src/contract/schema';
import type { Store, Team } from './agents';
import type { Subject } from './topics';

/** HTTP status of a link, or undefined if the site cannot be reached. */
export type LinkCheck = (url: string) => Promise<number | undefined>;

export type StopAfter = 'topics' | 'research' | 'text';

export interface Workshop {
  store: Store;
  team: Team;
  checkLink: LinkCheck;
  log: (message: string) => void;
  stopAfter?: StopAfter | undefined;
}

export interface Assignment {
  /** Folder for the output of every agent. */
  dir: string;
  id: string;
  topic: Topic;
  subject: Subject;
  date: string;
}

const STEPS = 5;
const MIN_FACTS = 5;
const MIN_SOURCES = 3;
const RESEARCH_ROUNDS = 3;

const numbers = z.array(z.number().int()).min(1);

const researchSchema = z.object({
  sources: z.array(z.object({ title: z.string(), url: z.string(), publisher: z.string() })),
  steps: z
    .array(
      z.object({
        heading: z.string(),
        about: z.string(),
        /** Plain search words. Code searches with them; no model is involved. */
        photoQueries: z.array(z.string()).max(3),
      }),
    )
    .length(STEPS),
  facts: z.array(z.object({ stepNumber: z.number().int(), claim: z.string(), sourceNumbers: numbers })),
});
type Research = z.infer<typeof researchSchema>;

const textSchema = z.object({
  steps: z
    .array(z.object({ heading: z.string(), markdown: z.string(), factNumbers: numbers }))
    .length(STEPS),
});
type Text = z.infer<typeof textSchema>;

const quizSchema = z.object({
  questions: z
    .array(
      z.object({
        stepNumber: z.number().int(),
        prompt: z.string(),
        correct: z.string(),
        wrong: z.array(z.string()).min(2).max(3),
        explanation: z.string(),
      }),
    )
    .min(5)
    .max(7),
});
type Quiz = z.infer<typeof quizSchema>;

/** Number 0 means the whole text or the whole quiz. */
const problemSchema = z.object({
  part: z.enum(['text', 'quiz']),
  number: z.number().int().min(0),
  problem: z.string(),
  fix: z.string(),
});
type Problem = z.infer<typeof problemSchema>;

const checkSchema = z.object({
  problems: z.array(problemSchema.extend({ serious: z.boolean() })),
});
const savedCheckSchema = z.object({
  open: z.array(problemSchema),
  reviewed: z.array(problemSchema),
});

export const normalise = (text: string) =>
  text.toLocaleLowerCase('uk').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const describe = (item: Problem) =>
  `${item.part === 'text' ? 'Крок' : 'Запитання'} ${item.number || '(загалом)'}: ${item.problem} Як виправити: ${item.fix}`;
const bullets = (items: readonly string[]) => items.map((item) => `- ${item}`).join('\n');

export async function saved<T>(store: Store, path: string, schema: z.ZodType<T>) {
  const text = await store.read(path);
  return text === undefined ? undefined : schema.parse(JSON.parse(text));
}
export const save = (store: Store, path: string, value: unknown) =>
  store.write(path, `${JSON.stringify(value, null, 2)}\n`);

/** What to look for at every step, taken from the saved research. */
export async function photoQueries(store: Store, job: Assignment): Promise<string[][]> {
  const research = await saved(store, `${job.dir}/1-research.json`, researchSchema);
  const general = job.subject.original ?? job.subject.name;
  // The first step may always fall back on the topic itself.
  return (research?.steps ?? []).map((step, index) =>
    index === 0 ? [...step.photoQueries, general] : step.photoQueries,
  );
}

/**
 * Runs the agents in order. The code between them decides what passes. Every result is
 * saved, so a run can stop anywhere, be inspected or edited by hand, and continue.
 */
export async function writeSection(
  shop: Workshop,
  job: Assignment,
): Promise<{ section?: Section; problems: string[] }> {
  const { store, team, log } = shop;
  const label = `${TOPIC_LABELS[job.topic]} «${job.subject.name}»`;

  let research = await saved(store, `${job.dir}/1-research.json`, researchSchema);
  if (!research) {
    log(`${label}: дослідник збирає факти`);
    research = await doResearch(shop, job);
    await save(store, `${job.dir}/1-research.json`, research);
  }
  if (shop.stopAfter === 'research') return { problems: [] };

  let text = await saved(store, `${job.dir}/2-text.json`, textSchema);
  if (!text) {
    log(`${label}: автор пише текст`);
    text = await writeText(team, job, research);
    await save(store, `${job.dir}/2-text.json`, text);
  }
  if (shop.stopAfter === 'text') return { problems: [] };

  let quiz = await saved(store, `${job.dir}/3-quiz.json`, quizSchema);
  if (!quiz) {
    log(`${label}: методист складає запитання`);
    quiz = await writeQuiz(team, job, text);
    await save(store, `${job.dir}/3-quiz.json`, quiz);
  }

  // Problems left by an earlier run are corrected first.
  const checkPath = `${job.dir}/4-check.json`;
  const before = await saved(store, checkPath, savedCheckSchema);
  let open = before?.open ?? [];
  /** What the last fact check found, so that the next one only follows it up. */
  let reviewed = before?.reviewed ?? [];
  for (let corrections = 0; ; ) {
    if (open.length > 0) {
      if (corrections === team.settings.corrections) break;
      corrections += 1;
      log(`${label}: виправлення ${corrections}`);
      if (open.some((item) => item.part === 'text')) {
        text = await writeText(team, job, research, { text, problems: open });
        await save(store, `${job.dir}/2-text.json`, text);
      }
      if (open.some((item) => item.part === 'quiz')) {
        quiz = await writeQuiz(team, job, text, { quiz, problems: open });
        await save(store, `${job.dir}/3-quiz.json`, quiz);
      }
    }
    open = structureProblems(text, quiz, research);
    if (open.length === 0) {
      log(`${label}: фактчекер перевіряє`);
      open = await checkFacts(team, job, research, text, quiz, reviewed);
      reviewed = open;
    }
    await save(store, checkPath, { open, reviewed });
    if (open.length === 0) break;
    for (const item of open) log(`  - ${describe(item).slice(0, 400)}`);
  }
  return { section: toSection(job, research, text, quiz), problems: open.map(describe) };
}

async function doResearch(shop: Workshop, job: Assignment): Promise<Research> {
  const { team, log } = shop;
  const { original } = job.subject;
  const task = `Тема: ${job.subject.name}${original ? ` (${original})` : ''}. Рубрика: ${TOPIC_LABELS[job.topic]}. Дата випуску: ${job.date}.
Обов'язково охопи: ${team.settings.coverage[job.topic]}.
Розплануй ${STEPS} кроків уроку. Для кожного збери 7–10 фактів (мінімум ${MIN_FACTS}), щонайменше з двох джерел. stepNumber і sourceNumbers рахуй з 1. У photoQueries дай для кроку 1–2 запити з 2–4 слів для пошуку фото у Wikimedia Commons: конкретне місце, людина, твір або предмет, англійською або мовою оригіналу. Змінні дані подавай «станом на» дату випуску.`;
  // Facts from a run that was stopped are kept, and only the gaps are searched again.
  const partialPath = `${job.dir}/1-research-partial.json`;
  let research = await saved(shop.store, partialPath, researchSchema);
  let problems: string[] = research ? researchProblems(research) : [];
  const consulted = new Set<string>();
  const links = new Map<string, number | undefined>();
  for (let round = 1; round <= RESEARCH_ROUNDS; round += 1) {
    const answer = await team.ask('researcher', {
      name: 'research',
      input: research
        ? `${task}\n\nЧастину вже зібрано. Поверни ті самі кроки та лише НОВІ факти з новими джерелами, щоб закрити прогалини:\n${bullets(problems)}\n\nЗібрано:\n${JSON.stringify(research)}`
        : task,
      schema: researchSchema,
    });
    for (const url of answer.consulted) consulted.add(bareUrl(url));
    const fresh = await keepVerified(shop, answer.value, consulted, links);
    research = research ? merge(research, fresh) : fresh;
    await save(shop.store, partialPath, research);
    problems = researchProblems(research);
    log(`  фактів: ${research.facts.length}, джерел: ${research.sources.length}`);
    if (problems.length === 0) {
      await shop.store.remove(partialPath);
      return research;
    }
    for (const problem of problems) log(`  - ${problem}`);
  }
  throw new Error(`Дослідник не зібрав достатньо фактів. ${problems.join(' ')}`);
}

const bareUrl = (url: string) => url.replace(/[?#].*$/, '').replace(/\/$/, '');

function withoutTracking(text: string): string {
  if (!URL.canParse(text)) return text;
  const url = new URL(text);
  const tags = [...url.searchParams.keys()].filter((key) => /^(utm_|trk$)/.test(key));
  if (tags.length === 0) return text;
  for (const tag of tags) url.searchParams.delete(tag);
  return url.href;
}

/** Drops sources that cannot be checked, and every fact that rested only on them. */
async function keepVerified(
  { checkLink, log }: Workshop,
  research: Research,
  consulted: ReadonlySet<string>,
  known: Map<string, number | undefined>,
): Promise<Research> {
  const sources = research.sources.map((item) => ({ ...item, url: withoutTracking(item.url) }));
  const works = await Promise.all(
    sources.map(async ({ url }) => {
      if (!isSafeHttpsUrl(url)) return false;
      if (!known.has(url)) known.set(url, await checkLink(url));
      const status = known.get(url);
      if (status !== undefined && status < 400) return true;
      // Many museums block scripts. Such a page counts only if the search really opened it.
      const blocked = status === undefined || [401, 403, 429].includes(status) || status >= 500;
      return blocked && consulted.has(bareUrl(url));
    }),
  );
  const kept = sources.filter((_, index) => works[index]);
  const dropped = sources.filter((_, index) => !works[index]);
  if (dropped.length > 0) log(`  вилучено джерел: ${dropped.map((item) => item.url).join(', ')}`);
  return {
    ...research,
    sources: kept,
    facts: research.facts.flatMap((fact) => {
      const left = fact.sourceNumbers.flatMap((n) => {
        const position = works[n - 1] ? kept.indexOf(sources[n - 1]!) : -1;
        return position >= 0 ? [position + 1] : [];
      });
      const onStep = fact.stepNumber >= 1 && fact.stepNumber <= STEPS;
      return left.length > 0 && onStep ? [{ ...fact, sourceNumbers: left }] : [];
    }),
  };
}

function merge(first: Research, second: Research): Research {
  const sources = [...first.sources];
  const position = second.sources.map((source) => {
    const same = sources.findIndex((item) => item.url === source.url);
    return same >= 0 ? same + 1 : sources.push(source);
  });
  const claims = new Set(first.facts.map((fact) => normalise(fact.claim)));
  const added = second.facts
    .filter((fact) => !claims.has(normalise(fact.claim)))
    .map((fact) => ({ ...fact, sourceNumbers: fact.sourceNumbers.map((n) => position[n - 1]!) }));
  return { steps: first.steps, sources, facts: [...first.facts, ...added] };
}

function researchProblems(research: Research): string[] {
  const problems = research.steps.flatMap((step, index) => {
    const count = research.facts.filter((fact) => fact.stepNumber === index + 1).length;
    return count >= MIN_FACTS
      ? []
      : [`Крок ${index + 1} «${step.heading}»: підтверджених фактів ${count}, треба ${MIN_FACTS}.`];
  });
  if (research.sources.length < MIN_SOURCES) problems.push('Замало робочих джерел.');
  return problems;
}

const factList = (research: Research) =>
  research.facts.map((fact, index) => `${index + 1}. [крок ${fact.stepNumber}] ${fact.claim}`).join('\n');

const tidyText = (markdown: string) =>
  markdown.replace(/\s*\((?:\[[^\]]+\]\(https?:[^\s)]+\)[\s,;]*)+\)/g, '').trim();

/** Takes over only the flagged items, so a correction cannot spoil what has passed. */
function onlyFlagged<T>(before: T[], after: T[], problems: Problem[], part: Problem['part']): T[] {
  const flagged = new Set(problems.filter((item) => item.part === part).map((item) => item.number));
  if (flagged.has(0)) return after;
  return before.map((item, index) => (flagged.has(index + 1) ? (after[index] ?? item) : item));
}

const problemsOf = (problems: Problem[], part: Problem['part']) =>
  bullets(problems.filter((item) => item.part === part).map(describe));

async function writeText(
  team: Team,
  job: Assignment,
  research: Research,
  correction?: { text: Text; problems: Problem[] },
): Promise<Text> {
  const { value } = await team.ask('writer', {
    name: 'text',
    input: `Тема: ${job.subject.name}. Рубрика: ${TOPIC_LABELS[job.topic]}. Дата випуску: ${job.date}.
План:
${research.steps.map((step, index) => `${index + 1}. ${step.heading}: ${step.about}`).join('\n')}

Факти (єдине, на що можна спиратися; у factNumbers назви номери використаних):
${factList(research)}${
      correction
        ? `\n\nТекст уже є. Виправ лише названі кроки, решту поверни дослівно.\nПроблеми:\n${problemsOf(correction.problems, 'text')}\n\nТекст:\n${JSON.stringify(correction.text)}`
        : ''
    }`,
    schema: textSchema,
  });
  const steps = value.steps.map((step) => ({ ...step, markdown: tidyText(step.markdown) }));
  return {
    steps: correction
      ? onlyFlagged(correction.text.steps, steps, correction.problems, 'text')
      : steps,
  };
}

async function writeQuiz(
  team: Team,
  job: Assignment,
  text: Text,
  correction?: { quiz: Quiz; problems: Problem[] },
): Promise<Quiz> {
  const { value } = await team.ask('quizmaker', {
    name: 'quiz',
    input: `Тема: ${job.subject.name}. Склади 5–7 запитань, щонайменше для чотирьох різних кроків. stepNumber рахуй з 1.
${text.steps.map((step, index) => `Крок ${index + 1}. ${step.heading}\n${step.markdown}`).join('\n\n')}${
      correction
        ? `\n\nЗапитання вже є. Виправ лише названі, решту поверни дослівно в тому самому порядку.\nПроблеми:\n${problemsOf(correction.problems, 'quiz')}\n\nЗапитання:\n${JSON.stringify(correction.quiz)}`
        : ''
    }`,
    schema: quizSchema,
  });
  return {
    questions: correction
      ? onlyFlagged(correction.quiz.questions, value.questions, correction.problems, 'quiz')
      : value.questions,
  };
}

function structureProblems(text: Text, quiz: Quiz, research: Research): Problem[] {
  const problems: Problem[] = [];
  const add = (part: Problem['part'], number: number, problem: string, fix: string) =>
    problems.push({ part, number, problem, fix });
  text.steps.forEach((step, index) => {
    const n = index + 1;
    if (step.factNumbers.some((fact) => !research.facts[fact - 1])) {
      add('text', n, 'Названо неіснуючий факт.', 'Указати номери з переліку фактів.');
    }
    if (/<[a-z/]/i.test(step.markdown)) add('text', n, 'Є HTML.', 'Лишити звичайний Markdown.');
    if (step.markdown.length < 600) add('text', n, 'Крок закороткий.', 'Розкрити повніше за фактами.');
  });
  const prompts = new Set<string>();
  quiz.questions.forEach((question, index) => {
    const n = index + 1;
    if (!text.steps[question.stepNumber - 1]) {
      add('quiz', n, 'Указано неіснуючий крок.', 'Указати крок, у якому є відповідь.');
    }
    const choices = [question.correct, ...question.wrong].map(normalise);
    if (new Set(choices).size !== choices.length) {
      add('quiz', n, 'Є однакові варіанти.', 'Зробити всі варіанти різними.');
    }
    const prompt = normalise(question.prompt);
    if (prompts.has(prompt)) add('quiz', n, 'Запитання повторюється.', 'Запитати про інше.');
    prompts.add(prompt);
  });
  return problems;
}

async function checkFacts(
  team: Team,
  job: Assignment,
  research: Research,
  text: Text,
  quiz: Quiz,
  earlier: Problem[],
): Promise<Problem[]> {
  const limit = team.settings.agents.factchecker.searches;
  const { value } = await team.ask('factchecker', {
    name: 'check',
    input: `Рубрика: ${TOPIC_LABELS[job.topic]}. Тема: ${job.subject.name}. Станом на ${job.date}.
${
  earlier.length > 0
    ? `Матеріал уже перевірено й виправлено. Перевір лише, чи усунуто ці проблеми і чи виправлення не додали нових помилок. Решту не перевіряй знову.\n${bullets(earlier.map(describe))}`
    : `Перевір увесь матеріал і назви всі проблеми одразу. Обов'язково мало бути розкрито: ${team.settings.coverage[job.topic]}.`
}
part: text або quiz. number: номер кроку чи запитання з 1, або 0, якщо йдеться про матеріал загалом.

Факти дослідника та їхні джерела:
${research.facts.map((fact, index) => `${index + 1}. ${fact.claim} [${fact.sourceNumbers.map((n) => research.sources[n - 1]!.url).join(' ')}]`).join('\n')}

Текст:
${JSON.stringify(text)}

Запитання (correct — ключ):
${JSON.stringify(quiz)}`,
    schema: checkSchema,
    searches: earlier.length > 0 ? Math.ceil(limit / 2) : limit,
  });
  return value.problems
    .filter((item) => item.serious)
    .map(({ part, number, problem, fix }) => {
      const count = part === 'text' ? text.steps.length : quiz.questions.length;
      return { part, number: number <= count ? number : 0, problem, fix };
    });
}

function toSection(job: Assignment, research: Research, text: Text, quiz: Quiz): Section {
  const { id, topic, subject } = job;
  const perStep = text.steps.map((step) => [
    ...new Set(step.factNumbers.flatMap((n) => research.facts[n - 1]?.sourceNumbers ?? [])),
  ]);
  // Only sources behind the published text are listed.
  const used = [...new Set(perStep.flat())].sort((a, b) => a - b);
  const sourceIds = (stepNumber: number) =>
    (perStep[stepNumber - 1] ?? []).map((n) => `src${used.indexOf(n) + 1}`);
  return {
    id,
    topic,
    title: subject.name,
    ...(subject.original && subject.original !== subject.name
      ? { originalTitle: subject.original }
      : {}),
    minutes: 30,
    steps: text.steps.map((step, index) => ({
      id: `${id}-s${index + 1}`,
      heading: step.heading,
      markdown: step.markdown,
      mediaIds: [],
      sourceIds: sourceIds(index + 1),
    })),
    media: [],
    sources: used.map((n, index) => ({ id: `src${index + 1}`, ...research.sources[n - 1]! })),
    questions: quiz.questions.map((question, index) => ({
      id: `${id}-q${index + 1}`,
      revision: 1,
      stepId: `${id}-s${question.stepNumber}`,
      prompt: question.prompt,
      choices: [question.correct, ...question.wrong].map((text, n) => ({ id: `c${n + 1}`, text })),
      correctChoiceId: 'c1',
      explanation: question.explanation,
      sourceIds: sourceIds(question.stepNumber),
    })),
  };
}
