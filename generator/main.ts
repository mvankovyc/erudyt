import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { generateIssue, generateRevision, type LinkCheck, type Store } from './generate';
import { openAiModel, type Usage } from './openai';
import { commonsSearch } from './photos';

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

const checkLink: LinkCheck = async (url) => {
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
};

const apiKey = process.env['OPENAI_API_KEY'];
const content = process.env['CONTENT_DIR'];
if (!apiKey || !content) throw new Error('Потрібні змінні OPENAI_API_KEY і CONTENT_DIR');

const usage: Usage = { calls: 0, searches: 0, inputTokens: 0, outputTokens: 0 };
const tools = {
  store: fileStore(resolve(content)),
  model: openAiModel({
    apiKey,
    model: process.env['OPENAI_MODEL'] || 'gpt-6.2-sol',
    maxCalls: 45,
    usage,
  }),
  photos: commonsSearch(),
  checkLink,
  now: new Date(),
  log: (message: string) => console.log(message),
};
const trial = process.argv.includes('--trial');

try {
  const outcome = await generateIssue(tools, trial);
  console.log(`Результат: ${outcome.kind} ${outcome.id}`);
  if (outcome.kind === 'draft') {
    console.error(outcome.problems.join('\n'));
    process.exitCode = 1;
  }
  if (!trial) {
    try {
      console.log(`Нових запитань для повторення: ${await generateRevision(tools)}`);
    } catch (cause) {
      // Revision is an extra and must not hide a finished issue.
      console.error('Запитання для повторення не створено:', cause);
      process.exitCode = 1;
    }
  }
} finally {
  // gpt-6.2-sol list prices on 2026-12-15: $2 and $10 per million tokens, $10 per 1,000 searches.
  const dollars = (usage.inputTokens * 2 + usage.outputTokens * 10) / 1e6 + usage.searches * 0.01;
  console.log(`Використано: ${JSON.stringify(usage)}. Приблизно $${dollars.toFixed(2)} за цінами gpt-6.2-sol.`);
}
