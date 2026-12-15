import type { Issue, Section } from '../contract/schema';
import type { ErudytDb, Progress } from './db';

/** A step opens once the previous one is marked as read. Read steps stay open. */
export function isStepOpen(
  progress: Pick<Progress, 'completedStepIds' | 'completedAt'> | undefined,
  section: Pick<Section, 'steps'>,
  index: number,
): boolean {
  const step = section.steps[index];
  if (!step) return false;
  if (index === 0 || progress?.completedAt !== undefined) return true;
  const read = progress?.completedStepIds ?? [];
  return read.includes(step.id) || read.includes(section.steps[index - 1]!.id);
}

/**
 * A section opens once the previous one in its issue is finished.
 * A section started before this rule existed stays open, so no progress is lost.
 */
export function isSectionOpen(
  progress: ReadonlyMap<string, Pick<Progress, 'completedAt'>>,
  issue: Pick<Issue, 'sections'>,
  sectionId: string,
): boolean {
  const index = issue.sections.findIndex((section) => section.id === sectionId);
  if (index === -1) return false;
  if (index === 0 || progress.has(sectionId)) return true;
  return progress.get(issue.sections[index - 1]!.id)?.completedAt !== undefined;
}

/** Calendar day in Prague, for example «2026-12-19». */
export const pragueDay = (time: number): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(time);

export function stepsReadOn(progress: Iterable<Progress>, day: string): Set<string> {
  return new Set(
    [...progress].flatMap((item) =>
      Object.entries(item.readAt)
        .filter(([, time]) => pragueDay(time) === day)
        .map(([stepId]) => stepId),
    ),
  );
}

/** Saves the reading place. Opening a step does not mark it learned. */
export async function openStep(
  db: ErudytDb,
  issueId: string,
  section: Section,
  stepId: string,
  now = Date.now(),
): Promise<void> {
  if (!section.steps.some((step) => step.id === stepId)) throw new Error('Крок не знайдено');
  await db.transaction('rw', db.progress, async () => {
    const saved = await db.progress.get(section.id);
    const index = section.steps.findIndex((step) => step.id === stepId);
    if (!isStepOpen(saved, section, index)) throw new Error('Спершу прочитайте попередній крок');
    await db.progress.put({
      completedStepIds: [],
      rereadStepIds: [],
      readAt: {},
      ...saved,
      sectionId: section.id,
      issueId,
      lastStepId: stepId,
      updatedAt: now,
    });
  });
}

/** Marks a step learned when the learner moves on from it. */
export async function completeStep(
  db: ErudytDb,
  issueId: string,
  section: Section,
  stepId: string,
  now = Date.now(),
): Promise<void> {
  const index = section.steps.findIndex((step) => step.id === stepId);
  if (index === -1) throw new Error('Крок не знайдено');
  const next = section.steps[index + 1];
  await db.transaction('rw', db.progress, async () => {
    const saved = await db.progress.get(section.id);
    if (!isStepOpen(saved, section, index)) throw new Error('Спершу прочитайте попередній крок');
    await db.progress.put({
      ...saved,
      sectionId: section.id,
      issueId,
      lastStepId: next?.id ?? stepId,
      completedStepIds: [...new Set([...(saved?.completedStepIds ?? []), stepId])],
      readAt: { [stepId]: now, ...saved?.readAt },
      rereadStepIds: (saved?.rereadStepIds ?? []).filter((id) => id !== stepId),
      updatedAt: now,
    });
  });
}

/** The explicit «Завершити розділ» action on the last step. */
export async function completeSection(
  db: ErudytDb,
  issueId: string,
  section: Section,
  now = Date.now(),
): Promise<void> {
  await db.transaction('rw', db.progress, async () => {
    const saved = await db.progress.get(section.id);
    await db.progress.put({
      sectionId: section.id,
      issueId,
      lastStepId: section.steps.at(-1)!.id,
      completedStepIds: section.steps.map((step) => step.id),
      rereadStepIds: [],
      readAt: {
        ...Object.fromEntries(section.steps.map((step) => [step.id, now])),
        ...saved?.readAt,
      },
      completedAt: saved?.completedAt ?? now,
      updatedAt: now,
    });
  });
}

export interface ResumePoint {
  issue: Issue;
  section: Section;
  stepId: string;
  stepNumber: number;
}

/** The most recently read unfinished section. New issues cannot displace it. */
export function resumePoint(
  issues: readonly Issue[],
  progress: readonly Progress[],
): ResumePoint | undefined {
  const unfinished = progress
    .filter((item) => item.completedAt === undefined)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  for (const item of unfinished) {
    const issue = issues.find((candidate) => candidate.id === item.issueId);
    const section = issue?.sections.find((candidate) => candidate.id === item.sectionId);
    if (!issue || !section) continue;
    const index = Math.max(
      0,
      section.steps.findIndex((step) => step.id === item.lastStepId),
    );
    return { issue, section, stepId: section.steps[index]!.id, stepNumber: index + 1 };
  }
  return undefined;
}
