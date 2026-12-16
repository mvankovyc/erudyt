import { z } from 'zod';
import { TOPIC_LABELS, type Section, type Topic } from '../src/contract/schema';
import type { Store, Team } from './agents';
import { bareUrl, linkWorks, withoutTracking, type LinkCheck } from './links';
import { choosePhotos, placedSchema, type Placed, type PhotoTools } from './photoEditor';
import type { Subject } from './topics';

export type StopAfter = 'topics' | 'research' | 'text';

export interface Workshop extends PhotoTools {
  store: Store;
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

const readingSchema = z.object({
  sourceNumber: z.number().int(),
  passage: z.string(),
  task: z.string(),
  minutes: z.number().int().min(1).max(30),
});

const researchSchema = z.object({
  guidingQuestion: z.string(),
  misconceptions: z.array(z.string()),
  furtherReading: z.array(readingSchema),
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
  facts: z.array(
    z.object({
      stepNumber: z.number().int(),
      claim: z.string(),
      asOf: z.string(),
      caveat: z.string(),
      sourceNumbers: numbers,
    }),
  ),
});
/** Research saved by an earlier version, or edited by hand, may lack the newer fields. */
const savedResearchSchema = researchSchema.extend({
  guidingQuestion: z.string().optional(),
  misconceptions: z.array(z.string()).optional(),
  furtherReading: z.array(readingSchema).optional(),
  facts: z.array(
    z.object({
      stepNumber: z.number().int(),
      claim: z.string(),
      asOf: z.string().optional(),
      caveat: z.string().optional(),
      sourceNumbers: numbers,
    }),
  ),
  /** Set once the fact-checker has passed it. */
  approved: z.boolean().optional(),
});
type Research = z.infer<typeof savedResearchSchema>;

const researchCheckSchema = z.object({
  problems: z.array(
    z.object({
      /** Number 0 means that something essential is missing. */
      factNumber: z.number().int().min(0),
      problem: z.string(),
      serious: z.boolean(),
    }),
  ),
});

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
  part: z.enum(['text', 'quiz', 'photo']),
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

const PARTS = { text: 'Крок', quiz: 'Запитання', photo: 'Фото кроку' };
const describe = (item: Problem) =>
  `${PARTS[item.part]} ${item.number || '(загалом)'}: ${item.problem} Як виправити: ${item.fix}`;
const bullets = (items: readonly string[]) => items.map((item) => `- ${item}`).join('\n');

export async function saved<T>(store: Store, path: string, schema: z.ZodType<T>) {
  const text = await store.read(path);
  return text === undefined ? undefined : schema.parse(JSON.parse(text));
}
export const save = (store: Store, path: string, value: unknown) =>
  store.write(path, `${JSON.stringify(value, null, 2)}\n`);

/** What to look for at every step. The first step may always fall back on the topic itself. */
const photoQueries = (research: Research, { subject }: Assignment) =>
  research.steps.map((step, index) =>
    index === 0 ? [...step.photoQueries, subject.original ?? subject.name] : step.photoQueries,
  );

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
  const path = (name: string) => `${job.dir}/${name}.json`;

  let text = await saved(store, path('2-text'), textSchema);
  let research = await saved(store, path('1-research'), savedResearchSchema);
  // A finished text refers to facts by number, so its research is never changed again.
  if (!research || (!research.approved && !text)) {
    research = await doResearch(shop, job, label, research);
    await save(store, path('1-research'), research);
    await store.remove(path('1-research-partial'));
  }
  if (shop.stopAfter === 'research') return { problems: [] };

  if (!text) {
    log(`${label}: автор пише текст`);
    text = await writeText(team, job, research);
    await save(store, path('2-text'), text);
  }
  if (shop.stopAfter === 'text') return { problems: [] };

  let photos = await saved(store, path('3-photos'), placedSchema);
  let newPhotos = !photos;
  if (!photos) {
    log(`${label}: фоторедактор добирає фото`);
    photos = await choosePhotos(shop, job.id, text.steps, photoQueries(research, job));
    // Without photos nothing is saved, so a later run looks again.
    if (photos.length > 0) await save(store, path('3-photos'), photos);
  }

  let quiz = await saved(store, path('4-quiz'), quizSchema);
  if (!quiz) {
    log(`${label}: методист складає запитання`);
    quiz = await writeQuiz(team, job, research, text);
    await save(store, path('4-quiz'), quiz);
  }

  // Problems left by an earlier run are corrected first.
  const before = await saved(store, path('5-check'), savedCheckSchema);
  let open = before?.open ?? [];
  /** What the last fact check found, so that the next one only follows it up. */
  let reviewed = before?.reviewed ?? [];
  /** The text and the questions passed in an earlier run, so only new photos are left. */
  const passed = before !== undefined && open.length === 0;
  for (let corrections = 0; ; ) {
    if (open.length > 0) {
      if (corrections === team.settings.corrections) break;
      corrections += 1;
      log(`${label}: виправлення ${corrections}`);
      if (open.some((item) => item.part === 'text')) {
        text = await writeText(team, job, research, { text, problems: open });
        await save(store, path('2-text'), text);
      }
      if (open.some((item) => item.part === 'quiz')) {
        quiz = await writeQuiz(team, job, research, text, { quiz, problems: open });
        await save(store, path('4-quiz'), quiz);
      }
    }
    open = structureProblems(text, quiz, research);
    if (open.length === 0) {
      log(`${label}: фактчекер перевіряє`);
      const found = await checkFacts(team, job, research, { text, quiz, photos }, {
        earlier: reviewed,
        passed,
        newPhotos,
      });
      newPhotos = false;
      const wrong = found.filter((item) => item.part === 'photo');
      if (wrong.length > 0) {
        // A doubtful photo is simply left out. That needs no other agent.
        for (const item of wrong) log(`  вилучено: ${describe(item).slice(0, 400)}`);
        photos = photos.filter(
          ({ stepNumber }) => !wrong.some(({ number }) => number === 0 || number === stepNumber),
        );
        await save(store, path('3-photos'), photos);
      }
      open = found.filter((item) => item.part !== 'photo');
      reviewed = open;
    }
    await save(store, path('5-check'), { open, reviewed });
    if (open.length === 0) break;
    for (const item of open) log(`  - ${describe(item).slice(0, 400)}`);
  }
  return { section: toSection(job, research, text, quiz, photos), problems: open.map(describe) };
}

/** Collects facts until the code finds no gaps and the fact-checker accepts them. */
async function doResearch(
  shop: Workshop,
  job: Assignment,
  label: string,
  unapproved: Research | undefined,
): Promise<Research> {
  const { team, store, log } = shop;
  const { original } = job.subject;
  const task = `Тема: ${job.subject.name}${original ? ` (${original})` : ''}. Рубрика: ${TOPIC_LABELS[job.topic]}. Дата випуску: ${job.date}.
Обов'язково охопи: ${team.settings.coverage[job.topic]}.
Розплануй ${STEPS} кроків уроку. Для кожного збери 7–10 фактів (мінімум ${MIN_FACTS}), щонайменше з двох джерел. Номери кроків і джерел рахуй з 1. У photoQueries дай для кроку 1–2 запити з 2–4 слів для пошуку фото у Wikimedia Commons: конкретне місце, людина, твір або предмет, англійською або мовою оригіналу. Змінні дані подавай «станом на» дату випуску.`;
  // Facts from a run that was stopped are kept, and only the gaps are searched again.
  const partialPath = `${job.dir}/1-research-partial.json`;
  let research = (await saved(store, partialPath, savedResearchSchema)) ?? unapproved;
  let problems: string[] = research ? researchProblems(research) : [];
  const checked = new Set<string>();
  const rejected: string[] = [];
  const consulted = new Set<string>();
  const links = new Map<string, number | undefined>();
  for (let round = 1; ; round += 1) {
    if (research && problems.length === 0) {
      log(`${label}: фактчекер перевіряє факти`);
      const verdict = await checkResearch(team, job, research, checked);
      for (const fact of research.facts) checked.add(normalise(fact.claim));
      for (const { claim, problem } of verdict.wrong) {
        log(`  вилучено факт: ${claim} — ${problem}`.slice(0, 400));
        rejected.push(`${claim} — ${problem}`);
      }
      const wrong = new Set(verdict.wrong.map((item) => item.claim));
      research = { ...research, facts: research.facts.filter((fact) => !wrong.has(fact.claim)) };
      problems = [...researchProblems(research), ...verdict.missing];
      if (problems.length === 0) return { ...research, approved: true };
      await save(store, partialPath, research);
    }
    for (const problem of problems) log(`  - ${problem}`);
    if (round > RESEARCH_ROUNDS) {
      throw new Error(`Дослідник не зібрав достатньо фактів. ${problems.join(' ')}`);
    }
    log(`${label}: дослідник збирає факти`);
    const refused = rejected.length > 0 ? `\n\nФактчекер відхилив, не повторюй:\n${bullets(rejected)}` : '';
    const answer = await team.ask('researcher', {
      name: 'research',
      input: research
        ? `${task}\n\nЧастину вже зібрано. Поверни ті самі кроки та лише НОВІ факти з новими джерелами, щоб закрити прогалини:\n${bullets(problems)}${refused}\n\nЗібрано:\n${JSON.stringify(research)}`
        : task,
      schema: researchSchema,
    });
    for (const url of answer.consulted) consulted.add(bareUrl(url));
    const fresh = await keepVerified(shop, answer.value, consulted, links);
    research = research ? merge(research, fresh) : fresh;
    await save(store, partialPath, research);
    problems = researchProblems(research);
    log(`  фактів: ${research.facts.length}, джерел: ${research.sources.length}`);
  }
}

/** The first checkpoint: nothing is written before the facts themselves are accepted. */
async function checkResearch(
  team: Team,
  job: Assignment,
  research: Research,
  checked: ReadonlySet<string>,
): Promise<{ wrong: { claim: string; problem: string }[]; missing: string[] }> {
  const again = checked.size > 0;
  const limit = team.settings.agents.factchecker.searches;
  const { value } = await team.ask('factchecker', {
    name: 'check_research',
    input: `Етап 1: дослідження. Рубрика: ${TOPIC_LABELS[job.topic]}. Тема: ${job.subject.name}. Станом на ${job.date}.
${again ? 'Перевір лише факти з позначкою НОВИЙ і чи закрито прогалини.' : `Звір факти з джерелами. Обов'язково мало бути охоплено: ${team.settings.coverage[job.topic]}.`}
factNumber: номер хибного або непідтвердженого факту, його буде вилучено. 0: бракує чогось суттєвого, без чого урок писати не можна.

Факти та джерела:
${factsWithSources(research, (claim) => again && !checked.has(normalise(claim)))}

Хибні думки: ${JSON.stringify(research.misconceptions ?? [])}
Матеріали для читання: ${JSON.stringify(research.furtherReading ?? [])}`,
    schema: researchCheckSchema,
    searches: again ? Math.ceil(limit / 2) : limit,
  });
  const serious = value.problems.filter((item) => item.serious);
  return {
    wrong: serious.flatMap(({ factNumber, problem }) => {
      const fact = research.facts[factNumber - 1];
      return fact ? [{ claim: fact.claim, problem }] : [];
    }),
    missing: serious.filter((item) => item.factNumber === 0).map((item) => item.problem),
  };
}

const details = ({ asOf, caveat }: Research['facts'][number]) =>
  `${asOf ? ` (станом на ${asOf})` : ''}${caveat ? ` (застереження: ${caveat})` : ''}`;

const factsWithSources = (research: Research, isNew: (claim: string) => boolean = () => false) =>
  research.facts
    .map((fact, index) => {
      const urls = fact.sourceNumbers.map((n) => research.sources[n - 1]!.url).join(' ');
      return `${index + 1}. ${isNew(fact.claim) ? 'НОВИЙ ' : ''}${fact.claim}${details(fact)} [${urls}]`;
    })
    .join('\n');

/** Drops sources that cannot be checked, and every fact that rested only on them. */
async function keepVerified(
  { checkLink, log }: Workshop,
  research: Research,
  consulted: ReadonlySet<string>,
  known: Map<string, number | undefined>,
): Promise<Research> {
  const sources = research.sources.map((item) => ({ ...item, url: withoutTracking(item.url) }));
  const works = await Promise.all(
    sources.map(({ url }) => {
      const once: LinkCheck = async () => {
        if (!known.has(url)) known.set(url, await checkLink(url));
        return known.get(url);
      };
      return linkWorks(url, once, consulted);
    }),
  );
  const kept = sources.filter((_, index) => works[index]);
  const dropped = sources.filter((_, index) => !works[index]);
  const newNumber = (n: number) => {
    const position = works[n - 1] ? kept.indexOf(sources[n - 1]!) : -1;
    return position >= 0 ? [position + 1] : [];
  };
  if (dropped.length > 0) log(`  вилучено джерел: ${dropped.map((item) => item.url).join(', ')}`);
  return {
    ...research,
    sources: kept,
    furtherReading: (research.furtherReading ?? []).flatMap((item) =>
      newNumber(item.sourceNumber).map((sourceNumber) => ({ ...item, sourceNumber })),
    ),
    facts: research.facts.flatMap((fact) => {
      const left = fact.sourceNumbers.flatMap(newNumber);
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
  const reading = (second.furtherReading ?? []).map((item) => ({
    ...item,
    sourceNumber: position[item.sourceNumber - 1]!,
  }));
  return {
    ...first,
    guidingQuestion: first.guidingQuestion || second.guidingQuestion,
    misconceptions: first.misconceptions?.length ? first.misconceptions : second.misconceptions,
    furtherReading: first.furtherReading?.length ? first.furtherReading : reading,
    sources,
    facts: [...first.facts, ...added],
  };
}

function researchProblems(research: Research): string[] {
  const problems = research.steps.flatMap((step, index) => {
    const count = research.facts.filter((fact) => fact.stepNumber === index + 1).length;
    return count >= MIN_FACTS
      ? []
      : [`Крок ${index + 1} «${step.heading}»: підтверджених фактів ${count}, треба ${MIN_FACTS}.`];
  });
  if (research.sources.length < MIN_SOURCES) problems.push('Замало робочих джерел.');
  if (!research.furtherReading?.length) problems.push('Немає матеріалу для самостійного читання.');
  return problems;
}

const factList = (research: Research) =>
  research.facts.map((fact, index) => `${index + 1}. [крок ${fact.stepNumber}] ${fact.claim}${details(fact)}`).join('\n');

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

const misconceptionsOf = ({ misconceptions }: Research) =>
  misconceptions?.length ? `Поширені хибні думки:\n${bullets(misconceptions)}\n` : '';

async function writeText(
  team: Team,
  job: Assignment,
  research: Research,
  correction?: { text: Text; problems: Problem[] },
): Promise<Text> {
  const { value } = await team.ask('writer', {
    name: 'text',
    input: `Тема: ${job.subject.name}. Рубрика: ${TOPIC_LABELS[job.topic]}. Дата випуску: ${job.date}.
${research.guidingQuestion ? `Головне запитання: ${research.guidingQuestion}\n` : ''}${misconceptionsOf(research)}План:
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
  research: Research,
  text: Text,
  correction?: { quiz: Quiz; problems: Problem[] },
): Promise<Quiz> {
  const { value } = await team.ask('quizmaker', {
    name: 'quiz',
    input: `Тема: ${job.subject.name}. Склади 5–7 запитань, щонайменше одне для кожного кроку. stepNumber рахуй з 1. Питай лише про те, що пояснено в тексті.
${misconceptionsOf(research)}${text.steps.map((step, index) => `Крок ${index + 1}. ${step.heading}\n${step.markdown}`).join('\n\n')}${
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
    if (step.markdown.length < 1200) add('text', n, 'Крок закороткий.', 'Розкрити повніше за фактами.');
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
  const asked = new Set(quiz.questions.map((question) => question.stepNumber));
  const silent = text.steps.flatMap((_step, index) => (asked.has(index + 1) ? [] : [index + 1]));
  if (silent.length > 0) {
    add('quiz', 0, `Немає запитань до кроків ${silent.join(', ')}.`, 'Охопити кожен крок.');
  }
  return problems;
}

async function checkFacts(
  team: Team,
  job: Assignment,
  research: Research,
  { text, quiz, photos }: { text: Text; quiz: Quiz; photos: Placed[] },
  { earlier, passed, newPhotos }: { earlier: Problem[]; passed: boolean; newPhotos: boolean },
): Promise<Problem[]> {
  const limit = team.settings.agents.factchecker.searches;
  const followUp = earlier.length > 0 || passed;
  const { value } = await team.ask('factchecker', {
    name: 'check',
    input: `Етап 2: готовий розділ. Рубрика: ${TOPIC_LABELS[job.topic]}. Тема: ${job.subject.name}. Станом на ${job.date}.
${
  passed
    ? 'Текст і запитання вже пройшли перевірку. Перевір лише фото.'
    : earlier.length > 0
    ? `Матеріал уже перевірено й виправлено. Перевір лише, чи усунуто ці проблеми і чи виправлення не додали нових помилок. Решту не перевіряй знову${newPhotos ? ', крім фото' : ''}.\n${bullets(earlier.map(describe))}`
    : `Перевір увесь матеріал і назви всі проблеми одразу. Обов'язково мало бути розкрито: ${team.settings.coverage[job.topic]}.`
}
part: text, quiz або photo. number: номер кроку чи запитання з 1 (для фото номер кроку), або 0, якщо йдеться про матеріал загалом. Оцінюй лише те, що побачить читач: текст, запитання й підписи. Помилки в переліку фактів дослідника читач не бачить, тож не називай їх, якщо в тексті все правильно.
Фото: ліцензію й автора вже перевірив код, і застосунок показує їх поруч. Запис «посилання» лише веде на сторінку оригіналу, нічого не відтворює й дозволу не потребує. serious: true став лише тоді, коли зображено не те або підпис хибний: таке фото буде вилучено без виправлення. Неповний підпис чи бажання додати ще одне фото познач false.

Факти дослідника та їхні джерела:
${factsWithSources(research)}

Текст:
${JSON.stringify(text)}

Запитання (correct — ключ):
${JSON.stringify(quiz)}

Фото:
${photos.map(({ stepNumber, media }) => `Крок ${stepNumber}, ${media.kind === 'link' ? 'посилання' : 'зображення'}: ${media.caption} | ${media.alt} | ${[media.creator, media.license, media.creditUrl ?? media.url].filter(Boolean).join(', ')}`).join('\n') || 'немає'}`,
    schema: checkSchema,
    searches: followUp ? Math.ceil(limit / 2) : limit,
  });
  return value.problems
    .filter((item) => item.serious)
    .map(({ part, number, problem, fix }) => {
      const count = part === 'quiz' ? quiz.questions.length : text.steps.length;
      return { part, number: number <= count ? number : 0, problem, fix };
    });
}

/** Calm reading, two minutes for a photo, the suggested source and one minute for a question. */
function minutesFor(text: Text, photos: Placed[], quiz: Quiz, reading: number): number {
  const words = text.steps.reduce((sum, step) => sum + step.markdown.split(/\s+/).length, 0);
  const total = words / 150 + photos.length * 2 + reading + quiz.questions.length;
  return Math.max(5, Math.round(total / 5) * 5);
}

function toSection(
  job: Assignment,
  research: Research,
  text: Text,
  quiz: Quiz,
  photos: Placed[],
): Section {
  const { id, topic, subject } = job;
  const perStep = text.steps.map((step) => [
    ...new Set(step.factNumbers.flatMap((n) => research.facts[n - 1]?.sourceNumbers ?? [])),
  ]);
  const reading = research.furtherReading ?? [];
  for (const { sourceNumber } of reading) {
    if (!perStep.at(-1)!.includes(sourceNumber)) perStep.at(-1)!.push(sourceNumber);
  }
  const readingList = reading.map(({ sourceNumber, passage, task, minutes }) => {
    const { title, url } = research.sources[sourceNumber - 1]!;
    const where = tidyText(passage).replace(/\.$/, '');
    return `- [${title.replace(/[[\]\n]/g, ' ')}](<${url}>): ${where}. ${tidyText(task)} (${minutes} хв)`;
  });
  const markdownOf = (markdown: string, index: number) =>
    index === text.steps.length - 1 && readingList.length > 0
      ? `${markdown}\n\n### Джерела та додаткові матеріали\n\n${readingList.join('\n')}`
      : markdown;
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
    minutes: minutesFor(text, photos, quiz, reading.reduce((sum, item) => sum + item.minutes, 0)),
    steps: text.steps.map((step, index) => ({
      id: `${id}-s${index + 1}`,
      heading: step.heading,
      markdown: markdownOf(step.markdown, index),
      mediaIds: photos.filter((item) => item.stepNumber === index + 1).map((item) => item.media.id),
      sourceIds: sourceIds(index + 1),
    })),
    media: photos.map((item) => item.media),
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
