import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { isUnlocked } from '../contract/schema';
import { issueOne, issueTwo } from '../fixtures/issues';
import { syncSchema } from '../contract/content';
import { answerCurrent, createAttempt } from '../quiz/attempt';
import { buildSyncFile } from './sync';
import { createBackup, readBackup, restoreBackup } from './backup';
import { ErudytDb } from './db';
import { applyImport, parseIssueJson, planImport } from './importIssue';
import {
  completeSection,
  completeStep,
  isSectionOpen,
  openStep,
  pragueDay,
  resumePoint,
  stepsReadOn,
} from './progress';

let db: ErudytDb;
beforeEach(() => {
  db = new ErudytDb('real');
});
afterEach(async () => {
  await db.delete();
});

it('round-trips an issue through JSON', () => {
  expect(parseIssueJson(JSON.stringify(issueOne))).toEqual({ ok: true, issue: issueOne });
});

it('names the exact field that is wrong', () => {
  const broken = structuredClone(issueOne);
  broken.sections[1]!.questions[0]!.correctChoiceId = 'z';
  const result = parseIssueJson(JSON.stringify(broken));
  expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([
    'sections.1.questions.0.correctChoiceId',
  ]);
});

it.each(['javascript:alert(1)', 'http://example.org/', 'data:text/html,x'])(
  'rejects the unsafe URL %s',
  (url) => {
    const broken = structuredClone(issueOne);
    broken.sections[0]!.sources[0]!.url = url;
    expect(parseIssueJson(JSON.stringify(broken)).ok).toBe(false);
  },
);

it('makes an identical import a no-op', async () => {
  await applyImport(db, issueOne);
  expect((await applyImport(db, structuredClone(issueOne))).kind).toBe('identical');
  expect(await db.issues.count()).toBe(1);
});

it('never overwrites a different issue with the same number', async () => {
  await applyImport(db, issueOne);
  const other = { ...structuredClone(issueTwo), number: 1 };
  expect(planImport(other, [issueOne]).kind).toBe('conflict');
  await expect(applyImport(db, other)).rejects.toThrow('інший випуск');
  expect((await db.issues.get(issueOne.id))?.title).toBe(issueOne.title);
});

it('flags only changed learned steps for rereading', async () => {
  await applyImport(db, issueOne);
  const [country, fashion] = issueOne.sections;
  await completeSection(db, issueOne.id, country!, 1);
  await completeStep(db, issueOne.id, fashion!, fashion!.steps[0]!.id, 2);
  const revised = structuredClone(issueOne);
  revised.revision = 2;
  revised.sections[0]!.steps[1]!.markdown = 'Суттєво інший текст.';
  revised.sections[1]!.steps[1]!.markdown = 'Ще не прочитаний крок.';
  await applyImport(db, revised);
  expect(await db.progress.get(country!.id)).toMatchObject({
    completedAt: 1,
    rereadStepIds: [country!.steps[1]!.id],
  });
  expect((await db.progress.get(fashion!.id))?.rereadStepIds).toEqual([]);
});

it('does not mark an opened step as learned, and a new issue keeps the place', async () => {
  await applyImport(db, issueOne);
  const section = issueOne.sections[2]!;
  await openStep(db, issueOne.id, section, section.steps[0]!.id, 4);
  expect((await db.progress.get(section.id))?.completedStepIds).toEqual([]);
  await completeStep(db, issueOne.id, section, section.steps[0]!.id, 5);
  await applyImport(db, issueTwo);
  const resume = resumePoint(await db.issues.toArray(), await db.progress.toArray());
  expect(resume).toMatchObject({ stepId: section.steps[1]!.id, stepNumber: 2 });
  expect(resume?.issue.id).toBe(issueOne.id);
});

it('unlocks at Saturday 08:00 Prague time', () => {
  const issue = { unlocksAt: '2026-12-19T08:00:00+01:00' };
  expect(isUnlocked(issue, new Date('2026-12-19T06:59:59Z'))).toBe(false);
  expect(isUnlocked(issue, new Date('2026-12-19T07:00:00Z'))).toBe(true);
});

const photo = { key: 'p1', blob: new Blob([new Uint8Array([1, 2, 255])], { type: 'image/jpeg' }), addedAt: 1 };

it('restores issues, progress, attempts, drafts and photos, but never secrets', async () => {
  await applyImport(db, issueOne);
  const section = issueOne.sections[0]!;
  await completeSection(db, issueOne.id, section, 5);
  const question = section.questions[0]!;
  const attempt = createAttempt({
    id: 'a1',
    mode: 'weekly',
    now: 6,
    selection: {
      questions: [{ issueId: issueOne.id, sectionId: section.id, question, choiceOrder: ['c', 'a', 'b'] }],
      coverage: { completed: 1, covered: 1, withoutQuestions: [] },
    },
  });
  await db.attempts.add(attempt);
  await db.drafts.add({ id: 'd1', content: { any: 'text' }, updatedAt: 7 });
  await db.photos.add(photo);
  await db.settings.bulkAdd([{ key: 'githubToken', value: 'secret-value' }, { key: 'sync', value: true }]);
  const raw = await createBackup(db);
  expect(raw).not.toContain('secret-value');

  await db.issues.clear();
  await db.progress.clear();
  await applyImport(db, issueTwo);
  await restoreBackup(db, readBackup(raw));
  expect(await db.issues.toArray()).toEqual([issueOne]);
  expect((await db.progress.get(section.id))?.completedAt).toBe(5);
  expect(await db.attempts.toArray()).toEqual([attempt]);
  expect(await db.drafts.count()).toBe(1);
  expect((await db.settings.get('githubToken'))?.value).toBe('secret-value');
  const restored = JSON.parse(await createBackup(db)) as { photos: unknown[] };
  expect(restored.photos).toEqual((JSON.parse(raw) as { photos: unknown[] }).photos);
});

it('rejects a damaged backup before touching any data', async () => {
  await applyImport(db, issueOne);
  const damaged = JSON.parse(await createBackup(db)) as { issues: { sections: unknown[] }[] };
  damaged.issues[0]!.sections.pop();
  expect(() => readBackup(JSON.stringify(damaged))).toThrow('issues.0.sections');
  expect(() => readBackup('{}')).toThrow('несумісна');
  expect(await db.issues.count()).toBe(1);
});

it('opens a step only after the previous one is marked as read', async () => {
  const section = issueOne.sections[0]!;
  const [one, two] = section.steps;
  await expect(openStep(db, issueOne.id, section, two!.id)).rejects.toThrow('попередній крок');
  await openStep(db, issueOne.id, section, one!.id);
  await expect(completeStep(db, issueOne.id, section, two!.id)).rejects.toThrow('попередній крок');
  await completeStep(db, issueOne.id, section, one!.id);
  await openStep(db, issueOne.id, section, two!.id);
  expect((await db.progress.get(section.id))?.lastStepId).toBe(two!.id);
});

it('opens a section only after the previous one is finished, and keeps started ones open', async () => {
  const [one, two, three, four] = issueOne.sections.map((section) => section.id);
  const open = async () => {
    const progress = new Map((await db.progress.toArray()).map((item) => [item.sectionId, item]));
    return issueOne.sections
      .map((section) => section.id)
      .filter((id) => isSectionOpen(progress, issueOne, id));
  };
  const [first, , third] = issueOne.sections;
  expect(await open()).toEqual([one]);
  await completeStep(db, issueOne.id, first!, first!.steps[0]!.id);
  expect(await open()).toEqual([one]);
  await completeSection(db, issueOne.id, first!);
  expect(await open()).toEqual([one, two]);
  // Progress saved when sections could be read in any order.
  await openStep(db, issueOne.id, third!, third!.steps[0]!.id);
  expect(await open()).toEqual([one, two, three]);
  await completeSection(db, issueOne.id, third!);
  expect(await open()).toEqual([one, two, three, four]);
});

it('counts the day in Prague time and keeps the first reading date', async () => {
  const section = issueOne.sections[0]!;
  const beforeMidnight = Date.parse('2026-12-18T22:59:00Z');
  const afterMidnight = Date.parse('2026-12-18T23:01:00Z');
  expect(pragueDay(beforeMidnight)).toBe('2026-12-18');
  expect(pragueDay(afterMidnight)).toBe('2026-12-19');
  await completeStep(db, issueOne.id, section, section.steps[0]!.id, beforeMidnight);
  await completeSection(db, issueOne.id, section, afterMidnight);
  const progress = await db.progress.toArray();
  expect(stepsReadOn(progress, '2026-12-18')).toEqual(new Set([section.steps[0]!.id]));
  expect(stepsReadOn(progress, '2026-12-19')).toEqual(new Set([section.steps[1]!.id]));
});

it('shares topics always, but mistakes only when allowed', async () => {
  await applyImport(db, issueOne);
  const section = issueOne.sections[0]!;
  const question = section.questions[0]!;
  const attempt = createAttempt({
    id: 'a1',
    mode: 'section',
    now: 1,
    selection: {
      questions: [{ issueId: issueOne.id, sectionId: section.id, question, choiceOrder: ['a', 'b', 'c'] }],
      coverage: { completed: 1, covered: 1, withoutQuestions: [] },
    },
  });
  await db.attempts.add(answerCurrent(attempt, 'b', 2));
  expect(syncSchema.parse(await buildSyncFile(db, true)).mistakes).toMatchObject([{ questionId: question.id }]);
  const hidden = await buildSyncFile(db, false);
  expect(hidden.mistakes).toEqual([]);
  expect(hidden.issues).toMatchObject([{ number: 1 }]);
});
