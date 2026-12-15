import { useLiveQuery } from 'dexie-react-hooks';
import type { Issue } from '../contract/schema';
import { ErudytDb, type Extra, type Profile, type Progress } from '../data/db';
import { pragueDay, stepsReadOn } from '../data/progress';
import { createAttempt, historyFrom, type Attempt } from '../quiz/attempt';
import {
  eligibleSections,
  selectCumulative,
  selectDay,
  selectFullReview,
  selectMistakes,
  selectSection,
  selectWeekly,
  type AttemptMode,
  type Selection,
} from '../quiz/select';

const PROFILE_KEY = 'erudyt-profile';

export const profile: Profile = localStorage.getItem(PROFILE_KEY) === 'demo' ? 'demo' : 'real';
export const db = new ErudytDb(profile);

/** Reloads, so that no screen can keep data from the other database. */
export async function switchProfile(next: Profile): Promise<void> {
  if (next === 'demo') {
    const { demoIssues } = await import('../demo/issues');
    const demo = new ErudytDb('demo');
    await demo.issues.bulkPut(demoIssues);
    demo.close();
  }
  localStorage.setItem(PROFILE_KEY, next);
  location.hash = '#/';
  location.reload();
}

export interface Library {
  issues: Issue[];
  progress: Map<string, Progress>;
  attempts: Attempt[];
}

/** Adds later questions for reading and tests. The stored issue stays unchanged. */
function withExtras(issue: Issue, extras: readonly Extra[]): Issue {
  if (extras.length === 0) return issue;
  return {
    ...issue,
    sections: issue.sections.map((section) => {
      const stepIds = new Set(section.steps.map((step) => step.id));
      const added = extras
        .filter((extra) => extra.sectionId === section.id && stepIds.has(extra.question.stepId))
        .map((extra) => extra.question);
      return added.length > 0 ? { ...section, questions: [...section.questions, ...added] } : section;
    }),
  };
}

export function useLibrary(): Library | undefined {
  return useLiveQuery(async () => {
    const [stored, extras, progress, attempts] = await Promise.all([
      db.issues.orderBy('number').reverse().toArray(),
      db.extras.toArray(),
      db.progress.toArray(),
      db.attempts.orderBy('updatedAt').reverse().toArray(),
    ]);
    const issues = stored.map((issue) => withExtras(issue, extras));
    return { issues, progress: new Map(progress.map((item) => [item.sectionId, item])), attempts };
  });
}

export const isComplete = (library: Library, sectionId: string) =>
  library.progress.get(sectionId)?.completedAt !== undefined;

export const hasCompleted = (library: Library) =>
  [...library.progress.values()].some((item) => item.completedAt !== undefined);

/** Steps marked as read today, in Prague time. */
export const readToday = (library: Library) =>
  stepsReadOn(library.progress.values(), pragueDay(Date.now()));

/** Questions already asked today by the narrower tests. */
function askedToday(library: Library, modes: readonly AttemptMode[]): Set<string> {
  const today = pragueDay(Date.now());
  return new Set(
    library.attempts
      .filter((attempt) => modes.includes(attempt.mode) && pragueDay(attempt.startedAt) === today)
      .flatMap((attempt) => attempt.questions.map((item) => item.question.id)),
  );
}

function select(
  library: Library,
  mode: AttemptMode,
  issueId?: string,
  sectionId?: string,
): Selection {
  const completed = new Set(
    [...library.progress.keys()].filter((sectionId) => isComplete(library, sectionId)),
  );
  const eligible = eligibleSections(library.issues, completed);
  const history = historyFrom(library.attempts);
  const random = Math.random;
  if (mode === 'section') {
    if (!sectionId) throw new Error('Не вибрано розділ');
    return selectSection({ eligible, sectionId, history, random });
  }
  if (mode === 'day') {
    return selectDay({
      issues: library.issues,
      readStepIds: readToday(library),
      avoid: askedToday(library, ['section']),
      history,
      random,
    });
  }
  if (mode === 'mistakes') return selectMistakes({ eligible, history, random });
  if (mode === 'full-review') return selectFullReview({ eligible, history, random });
  if (mode === 'cumulative') {
    return selectCumulative({
      eligible,
      history,
      random,
      precedingWeeklyQuestionIds: askedToday(library, ['section', 'day', 'weekly', 'weekly-full']),
      ...(issueId ? { selectedIssueId: issueId } : {}),
    });
  }
  if (!issueId) throw new Error('Не вибрано випуск');
  return selectWeekly({
    eligible,
    issueId,
    full: mode === 'weekly-full',
    total: library.issues.find((issue) => issue.id === issueId)?.sections.length ?? 4,
    history,
    random,
    ...(sectionId ? { newlyCompletedSectionId: sectionId } : {}),
  });
}

/** Freezes a new test and saves it before the first question is shown. */
export async function startTest(
  library: Library,
  mode: AttemptMode,
  issueId?: string,
  sectionId?: string,
): Promise<string> {
  const attempt = createAttempt({
    id: crypto.randomUUID(),
    mode,
    selection: select(library, mode, issueId, sectionId),
    now: Date.now(),
    ...(issueId ? { issueId } : {}),
  });
  await db.attempts.add(attempt);
  return attempt.id;
}

/** Applies a change to the stored attempt, so a double tap cannot score twice. */
export async function updateAttempt(
  id: string,
  change: (attempt: Attempt) => Attempt,
): Promise<void> {
  await db.transaction('rw', db.attempts, async () => {
    const attempt = await db.attempts.get(id);
    if (!attempt) return;
    const next = change(attempt);
    if (next !== attempt) await db.attempts.put(next);
  });
}
