import type { AttemptMode, Coverage, FrozenQuestion, History, Selection } from './select';

export interface Answer {
  choiceId: string;
  correct: boolean;
  answeredAt: number;
}

export interface Attempt {
  id: string;
  mode: AttemptMode;
  /** The issue the test was started from. */
  issueId?: string;
  questions: FrozenQuestion[];
  /** Question ID → first answer. Never overwritten. */
  answers: Record<string, Answer>;
  currentIndex: number;
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
  coverage: Coverage;
}

export interface Score {
  correct: number;
  answered: number;
  total: number;
  percent: number;
}

export function createAttempt(options: {
  id: string;
  mode: AttemptMode;
  issueId?: string;
  selection: Selection;
  now: number;
}): Attempt {
  const { id, mode, issueId, selection, now } = options;
  if (selection.questions.length === 0) throw new Error('Немає доступних запитань');
  return {
    id,
    mode,
    ...(issueId ? { issueId } : {}),
    questions: selection.questions,
    answers: {},
    currentIndex: 0,
    startedAt: now,
    updatedAt: now,
    coverage: selection.coverage,
  };
}

/** Records the first answer to the current question. Repeated calls change nothing. */
export function answerCurrent(attempt: Attempt, choiceId: string, now: number): Attempt {
  const current = attempt.questions[attempt.currentIndex];
  if (!current || attempt.finishedAt !== undefined) return attempt;
  const { question } = current;
  if (attempt.answers[question.id]) return attempt;
  if (!question.choices.some((choice) => choice.id === choiceId)) {
    throw new Error('Невідомий варіант відповіді');
  }
  return {
    ...attempt,
    updatedAt: now,
    answers: {
      ...attempt.answers,
      [question.id]: { choiceId, correct: choiceId === question.correctChoiceId, answeredAt: now },
    },
  };
}

/** Moves on only after the current question is answered; finishes after the last one. */
export function advance(attempt: Attempt, now: number): Attempt {
  const current = attempt.questions[attempt.currentIndex];
  if (!current || attempt.finishedAt !== undefined || !attempt.answers[current.question.id]) {
    return attempt;
  }
  if (attempt.currentIndex === attempt.questions.length - 1) {
    return { ...attempt, updatedAt: now, finishedAt: now };
  }
  return { ...attempt, updatedAt: now, currentIndex: attempt.currentIndex + 1 };
}

export function scoreOf(attempt: Attempt): Score {
  const answers = Object.values(attempt.answers);
  const correct = answers.filter((answer) => answer.correct).length;
  const total = attempt.questions.length;
  return {
    correct,
    answered: answers.length,
    total,
    percent: total === 0 ? 0 : Math.round((correct / total) * 100),
  };
}

/** Rebuilds rotation and outstanding mistakes from saved attempts. */
export function historyFrom(attempts: readonly Attempt[]): History {
  const lastTestedAt = new Map<string, number>();
  const missed = new Set<string>();
  const seen = new Set<string>();
  attempts
    .flatMap((attempt) =>
      attempt.questions.flatMap((item) => {
        const answer = attempt.answers[item.question.id];
        return answer ? [{ item, answer }] : [];
      }),
    )
    .sort((a, b) => a.answer.answeredAt - b.answer.answeredAt)
    .forEach(({ item, answer }) => {
      lastTestedAt.set(item.sectionId, answer.answeredAt);
      seen.add(item.question.id);
      if (answer.correct) missed.delete(item.question.id);
      else missed.add(item.question.id);
    });
  return { lastTestedAt, missed, seen };
}
