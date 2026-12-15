import { z } from 'zod';
import { issueSchema, questionSchema } from '../contract/schema';
import type { ErudytDb, Photo } from './db';
import { CACHE_PREFIX } from './media';

export const BACKUP_VERSION = 1;

/** Settings that stay on this device and never enter a backup. */
export const SECRET_SETTINGS: readonly string[] = ['githubToken'];

const time = z.number().nonnegative();
const photoTypes = ['image/jpeg', 'image/png', 'image/webp'] as const;

const attemptSchema = z
  .object({
    id: z.string().min(1),
    mode: z.enum(['section', 'day', 'weekly', 'weekly-full', 'cumulative', 'full-review', 'mistakes']),
    issueId: z.string().optional(),
    questions: z
      .array(
        z.object({
          issueId: z.string(),
          sectionId: z.string(),
          question: questionSchema,
          choiceOrder: z.array(z.string()),
        }),
      )
      .min(1),
    answers: z.record(
      z.string(),
      z.object({ choiceId: z.string(), correct: z.boolean(), answeredAt: time }),
    ),
    currentIndex: z.number().int().nonnegative(),
    startedAt: time,
    updatedAt: time,
    finishedAt: time.optional(),
    coverage: z.object({
      completed: z.number().int().nonnegative(),
      covered: z.number().int().nonnegative(),
      withoutQuestions: z.array(z.string()),
    }),
  })
  .refine((attempt) => attempt.currentIndex < attempt.questions.length)
  .refine((attempt) =>
    attempt.questions.every(({ question, choiceOrder }) => {
      const ids = question.choices.map((choice) => choice.id).sort();
      const order = [...choiceOrder].sort();
      return ids.length === order.length && ids.every((id, index) => id === order[index]);
    }),
  );

const backupSchema = z.object({
  format: z.literal('erudyt-backup'),
  version: z.literal(BACKUP_VERSION),
  createdAt: z.iso.datetime(),
  issues: z.array(issueSchema),
  progress: z.array(
    z.object({
      sectionId: z.string().min(1),
      issueId: z.string().min(1),
      lastStepId: z.string().min(1),
      completedStepIds: z.array(z.string()),
      readAt: z.record(z.string(), time),
      completedAt: time.optional(),
      rereadStepIds: z.array(z.string()),
      updatedAt: time,
    }),
  ),
  attempts: z.array(attemptSchema),
  drafts: z.array(z.object({ id: z.string().min(1), content: z.unknown(), updatedAt: time })),
  extras: z.array(z.object({ id: z.string().min(1), sectionId: z.string(), question: questionSchema })),
  settings: z.array(z.object({ key: z.string().min(1), value: z.unknown() })),
  photos: z.array(
    z.object({
      key: z.string().min(1),
      type: z.enum(photoTypes),
      data: z.base64(),
      addedAt: time,
    }),
  ),
});
export type Backup = z.infer<typeof backupSchema>;

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  // In chunks, because spreading a whole photo overflows the call stack.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(data: string, type: string): Blob {
  return new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], { type });
}

export async function createBackup(db: ErudytDb, now = new Date()): Promise<string> {
  const [issues, progress, attempts, drafts, settings, photos, extras] = await db.transaction(
    'r',
    db.tables,
    () =>
      Promise.all([
        db.issues.toArray(),
        db.progress.toArray(),
        db.attempts.toArray(),
        db.drafts.toArray(),
        db.settings.toArray(),
        db.photos.toArray(),
        db.extras.toArray(),
      ]),
  );
  return JSON.stringify({
    format: 'erudyt-backup',
    version: BACKUP_VERSION,
    createdAt: now.toISOString(),
    issues,
    progress,
    attempts,
    drafts,
    extras,
    settings: settings.filter((item) => !SECRET_SETTINGS.includes(item.key)),
    photos: await Promise.all(
      photos.filter((photo) => !photo.key.startsWith(CACHE_PREFIX)).map(async ({ key, blob, addedAt }) => ({
        key,
        type: blob.type,
        data: await toBase64(blob),
        addedAt,
      })),
    ),
  });
}

/** Validates everything before the caller asks for confirmation. */
export function readBackup(raw: string): Backup {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Файл не є резервною копією Ерудита');
  }
  const result = backupSchema.safeParse(value);
  if (!result.success) {
    const where = result.error.issues[0]?.path.join('.');
    throw new Error(`Резервна копія пошкоджена або несумісна${where ? `: ${where}` : ''}`);
  }
  return result.data;
}

/** Replaces all data in one transaction. Secrets already on the device are kept. */
export async function restoreBackup(db: ErudytDb, backup: Backup): Promise<void> {
  const photos: Photo[] = backup.photos.map(({ key, type, data, addedAt }) => ({
    key,
    blob: fromBase64(data, type),
    addedAt,
  }));
  await db.transaction('rw', db.tables, async () => {
    const secrets = (await db.settings.toArray()).filter((item) =>
      SECRET_SETTINGS.includes(item.key),
    );
    await Promise.all(db.tables.map((table) => table.clear()));
    await db.issues.bulkAdd(backup.issues);
    await db.progress.bulkAdd(backup.progress);
    await db.attempts.bulkAdd(backup.attempts);
    await db.drafts.bulkAdd(backup.drafts);
    await db.extras.bulkAdd(backup.extras);
    await db.settings.bulkAdd([
      ...backup.settings.filter((item) => !SECRET_SETTINGS.includes(item.key)),
      ...secrets,
    ]);
    await db.photos.bulkAdd(photos);
  });
}
