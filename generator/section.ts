import { z } from 'zod';
import type { Section, Topic } from '../src/contract/schema';
import type { Store, Team } from './agents';
import { bareUrl, linkWorks, withoutTracking, type LinkCheck } from './links';
import { choosePhotos, placedSchema, type Placed, type PhotoTools } from './photoEditor';
import { englishName, TOPIC_NAMES, type Subject } from './topics';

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
const STYLE_ROUNDS = 2;

const numbers = z.array(z.number().int()).min(1);

const readingSchema = z.object({
  sourceNumber: z.number().int(),
  passage: z.string(),
  about: z.string(),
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

const PARTS = { text: 'Step', quiz: 'Question', photo: 'Photo of step' };
const describe = (item: Problem) =>
  `${PARTS[item.part]} ${item.number || '(overall)'}: ${item.problem} Fix: ${item.fix}`;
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
  const label = `${TOPIC_NAMES[job.topic]} “${englishName(job.subject)}”`;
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
    log(`${label}: the writer is writing`);
    text = await withoutTasks(shop, job, research, await writeText(team, job, research));
    await save(store, path('2-text'), text);
  }
  if (shop.stopAfter === 'text') return { problems: [] };

  let photos = await saved(store, path('3-photos'), placedSchema);
  let newPhotos = !photos;
  if (!photos) {
    log(`${label}: the photo editor is choosing photos`);
    photos = await choosePhotos(shop, job.id, text.steps, photoQueries(research, job));
    // Without photos nothing is saved, so a later run looks again.
    if (photos.length > 0) await save(store, path('3-photos'), photos);
  }

  let quiz = await saved(store, path('4-quiz'), quizSchema);
  if (!quiz) {
    log(`${label}: the quiz maker is writing questions`);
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
      log(`${label}: correction ${corrections}`);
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
      log(`${label}: the fact-checker is checking`);
      const found = await checkFacts(team, job, research, { text, quiz, photos }, {
        earlier: reviewed,
        passed,
        newPhotos,
      });
      newPhotos = false;
      const wrong = found.filter((item) => item.part === 'photo');
      if (wrong.length > 0) {
        // A doubtful photo is simply left out. That needs no other agent.
        for (const item of wrong) log(`  removed: ${describe(item).slice(0, 400)}`);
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
  const task = `Subject: ${job.subject.name}${original ? ` (${original})` : ''}. Category: ${TOPIC_NAMES[job.topic]}. Publication date: ${job.date}.
It has to cover: ${team.settings.coverage[job.topic]}.
Plan ${STEPS} lesson steps. For each one collect 7–10 facts (at least ${MIN_FACTS}) from at least two sources. Count steps and sources from 1. In photoQueries give 1–2 queries of 2–4 words per step for a photo search on Wikimedia Commons: a specific place, person, work or object, in English or the original language. Give changing figures as of the publication date.`;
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
      log(`${label}: the fact-checker is checking the facts`);
      const verdict = await checkResearch(team, job, research, checked);
      for (const fact of research.facts) checked.add(normalise(fact.claim));
      for (const { claim, problem } of verdict.wrong) {
        log(`  fact removed: ${claim} — ${problem}`.slice(0, 400));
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
      throw new Error(`The researcher did not collect enough facts. ${problems.join(' ')}`);
    }
    log(`${label}: the researcher is collecting facts`);
    const refused = rejected.length > 0 ? `\n\nRejected by the fact-checker, do not repeat:\n${bullets(rejected)}` : '';
    const answer = await team.ask('researcher', {
      name: 'research',
      input: research
        ? `${task}\n\nPart of this has already been collected. Return the same steps and only NEW facts with new sources that close these gaps:\n${bullets(problems)}${refused}\n\nCollected:\n${JSON.stringify(research)}`
        : task,
      schema: researchSchema,
    });
    for (const url of answer.consulted) consulted.add(bareUrl(url));
    const fresh = await keepVerified(shop, answer.value, consulted, links);
    research = research ? merge(research, fresh) : fresh;
    await save(store, partialPath, research);
    problems = researchProblems(research);
    log(`  facts: ${research.facts.length}, sources: ${research.sources.length}`);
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
    input: `Stage 1: research. Category: ${TOPIC_NAMES[job.topic]}. Subject: ${job.subject.name}. As of ${job.date}.
${again ? 'Check only the facts marked NEW and whether the gaps are closed.' : `Compare the facts with their sources. The research had to cover: ${team.settings.coverage[job.topic]}.`}
factNumber: the number of a false or unsupported fact, which will be removed. 0: something essential is missing, and the lesson cannot be written without it.

Facts and sources:
${factsWithSources(research, (claim) => again && !checked.has(normalise(claim)))}

Misconceptions: ${JSON.stringify(research.misconceptions ?? [])}
Further reading: ${JSON.stringify(research.furtherReading ?? [])}`,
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
  `${asOf ? ` (as of ${asOf})` : ''}${caveat ? ` (caveat: ${caveat})` : ''}`;

const factsWithSources = (research: Research, isNew: (claim: string) => boolean = () => false) =>
  research.facts
    .map((fact, index) => {
      const urls = fact.sourceNumbers.map((n) => research.sources[n - 1]!.url).join(' ');
      return `${index + 1}. ${isNew(fact.claim) ? 'NEW ' : ''}${fact.claim}${details(fact)} [${urls}]`;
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
  if (dropped.length > 0) log(`  sources removed: ${dropped.map((item) => item.url).join(', ')}`);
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
      : [`Step ${index + 1} “${step.heading}”: ${count} confirmed facts, ${MIN_FACTS} needed.`];
  });
  if (research.sources.length < MIN_SOURCES) problems.push('Too few working sources.');
  if (!research.furtherReading?.length) problems.push('There is no further reading.');
  return problems;
}

const factList = (research: Research) =>
  research.facts.map((fact, index) => `${index + 1}. [step ${fact.stepNumber}] ${fact.claim}${details(fact)}`).join('\n');

const tidyText = (markdown: string) =>
  markdown.replace(/\s*\((?:\[[^\]]+\]\(https?:[^\s)]+\)[\s,;]*)+\)/g, '').trim();

/** «Знайдіть», «уявіть», «прикрийте»: polite commands. Quoted speech may contain them. */
const COMMAND = /(?<![\p{L}’'])(?!навіть(?!\p{L}))[\p{L}’']{2,}(?:іть|йте|ьте|жте|чте|вірте)(?!\p{L})/giu;
export const commandsIn = (text: string): string[] =>
  text.replace(/«[^»]*»/g, '').match(COMMAND) ?? [];

/** Lessons are stories, so steps that give the reader tasks are written again. */
async function withoutTasks(
  shop: Workshop,
  job: Assignment,
  research: Research,
  text: Text,
): Promise<Text> {
  for (let attempt = 1; ; attempt += 1) {
    const problems = text.steps.flatMap((step, index): Problem[] => {
      const found = commandsIn(`${step.heading} ${step.markdown}`);
      if (found.length === 0) return [];
      return [
        {
          part: 'text',
          number: index + 1,
          problem: `It tells the reader what to do: ${[...new Set(found)].join(', ')}.`,
          fix: 'Rewrite the step as a narration of the same facts, without commands, tasks or questions to the reader.',
        },
      ];
    });
    if (problems.length === 0) return text;
    shop.log(`  steps with tasks for the reader: ${problems.map((item) => item.number).join(', ')}`);
    // Style alone never blocks an issue.
    if (attempt > STYLE_ROUNDS) return text;
    text = await writeText(shop.team, job, research, { text, problems });
  }
}

/** Takes over only the flagged items, so a correction cannot spoil what has passed. */
function onlyFlagged<T>(before: T[], after: T[], problems: Problem[], part: Problem['part']): T[] {
  const flagged = new Set(problems.filter((item) => item.part === part).map((item) => item.number));
  if (flagged.has(0)) return after;
  return before.map((item, index) => (flagged.has(index + 1) ? (after[index] ?? item) : item));
}

const problemsOf = (problems: Problem[], part: Problem['part']) =>
  bullets(problems.filter((item) => item.part === part).map(describe));

const misconceptionsOf = ({ misconceptions }: Research) =>
  misconceptions?.length ? `Common misconceptions:\n${bullets(misconceptions)}\n` : '';

async function writeText(
  team: Team,
  job: Assignment,
  research: Research,
  correction?: { text: Text; problems: Problem[] },
): Promise<Text> {
  const { value } = await team.ask('writer', {
    name: 'text',
    input: `Subject: ${job.subject.name}. Category: ${TOPIC_NAMES[job.topic]}. Publication date: ${job.date}.
${research.guidingQuestion ? `Guiding question: ${research.guidingQuestion}\n` : ''}${misconceptionsOf(research)}Plan:
${research.steps.map((step, index) => `${index + 1}. ${step.heading}: ${step.about}`).join('\n')}

Facts (the only thing you may rely on; list the numbers you used in factNumbers):
${factList(research)}${
      correction
        ? `\n\nThe text already exists. Correct only the steps named here and return the rest word for word.\nProblems:\n${problemsOf(correction.problems, 'text')}\n\nText:\n${JSON.stringify(correction.text)}`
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
    input: `Subject: ${job.subject.name}. Write 5–7 questions in Ukrainian, at least one for every step. Count stepNumber from 1. Ask only about what the text explains.
${misconceptionsOf(research)}${text.steps.map((step, index) => `Step ${index + 1}. ${step.heading}\n${step.markdown}`).join('\n\n')}${
      correction
        ? `\n\nThe questions already exist. Correct only those named here and return the rest word for word in the same order.\nProblems:\n${problemsOf(correction.problems, 'quiz')}\n\nQuestions:\n${JSON.stringify(correction.quiz)}`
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
      add('text', n, 'It names a fact that does not exist.', 'Use numbers from the list of facts.');
    }
    if (/<[a-z/]/i.test(step.markdown)) add('text', n, 'It contains HTML.', 'Use plain Markdown.');
    if (step.markdown.length < 1200) add('text', n, 'The step is too short.', 'Explain more, using the facts.');
  });
  const prompts = new Set<string>();
  quiz.questions.forEach((question, index) => {
    const n = index + 1;
    if (!text.steps[question.stepNumber - 1]) {
      add('quiz', n, 'It names a step that does not exist.', 'Name the step that contains the answer.');
    }
    const choices = [question.correct, ...question.wrong].map(normalise);
    if (new Set(choices).size !== choices.length) {
      add('quiz', n, 'Some choices are the same.', 'Make all choices different.');
    }
    const prompt = normalise(question.prompt);
    if (prompts.has(prompt)) add('quiz', n, 'The question is repeated.', 'Ask about something else.');
    prompts.add(prompt);
  });
  const asked = new Set(quiz.questions.map((question) => question.stepNumber));
  const silent = text.steps.flatMap((_step, index) => (asked.has(index + 1) ? [] : [index + 1]));
  if (silent.length > 0) {
    add('quiz', 0, `No questions for steps ${silent.join(', ')}.`, 'Cover every step.');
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
    input: `Stage 2: the finished section. Category: ${TOPIC_NAMES[job.topic]}. Subject: ${job.subject.name}. As of ${job.date}.
${
  passed
    ? 'The text and the questions have already passed. Check only the photos.'
    : earlier.length > 0
    ? `The material has been checked and corrected. Check only whether these problems are gone and whether the corrections added new mistakes. Do not check the rest again${newPhotos ? ', except the photos' : ''}.\n${bullets(earlier.map(describe))}`
    : `Check all the material and name every problem at once. It had to cover: ${team.settings.coverage[job.topic]}.`
}
part: text, quiz or photo. number: the step or question number from 1 (the step number for a photo), or 0 for the material as a whole. Lessons are narrations: never ask for tasks, exercises or viewing instructions. Judge only what the reader will see: the text, the questions and the captions. The reader never sees the list of facts, so do not report mistakes in it if the text is right.
Photos: code has already checked the licence and the creator, and the app shows them next to the photo. A “link” entry only leads to the page of the original, reproduces nothing and needs no permission. Use serious: true only if the picture shows the wrong thing or the caption is false: such a photo is removed without a correction. Mark an incomplete caption or a wish for another photo false.

The researcher's facts and their sources:
${factsWithSources(research)}

Text:
${JSON.stringify(text)}

Questions (correct is the key):
${JSON.stringify(quiz)}

Further reading with links, which code shows under the last step (never ask the writer to add it):
${readingLines(research).join('\n') || 'none'}

Photos:
${photos.map(({ stepNumber, media }) => `Step ${stepNumber}, ${media.kind === 'link' ? 'link' : 'image'}: ${media.caption} | ${media.alt} | ${[media.creator, media.license, media.creditUrl ?? media.url].filter(Boolean).join(', ')}`).join('\n') || 'none'}`,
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

/** Code puts these under the last step, so the writer and the reader never depend on a model. */
const readingLines = (research: Research) =>
  (research.furtherReading ?? []).map(({ sourceNumber, passage, about, minutes }) => {
    const { title, url } = research.sources[sourceNumber - 1]!;
    const where = tidyText(passage).replace(/\.$/, '');
    return `- [${tidyText(title).replace(/[[\]\n]/g, ' ')}](<${url}>): ${where}. ${tidyText(about)} (${minutes} хв)`;
  });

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
  const readingList = readingLines(research);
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
    sources: used.map((n, index) => ({ id: `src${index + 1}`, ...research.sources[n - 1]!, title: tidyText(research.sources[n - 1]!.title) })),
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
