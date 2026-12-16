import { z } from 'zod';
import { questionSchema, topicSchema } from './schema';

/** Files in the private content repository, shared by the generator and the app. */
export const INDEX_PATH = 'index.json';
export const SYNC_PATH = 'sync/app.json';
/** Copies of issues that were added or edited on the phone. */
export const LIBRARY_PATH = 'library';

const safePath = z.string().regex(/^(issues|revision)\/[a-z0-9-]+\.json$/);

export const indexSchema = z.object({
  version: z.literal(1),
  issues: z.array(
    z.object({
      id: z.string(),
      number: z.number().int().positive(),
      revision: z.number().int().positive(),
      path: safePath,
      trial: z.boolean(),
      unlocksAt: z.string().optional(),
      topics: z.array(z.string()),
    }),
  ),
  /** Files with extra questions about earlier mistakes. */
  revision: z.array(safePath),
});
export type ContentIndex = z.infer<typeof indexSchema>;

export const emptyIndex = (): ContentIndex => ({ version: 1, issues: [], revision: [] });

/** An extra question for a section that the learner already has. */
export const extraSchema = z.object({ sectionId: z.string().min(1), question: questionSchema });
export const extrasFileSchema = z.object({ version: z.literal(1), extras: z.array(extraSchema) });
export type ExtrasFile = z.infer<typeof extrasFileSchema>;

/** What the phone sends. Mistakes are included only if the learner allows it. */
export const syncSchema = z.object({
  version: z.literal(1),
  issues: z.array(
    z.object({
      number: z.number().int().positive(),
      topics: z.array(z.object({ topic: topicSchema, title: z.string() })),
    }),
  ),
  mistakes: z
    .array(
      z.object({
        questionId: z.string(),
        sectionId: z.string(),
        stepId: z.string(),
        sectionTitle: z.string(),
        stepText: z.string(),
        prompt: z.string(),
        sourceIds: z.array(z.string()),
      }),
    )
    .max(10),
});
export type SyncFile = z.infer<typeof syncSchema>;
