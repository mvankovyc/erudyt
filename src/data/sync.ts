import {
  extrasFileSchema,
  INDEX_PATH,
  indexSchema,
  LIBRARY_PATH,
  SYNC_PATH,
  type SyncFile,
} from '../contract/content';
import type { Issue } from '../contract/schema';
import { historyFrom } from '../quiz/attempt';
import type { ErudytDb } from './db';
import { applyImport, parseIssueJson } from './importIssue';
import { cacheMedia } from './media';

export interface Connection {
  /** «owner/name» of the private content repository. */
  repo: string;
  token: string;
  shareMistakes: boolean;
}

export interface SyncResult {
  added: string[];
  problems: string[];
}

const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

export async function readConnection(db: ErudytDb): Promise<Connection | undefined> {
  const [repo, token, share] = await db.settings.bulkGet(['contentRepo', 'githubToken', 'shareMistakes']);
  if (typeof repo?.value !== 'string' || typeof token?.value !== 'string') return undefined;
  return { repo: repo.value, token: token.value, shareMistakes: share?.value !== false };
}

export async function saveConnection(db: ErudytDb, connection: Connection): Promise<void> {
  if (!REPO.test(connection.repo)) throw new Error('Сховище має вигляд «власник/назва»');
  if (!/^\S+$/.test(connection.token)) throw new Error('Вставте ключ доступу GitHub');
  await db.settings.bulkPut([
    { key: 'contentRepo', value: connection.repo },
    { key: 'githubToken', value: connection.token },
    { key: 'shareMistakes', value: connection.shareMistakes },
  ]);
}

export async function removeConnection(db: ErudytDb): Promise<void> {
  await db.settings.bulkDelete(['contentRepo', 'githubToken', 'shareMistakes']);
}

const call = (connection: Connection, path: string, init?: RequestInit) =>
  request(connection, `/contents/${path}`, init);

async function request(connection: Connection, path: string, init: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(`https://api.github.com/repos/${connection.repo}${path}`, {
      cache: 'no-store',
      ...init,
      headers: {
        Accept: 'application/vnd.github.raw+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...init.headers,
        Authorization: `Bearer ${connection.token}`,
      },
    });
  } catch {
    throw new Error('Немає зв’язку з GitHub');
  }
  if (response.status === 401) throw new Error('GitHub не прийняв ключ. Можливо, він застарів.');
  if (response.status === 403 || response.status === 429) {
    throw new Error('GitHub відмовив у доступі. Перевірте дозволи ключа або спробуйте пізніше.');
  }
  return response;
}

async function readFile(connection: Connection, path: string): Promise<string | undefined> {
  const response = await call(connection, path);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`GitHub відповів помилкою ${response.status}`);
  return response.text();
}

/** Downloads new issues and extra questions. Local changes are never replaced. */
export async function downloadContent(db: ErudytDb, connection: Connection): Promise<SyncResult> {
  const result: SyncResult = { added: [], problems: [] };
  const raw = await readFile(connection, INDEX_PATH);
  if (raw === undefined) {
    // GitHub also answers 404 when the token cannot see the repository.
    const root = await call(connection, '');
    if (root.status === 404) throw new Error('Сховище не знайдено або ключ не має до нього доступу');
    return result;
  }
  const index = indexSchema.parse(JSON.parse(raw));
  const added: Issue[] = [];
  for (const entry of index.issues) {
    const local = await db.issues.get(entry.id);
    if (local && local.revision >= entry.revision) continue;
    if (!local && (await db.settings.get(`removed:${entry.id}`))) continue;
    try {
      const parsed = parseIssueJson((await readFile(connection, entry.path)) ?? '');
      if (!parsed.ok) throw new Error('файл має помилки');
      if (parsed.issue.id !== entry.id) throw new Error('файл не відповідає списку');
      await applyImport(db, parsed.issue);
      added.push(parsed.issue);
      result.added.push(parsed.issue.title);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : 'невідома помилка';
      result.problems.push(`Випуск ${entry.number}: ${reason}`);
    }
  }
  for (const path of index.revision) {
    const key = `loaded:${path}`;
    if (await db.settings.get(key)) continue;
    try {
      const file = extrasFileSchema.parse(JSON.parse((await readFile(connection, path)) ?? ''));
      await db.transaction('rw', db.extras, db.settings, async () => {
        await db.extras.bulkPut(
          file.extras.map(({ sectionId, question }) => ({ id: question.id, sectionId, question })),
        );
        await db.settings.put({ key, value: true });
      });
    } catch {
      result.problems.push('Не вдалося завантажити додаткові запитання');
    }
  }
  void cacheMedia(db, added);
  return result;
}

export async function buildSyncFile(db: ErudytDb, shareMistakes: boolean): Promise<SyncFile> {
  const issues = (await db.issues.toArray()).filter((issue) => issue.origin !== 'trial');
  const attempts = shareMistakes ? await db.attempts.toArray() : [];
  const { missed } = historyFrom(attempts);
  return {
    version: 1,
    issues: issues.map((issue) => ({
      number: issue.number,
      topics: issue.sections.map(({ topic, title }) => ({ topic, title })),
    })),
    mistakes: issues
      .flatMap((issue) => issue.sections)
      .flatMap((section) =>
        section.questions.flatMap((question) => {
          const step = section.steps.find((item) => item.id === question.stepId);
          if (!missed.has(question.id) || !step) return [];
          return [
            {
              questionId: question.id,
              sectionId: section.id,
              stepId: step.id,
              sectionTitle: section.title,
              stepText: step.markdown.slice(0, 6000),
              prompt: question.prompt,
              sourceIds: question.sourceIds,
            },
          ];
        }),
      )
      .slice(0, 10),
  };
}

const COPY = /^(.+)-r(\d+)-[0-9a-f]{12}\.json$/;

function toBase64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The content is part of the name, so a changed issue never replaces an earlier copy. */
async function copyName(issue: Issue, text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${issue.id}-r${issue.revision}-${hash.slice(0, 12)}.json`;
}

/**
 * Issues written by the generator are already in the repository. Those added or edited on this
 * device are copied there, and come back if the device has lost them. Copies are never deleted.
 */
export async function syncLibrary(db: ErudytDb, connection: Connection): Promise<SyncResult> {
  const result: SyncResult = { added: [], problems: [] };
  const listing = await call(connection, LIBRARY_PATH, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!listing.ok && listing.status !== 404) {
    throw new Error(`GitHub відповів помилкою ${listing.status}`);
  }
  const files = listing.ok ? ((await listing.json()) as { name: string }[]) : [];
  const stored = new Set(files.map((file) => file.name));

  const newest = new Map<string, { name: string; revision: number }>();
  for (const name of stored) {
    const [, id, revision] = COPY.exec(name) ?? [];
    if (!id || (newest.get(id)?.revision ?? 0) >= Number(revision)) continue;
    newest.set(id, { name, revision: Number(revision) });
  }
  for (const [id, { name, revision }] of newest) {
    const local = await db.issues.get(id);
    if (local ? local.revision >= revision : await db.settings.get(`removed:${id}`)) continue;
    try {
      const parsed = parseIssueJson((await readFile(connection, `${LIBRARY_PATH}/${name}`)) ?? '');
      if (!parsed.ok || parsed.issue.id !== id) throw new Error('копія має помилки');
      await applyImport(db, parsed.issue);
      result.added.push(parsed.issue.title);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : 'невідома помилка';
      result.problems.push(`Копія «${id}»: ${reason}`);
    }
  }

  const own = (await db.issues.toArray()).filter(
    (issue) => issue.origin === 'imported' || issue.revision > 1,
  );
  let isPrivate: boolean | undefined;
  for (const issue of own) {
    const text = `${JSON.stringify(issue, null, 2)}\n`;
    const name = await copyName(issue, text);
    if (stored.has(name)) continue;
    isPrivate ??= await isPrivateRepo(connection);
    if (!isPrivate) throw new Error('Копії випусків не збережено: сховище має бути приватним.');
    const response = await call(connection, `${LIBRARY_PATH}/${name}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: `Зберегти випуск ${issue.number}`, content: toBase64(text) }),
    });
    if (!response.ok) throw new Error(`Не вдалося зберегти копію випуску ${issue.number}`);
  }
  return result;
}

async function isPrivateRepo(connection: Connection): Promise<boolean> {
  const response = await request(connection, '');
  return response.ok && ((await response.json()) as { private?: boolean }).private === true;
}

/** Sends topics, so the generator avoids them, and mistakes if allowed. */
export async function uploadSync(db: ErudytDb, connection: Connection): Promise<void> {
  const text = JSON.stringify(await buildSyncFile(db, connection.shareMistakes), null, 2);
  const current = await call(connection, SYNC_PATH, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  const content = toBase64(text);
  let sha: string | undefined;
  if (current.ok) {
    const file = (await current.json()) as { sha: string; content: string };
    if (file.content.replace(/\s/g, '') === content) return;
    sha = file.sha;
  }
  const response = await call(connection, SYNC_PATH, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Оновити дані застосунку', content, ...(sha ? { sha } : {}) }),
  });
  if (!response.ok) throw new Error('Не вдалося передати теми. Ключу потрібен дозвіл на запис.');
}

/** Lets removed trial issues come back with the next synchronisation. */
export const restoreRemoved = (db: ErudytDb): Promise<number> =>
  db.settings.where('key').startsWith('removed:').delete();

let running: Promise<SyncResult | undefined> | undefined;

/** Runs one synchronisation at a time. Does nothing if the app is not connected. */
export function syncNow(db: ErudytDb): Promise<SyncResult | undefined> {
  running ??= (async () => {
    const connection = await readConnection(db);
    if (!connection) return undefined;
    const result = await downloadContent(db, connection);
    try {
      const library = await syncLibrary(db, connection);
      result.added.push(...library.added);
      result.problems.push(...library.problems);
    } catch (cause) {
      result.problems.push(cause instanceof Error ? cause.message : 'Не вдалося зберегти копії');
    }
    try {
      await uploadSync(db, connection);
    } catch (cause) {
      result.problems.push(cause instanceof Error ? cause.message : 'Не вдалося передати теми');
    }
    return result;
  })().finally(() => {
    running = undefined;
  });
  return running;
}
