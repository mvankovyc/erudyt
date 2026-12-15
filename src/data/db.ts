import Dexie, { type EntityTable } from 'dexie';
import type { Issue, Question } from '../contract/schema';
import type { Attempt } from '../quiz/attempt';

export interface Progress {
  sectionId: string;
  issueId: string;
  lastStepId: string;
  completedStepIds: string[];
  /** Step ID → when it was first marked as read. Used by the daily test. */
  readAt: Record<string, number>;
  /** Set only by the explicit «Завершити розділ» action. */
  completedAt?: number;
  /** Learned steps whose text changed in a later revision. */
  rereadStepIds: string[];
  updatedAt: number;
}

export interface Photo {
  key: string;
  blob: Blob;
  addedAt: number;
}

export interface Draft {
  id: string;
  /** Unvalidated editor state, including text that could not be parsed. */
  content: unknown;
  updatedAt: number;
}

/** A question written later about an earlier mistake. */
export interface Extra {
  id: string;
  sectionId: string;
  question: Question;
}

export interface Setting {
  key: string;
  value: unknown;
}

export type Profile = 'real' | 'demo';

export class ErudytDb extends Dexie {
  issues!: EntityTable<Issue, 'id'>;
  progress!: EntityTable<Progress, 'sectionId'>;
  attempts!: EntityTable<Attempt, 'id'>;
  photos!: EntityTable<Photo, 'key'>;
  drafts!: EntityTable<Draft, 'id'>;
  settings!: EntityTable<Setting, 'key'>;
  extras!: EntityTable<Extra, 'id'>;

  constructor(profile: Profile) {
    // Separate databases, so demo data can never mix with real progress.
    super(profile === 'demo' ? 'erudyt-demo' : 'erudyt');
    this.version(1).stores({
      issues: 'id, &number',
      progress: 'sectionId, issueId, updatedAt',
      attempts: 'id, issueId, updatedAt',
      photos: 'key',
      drafts: 'id, updatedAt',
      settings: 'key',
    });
    // Reading dates were added together with the daily test.
    this.version(2).upgrade((tx) =>
      tx
        .table<Progress>('progress')
        .toCollection()
        .modify((item) => {
          item.readAt ??= {};
        }),
    );
    this.version(3).stores({ extras: 'id, sectionId' });
  }
}
