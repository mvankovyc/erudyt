import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { readSettings, type Store } from './agents';
import { generateIssue, generateRevision } from './generate';
import { emptyUsage, openAiModel } from './openai';
import { commonsSearch, imageLoader } from './photos';
import type { LinkCheck } from './links';
import type { StopAfter } from './section';

const fileStore = (root: string): Store => ({
  async read(path) {
    try {
      return await readFile(join(root, path), 'utf8');
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw cause;
    }
  },
  async write(path, text) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text, 'utf8');
  },
  remove: (path) => rm(join(root, path), { force: true }),
});

const checkLink: LinkCheck = async (url) => (await statusOf(url)) ?? (await statusOf(url));

async function statusOf(url: string): Promise<number | undefined> {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'weekly-learning-generator/1.0' },
      signal: AbortSignal.timeout(20_000),
    });
    await response.body?.cancel();
    return response.status;
  } catch {
    return undefined;
  }
}

const STOPS: readonly string[] = ['topics', 'research', 'text'] satisfies StopAfter[];
const isStop = (value: string): value is StopAfter => STOPS.includes(value);

const trial = process.argv.includes('--trial');
const requested = process.argv.find((item) => item.startsWith('--stop-after='))?.split('=')[1];
if (requested && requested !== 'none' && !isStop(requested)) {
  throw new Error(`Невідомий етап: ${requested}`);
}
const stopAfter = requested && isStop(requested) ? requested : undefined;

const apiKey = process.env['OPENAI_API_KEY'] ?? '';
const content = process.env['CONTENT_DIR'];
if (!content) throw new Error('Потрібна змінна CONTENT_DIR');
// Looking at the coming topics is free and needs no key.
if (!apiKey && stopAfter !== 'topics') throw new Error('Потрібна змінна OPENAI_API_KEY');

const store = fileStore(resolve(content));
const { maxDollars } = await readSettings(store);
const usage = emptyUsage();
const lines: string[] = [];
const log = (message: string) => {
  console.log(message);
  lines.push(message);
};
const tools = {
  store,
  model: openAiModel({ apiKey, maxCalls: 80, maxDollars, usage }),
  photos: commonsSearch(),
  loadImage: imageLoader(),
  checkLink,
  now: new Date(),
  log,
};

try {
  const outcome = await generateIssue(tools, { trial, stopAfter });
  log(`Результат: ${outcome.kind} ${outcome.id}`);
  if (outcome.kind === 'draft') {
    for (const problem of outcome.problems) log(`- ${problem}`);
    process.exitCode = 1;
  }
  if (!trial && !stopAfter) {
    try {
      log(`Нових запитань для повторення: ${await generateRevision(tools)}`);
    } catch (cause) {
      // Revision is an extra and must not hide a finished issue.
      log(`Запитання для повторення не створено: ${String(cause)}`);
      process.exitCode = 1;
    }
  }
} catch (cause) {
  log(`Помилка: ${cause instanceof Error ? cause.message : String(cause)}`);
  process.exitCode = 1;
} finally {
  if (usage.calls > 0) {
    log(`Запитів: ${usage.calls}, пошуків: ${usage.searches}. Приблизно $${usage.dollars.toFixed(2)}:`);
    for (const [agent, dollars] of Object.entries(usage.dollarsByAgent)) {
      log(`  ${agent}: $${dollars.toFixed(2)}`);
    }
    const name = tools.now.toISOString().slice(0, 16).replace(/[:T]/g, '-');
    await store.write(`reports/${name}.txt`, `${lines.join('\n')}\n`);
  }
}
