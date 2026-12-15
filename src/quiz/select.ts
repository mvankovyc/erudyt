import type { Question, Topic } from '../contract/schema';

/** Returns a number in [0, 1). Injected so that tests are deterministic. */
export type Random = () => number;

export type AttemptMode = 'section' | 'day' | 'weekly' | 'weekly-full' | 'cumulative' | 'full-review' | 'mistakes';

export const SECTION_LIMIT = 5;
export const DAY_LIMIT = 10;
export const WEEKLY_LIMIT = 5;
export const WEEKLY_FULL_LIMIT = 12;
export const CUMULATIVE_LIMIT = 10;
export const REVIEW_BATCH_SIZE = 10;

/** A section the learner has explicitly completed. Unread sections never get here. */
export interface EligibleSection {
  issueId: string;
  sectionId: string;
  topic: Topic;
  questions: Question[];
}

export interface History {
  /** Section ID → time of the last answered question, in ms. */
  lastTestedAt: ReadonlyMap<string, number>;
  /** Questions with an uncleared mistake. */
  missed: ReadonlySet<string>;
  /** Every question answered before. */
  seen: ReadonlySet<string>;
}

/** Content is copied, so later edits to an issue never change a started test. */
export interface FrozenQuestion {
  issueId: string;
  sectionId: string;
  question: Question;
  choiceOrder: string[];
}

export interface Coverage {
  completed: number;
  covered: number;
  /** Completed sections that have no questions at all. */
  withoutQuestions: string[];
}

export interface Selection {
  questions: FrozenQuestion[];
  coverage: Coverage;
}

interface SectionLike {
  id: string;
  topic: Topic;
  steps: readonly { id: string }[];
  questions: Question[];
}

export function eligibleSections(
  issues: readonly { id: string; sections: readonly SectionLike[] }[],
  completedSectionIds: ReadonlySet<string>,
): EligibleSection[] {
  return issues.flatMap((issue) =>
    issue.sections
      .filter((section) => completedSectionIds.has(section.id))
      .map((section) => ({
        issueId: issue.id,
        sectionId: section.id,
        topic: section.topic,
        questions: section.questions,
      })),
  );
}

export function shuffle<T>(items: readonly T[], random: Random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/** Order within a section: not recently asked, then missed, then unseen, then the rest. */
function rankQuestions(
  section: EligibleSection,
  history: History,
  avoid: ReadonlySet<string>,
  random: Random,
): Question[] {
  const rank = (question: Question) =>
    (avoid.has(question.id) ? 10 : 0) +
    (history.missed.has(question.id) ? 0 : history.seen.has(question.id) ? 2 : 1);
  return shuffle(section.questions, random).sort((a, b) => rank(a) - rank(b));
}

function leastRecentlyTested(
  sections: readonly EligibleSection[],
  history: History,
  random: Random,
): EligibleSection[] {
  const time = (section: EligibleSection) =>
    history.lastTestedAt.get(section.sectionId) ?? Number.NEGATIVE_INFINITY;
  return shuffle(sections, random).sort((a, b) => {
    const left = time(a);
    const right = time(b);
    return left === right ? 0 : left < right ? -1 : 1;
  });
}

/** Takes one question per section per round, which keeps the test balanced. */
function drawRounds(
  ordered: readonly EligibleSection[],
  limit: number,
  history: History,
  avoid: ReadonlySet<string>,
  random: Random,
): FrozenQuestion[] {
  const queues = ordered.map((section) => ({
    section,
    queue: rankQuestions(section, history, avoid, random),
  }));
  const used = new Set<string>();
  const drawn: FrozenQuestion[] = [];

  const take = (allowAvoided: boolean) => {
    let progressed = true;
    while (drawn.length < limit && progressed) {
      progressed = false;
      for (const { section, queue } of queues) {
        if (drawn.length >= limit) break;
        const index = queue.findIndex(
          (question) => !used.has(question.id) && (allowAvoided || !avoid.has(question.id)),
        );
        if (index === -1) continue;
        const [question] = queue.splice(index, 1);
        used.add(question!.id);
        drawn.push(freeze(section, question!, random));
        progressed = true;
      }
    }
  };

  take(false);
  take(true);
  return drawn;
}

function freeze(section: EligibleSection, question: Question, random: Random): FrozenQuestion {
  return {
    issueId: section.issueId,
    sectionId: section.sectionId,
    question: structuredClone(question),
    choiceOrder: shuffle(question.choices.map((choice) => choice.id), random),
  };
}

function coverageOf(
  sections: readonly EligibleSection[],
  questions: readonly FrozenQuestion[],
): Coverage {
  return {
    completed: sections.length,
    covered: new Set(questions.map((item) => item.sectionId)).size,
    withoutQuestions: sections
      .filter((section) => section.questions.length === 0)
      .map((section) => section.sectionId),
  };
}

const withQuestions = (sections: readonly EligibleSection[]) =>
  sections.filter((section) => section.questions.length > 0);

/** Tests one issue. Pass only completed sections; other issues are ignored. */
export function selectWeekly(options: {
  eligible: readonly EligibleSection[];
  issueId: string;
  newlyCompletedSectionId?: string;
  full?: boolean;
  /** How many sections the issue has. Generated issues may have fewer than four. */
  total?: number;
  history: History;
  random: Random;
}): Selection {
  const { eligible, issueId, newlyCompletedSectionId, full = false, total = 4, history, random } = options;
  const own = eligible.filter((section) => section.issueId === issueId);
  if (full && own.length < total) {
    throw new Error('Повний тест за випуском доступний після завершення всіх розділів');
  }
  const ordered = leastRecentlyTested(withQuestions(own), history, random).sort(
    (a, b) =>
      Number(b.sectionId === newlyCompletedSectionId) -
      Number(a.sectionId === newlyCompletedSectionId),
  );
  const limit = full ? WEEKLY_FULL_LIMIT : WEEKLY_LIMIT;
  const questions = drawRounds(ordered, limit, history, new Set(), random);
  return { questions: shuffle(questions, random), coverage: coverageOf(own, questions) };
}

/** The short test at the end of one section's trail. */
export function selectSection(options: {
  eligible: readonly EligibleSection[];
  sectionId: string;
  history: History;
  random: Random;
}): Selection {
  const { eligible, sectionId, history, random } = options;
  const own = eligible.filter((section) => section.sectionId === sectionId);
  const questions = drawRounds(own, SECTION_LIMIT, history, new Set(), random);
  return { questions, coverage: coverageOf(own, questions) };
}

/** Tests everything marked as read on one day, even in unfinished sections. */
export function selectDay(options: {
  issues: readonly { id: string; sections: readonly SectionLike[] }[];
  readStepIds: ReadonlySet<string>;
  avoid?: ReadonlySet<string>;
  history: History;
  random: Random;
}): Selection {
  const { issues, readStepIds, avoid = new Set<string>(), history, random } = options;
  const read = issues.flatMap((issue) =>
    issue.sections
      .filter((section) => section.steps.some((step) => readStepIds.has(step.id)))
      .map((section) => ({
        issueId: issue.id,
        sectionId: section.id,
        topic: section.topic,
        questions: section.questions.filter((question) => readStepIds.has(question.stepId)),
      })),
  );
  const ordered = leastRecentlyTested(withQuestions(read), history, random);
  const questions = drawRounds(ordered, DAY_LIMIT, history, avoid, random);
  return { questions: shuffle(questions, random), coverage: coverageOf(read, questions) };
}

/** Tests every completed section across all issues. */
export function selectCumulative(options: {
  eligible: readonly EligibleSection[];
  selectedIssueId?: string;
  precedingWeeklyQuestionIds?: ReadonlySet<string>;
  limit?: number;
  history: History;
  random: Random;
}): Selection {
  const {
    eligible,
    selectedIssueId,
    precedingWeeklyQuestionIds = new Set<string>(),
    limit = CUMULATIVE_LIMIT,
    history,
    random,
  } = options;
  const rotation = leastRecentlyTested(withQuestions(eligible), history, random);

  // Reserve the first places so both the selected and another issue are represented.
  const reserved = [
    rotation.find((section) => section.issueId === selectedIssueId),
    rotation.find((section) => section.issueId !== selectedIssueId),
  ].filter((section): section is EligibleSection => section !== undefined);
  const ordered = [...reserved, ...rotation.filter((section) => !reserved.includes(section))];

  // Cover every section once before a second question from any section, even when a
  // section has nothing left except questions from the preceding weekly test.
  const firstRound = ordered.slice(0, limit).map((section) => {
    const [best] = rankQuestions(section, history, precedingWeeklyQuestionIds, random);
    return freeze(section, best!, random);
  });
  const taken = new Set(firstRound.map((item) => item.question.id));
  const remaining = ordered.map((section) => ({
    ...section,
    questions: section.questions.filter((question) => !taken.has(question.id)),
  }));
  const questions = [
    ...firstRound,
    ...drawRounds(
      remaining,
      limit - firstRound.length,
      history,
      precedingWeeklyQuestionIds,
      random,
    ),
  ];
  return { questions: shuffle(questions, random), coverage: coverageOf(eligible, questions) };
}

/** One question per completed section. Use batchOf to show it ten at a time. */
export function selectFullReview(options: {
  eligible: readonly EligibleSection[];
  history: History;
  random: Random;
}): Selection {
  const { eligible, history, random } = options;
  const questions = leastRecentlyTested(withQuestions(eligible), history, random).map((section) =>
    freeze(section, rankQuestions(section, history, new Set(), random)[0]!, random),
  );
  return { questions, coverage: coverageOf(eligible, questions) };
}

export function batchOf(currentIndex: number, total: number) {
  const start = Math.floor(currentIndex / REVIEW_BATCH_SIZE) * REVIEW_BATCH_SIZE;
  return {
    number: start / REVIEW_BATCH_SIZE + 1,
    count: Math.ceil(total / REVIEW_BATCH_SIZE),
    start,
    end: Math.min(start + REVIEW_BATCH_SIZE, total),
  };
}

/** Outstanding mistakes only. They are cleared by a later correct answer. */
export function selectMistakes(options: {
  eligible: readonly EligibleSection[];
  history: History;
  random: Random;
}): Selection {
  const { eligible, history, random } = options;
  const missed = eligible
    .map((section) => ({
      ...section,
      questions: section.questions.filter((question) => history.missed.has(question.id)),
    }))
    .filter((section) => section.questions.length > 0);
  const ordered = leastRecentlyTested(missed, history, random);
  const questions = drawRounds(ordered, CUMULATIVE_LIMIT, history, new Set(), random);
  return { questions, coverage: coverageOf(missed, questions) };
}
