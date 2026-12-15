import { expect, it } from 'vitest';
import type { FrozenQuestion } from './select';
import { advance, answerCurrent, createAttempt, historyFrom, scoreOf } from './attempt';

const frozen = (id: string, sectionId = 'art'): FrozenQuestion => ({
  issueId: 'issue-1',
  sectionId,
  choiceOrder: ['b', 'a'],
  question: {
    id,
    revision: 1,
    stepId: 's1',
    prompt: 'Запитання',
    choices: [
      { id: 'a', text: 'А' },
      { id: 'b', text: 'Б' },
    ],
    correctChoiceId: 'a',
    explanation: 'Пояснення',
    sourceIds: [],
  },
});

const start = (id: string, now: number, questions = [frozen('q1'), frozen('q2')]) =>
  createAttempt({
    id,
    mode: 'weekly',
    selection: { questions, coverage: { completed: 1, covered: 1, withoutQuestions: [] } },
    now,
  });

it('keeps the first answer and scores it once', () => {
  let attempt = answerCurrent(start('one', 0), 'b', 1);
  attempt = answerCurrent(attempt, 'a', 2);
  expect(attempt.answers['q1']).toEqual({ choiceId: 'b', correct: false, answeredAt: 1 });
  expect(scoreOf(attempt)).toEqual({ correct: 0, answered: 1, total: 2, percent: 0 });
});

it('does not advance past an unanswered question', () => {
  const attempt = start('one', 0);
  expect(advance(attempt, 1)).toBe(attempt);
});

it('finishes after the last question and then stays unchanged', () => {
  let attempt = start('one', 0);
  attempt = advance(answerCurrent(attempt, 'a', 1), 2);
  expect(attempt.currentIndex).toBe(1);
  attempt = advance(answerCurrent(attempt, 'b', 3), 4);
  expect(attempt.finishedAt).toBe(4);
  expect(scoreOf(attempt).percent).toBe(50);
  expect(answerCurrent(attempt, 'a', 5)).toBe(attempt);
});

it('clears a mistake only after a later correct answer', () => {
  const wrong = answerCurrent(start('one', 0), 'b', 10);
  const right = answerCurrent(start('two', 0), 'a', 20);
  expect(historyFrom([wrong]).missed).toEqual(new Set(['q1']));
  expect(historyFrom([right, wrong]).missed).toEqual(new Set());
  expect(historyFrom([right, wrong]).lastTestedAt.get('art')).toBe(20);
});

it('refuses to start an empty test', () => {
  expect(() => start('one', 0, [])).toThrow('Немає доступних запитань');
});
