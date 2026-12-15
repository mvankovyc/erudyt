import { describe, expect, it } from 'vitest';
import { TOPICS, type Question, type Topic } from '../contract/schema';
import {
  batchOf,
  eligibleSections,
  selectCumulative,
  selectDay,
  selectFullReview,
  selectMistakes,
  selectSection,
  selectWeekly,
  type History,
  type Random,
} from './select';

function seeded(seed: number): Random {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

const question = (sectionId: string, n: number): Question => ({
  id: `${sectionId}-q${n}`,
  revision: 1,
  stepId: `${sectionId}-s1`,
  prompt: `Запитання ${n}`,
  choices: [
    { id: 'a', text: 'А' },
    { id: 'b', text: 'Б' },
    { id: 'c', text: 'В' },
  ],
  correctChoiceId: 'a',
  explanation: 'Пояснення',
  sourceIds: [],
});

const issue = (n: number, perSection = 5) => ({
  id: `issue-${n}`,
  sections: TOPICS.map((topic: Topic) => ({
    id: `i${n}-${topic}`,
    topic,
    steps: [{ id: `i${n}-${topic}-s1` }, { id: `i${n}-${topic}-s2` }],
    questions: Array.from({ length: perSection }, (_, q) => question(`i${n}-${topic}`, q + 1)),
  })),
});

const noHistory: History = { lastTestedAt: new Map(), missed: new Set(), seen: new Set() };
const ids = (selection: { questions: { question: Question }[] }) =>
  selection.questions.map((item) => item.question.id);
const sectionsOf = (selection: { questions: { sectionId: string }[] }) =>
  new Set(selection.questions.map((item) => item.sectionId));
const seeds = Array.from({ length: 50 }, (_, i) => i + 1);

const issueOneDone = TOPICS.map((topic) => `i1-${topic}`);

describe('Chanel scenario', () => {
  const issues = [issue(1), issue(2)];
  const chanel = eligibleSections(issues, new Set([...issueOneDone, 'i2-fashion']));

  it.each(seeds)('keeps unread sections out (seed %i)', (seed) => {
    const random = seeded(seed);
    const weekly = selectWeekly({
      eligible: chanel,
      issueId: 'issue-2',
      newlyCompletedSectionId: 'i2-fashion',
      history: noHistory,
      random,
    });
    expect(sectionsOf(weekly)).toEqual(new Set(['i2-fashion']));

    const review = selectFullReview({ eligible: chanel, history: noHistory, random });
    expect(sectionsOf(review)).toEqual(new Set([...issueOneDone, 'i2-fashion']));
    expect(review.coverage).toMatchObject({ completed: 5, covered: 5 });

    const cumulative = selectCumulative({
      eligible: chanel,
      selectedIssueId: 'issue-2',
      history: noHistory,
      random,
    });
    for (const unread of ['i2-country', 'i2-art', 'i2-science']) {
      expect(sectionsOf(cumulative)).not.toContain(unread);
    }
  });

  it('adds Klimt after it is finished', () => {
    const eligible = eligibleSections(
      issues,
      new Set([...issueOneDone, 'i2-fashion', 'i2-art']),
    );
    const weekly = selectWeekly({
      eligible,
      issueId: 'issue-2',
      newlyCompletedSectionId: 'i2-art',
      history: noHistory,
      random: seeded(1),
    });
    expect(sectionsOf(weekly)).toEqual(new Set(['i2-fashion', 'i2-art']));
    const review = selectFullReview({ eligible, history: noHistory, random: seeded(1) });
    expect(review.coverage.covered).toBe(6);
  });
});

describe('weekly test', () => {
  it('balances a full test across all four sections', () => {
    const eligible = eligibleSections([issue(1)], new Set(issueOneDone));
    const full = selectWeekly({
      eligible,
      issueId: 'issue-1',
      full: true,
      history: noHistory,
      random: seeded(3),
    });
    expect(full.questions).toHaveLength(12);
    for (const sectionId of issueOneDone) {
      expect(full.questions.filter((item) => item.sectionId === sectionId)).toHaveLength(3);
    }
  });

  it('refuses a full test before all sections are complete', () => {
    const eligible = eligibleSections([issue(1)], new Set(['i1-art']));
    expect(() =>
      selectWeekly({
        eligible,
        issueId: 'issue-1',
        full: true,
        history: noHistory,
        random: seeded(1),
      }),
    ).toThrow();
  });

  it('shortens the test for a small bank without duplicates', () => {
    const eligible = eligibleSections([issue(1, 1)], new Set(['i1-art', 'i1-science']));
    const weekly = selectWeekly({
      eligible,
      issueId: 'issue-1',
      history: noHistory,
      random: seeded(1),
    });
    expect(ids(weekly).sort()).toEqual(['i1-art-q1', 'i1-science-q1']);
  });
});

describe('cumulative test', () => {
  const issues = [issue(1), issue(2), issue(3), issue(4)];
  const everything = new Set(issues.flatMap((item) => item.sections.map((s) => s.id)));

  it.each(seeds)('represents the selected and another issue, no duplicates (seed %i)', (seed) => {
    const selection = selectCumulative({
      eligible: eligibleSections(issues, everything),
      selectedIssueId: 'issue-4',
      // The selected issue was tested most recently, so rotation alone would skip it.
      history: { ...noHistory, lastTestedAt: new Map(issues[3]!.sections.map((s) => [s.id, 99])) },
      random: seeded(seed),
    });
    const issueIds = new Set(selection.questions.map((item) => item.issueId));
    expect(selection.questions).toHaveLength(10);
    expect(new Set(ids(selection)).size).toBe(10);
    expect(issueIds).toContain('issue-4');
    expect(issueIds.size).toBeGreaterThan(1);
  });

  it('takes the least recently tested sections first', () => {
    const eligible = eligibleSections([issue(1)], new Set(issueOneDone));
    const selection = selectCumulative({
      eligible,
      limit: 2,
      history: {
        ...noHistory,
        lastTestedAt: new Map([
          ['i1-country', 40],
          ['i1-fashion', 10],
          ['i1-art', 30],
          ['i1-science', 20],
        ]),
      },
      random: seeded(5),
    });
    expect(sectionsOf(selection)).toEqual(new Set(['i1-fashion', 'i1-science']));
  });

  it('favours missed questions', () => {
    const selection = selectCumulative({
      eligible: eligibleSections([issue(1)], new Set(['i1-art'])),
      limit: 1,
      history: { ...noHistory, missed: new Set(['i1-art-q4']), seen: new Set(['i1-art-q4']) },
      random: seeded(8),
    });
    expect(ids(selection)).toEqual(['i1-art-q4']);
  });

  it('uses fresh questions before repeating the preceding weekly ones', () => {
    const eligible = eligibleSections([issue(1)], new Set(['i1-art']));
    const preceding = new Set(['i1-art-q1', 'i1-art-q2', 'i1-art-q3']);
    const pick = (limit: number) =>
      ids(
        selectCumulative({
          eligible,
          precedingWeeklyQuestionIds: preceding,
          limit,
          history: noHistory,
          random: seeded(2),
        }),
      );
    expect(pick(2).sort()).toEqual(['i1-art-q4', 'i1-art-q5']);
    expect(pick(10)).toHaveLength(5);
  });

  it('reports completed sections without questions', () => {
    const empty = issue(1);
    empty.sections[0]!.questions = [];
    const selection = selectCumulative({
      eligible: eligibleSections([empty], new Set(issueOneDone)),
      history: noHistory,
      random: seeded(1),
    });
    expect(selection.coverage).toEqual({
      completed: 4,
      covered: 3,
      withoutQuestions: ['i1-country'],
    });
  });
});

describe('frozen questions', () => {
  it('keeps the original wording when the issue changes', () => {
    const source = issue(1);
    const selection = selectFullReview({
      eligible: eligibleSections([source], new Set(['i1-art'])),
      history: noHistory,
      random: seeded(1),
    });
    source.sections[2]!.questions.forEach((item) => {
      item.prompt = 'Змінено';
      item.revision = 2;
    });
    expect(selection.questions[0]!.question.revision).toBe(1);
    expect(selection.questions[0]!.question.prompt).not.toBe('Змінено');
    expect([...selection.questions[0]!.choiceOrder].sort()).toEqual(['a', 'b', 'c']);
  });
});

it('splits a full review into batches of ten', () => {
  expect(batchOf(0, 12)).toEqual({ number: 1, count: 2, start: 0, end: 10 });
  expect(batchOf(10, 12)).toEqual({ number: 2, count: 2, start: 10, end: 12 });
});

it('practises only outstanding mistakes', () => {
  const selection = selectMistakes({
    eligible: eligibleSections([issue(1)], new Set(['i1-art', 'i1-science'])),
    history: { ...noHistory, missed: new Set(['i1-art-q2', 'i1-country-q1']) },
    random: seeded(1),
  });
  expect(ids(selection)).toEqual(['i1-art-q2']);
});

it('keeps the section test inside one section', () => {
  const selection = selectSection({
    eligible: eligibleSections([issue(1)], new Set(issueOneDone)),
    sectionId: 'i1-art',
    history: noHistory,
    random: seeded(1),
  });
  expect(selection.questions).toHaveLength(5);
  expect(sectionsOf(selection)).toEqual(new Set(['i1-art']));
});

it('asks in the daily test only about steps read that day', () => {
  const source = issue(1);
  // The second step of the art section has not been read yet.
  source.sections[2]!.questions[0]!.stepId = 'i1-art-s2';
  const selection = selectDay({
    issues: [source],
    readStepIds: new Set(['i1-art-s1', 'i1-science-s1']),
    history: noHistory,
    random: seeded(4),
  });
  expect(sectionsOf(selection)).toEqual(new Set(['i1-art', 'i1-science']));
  expect(ids(selection)).not.toContain('i1-art-q1');
  expect(selection.questions).toHaveLength(9);
  expect(selection.coverage).toMatchObject({ completed: 2, covered: 2 });
});
