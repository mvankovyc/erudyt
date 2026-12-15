import { describe, expect, it } from 'vitest';
import { extrasFileSchema, indexSchema } from '../src/contract/content';
import { issueSchema, isUnlocked } from '../src/contract/schema';
import { generateIssue, generateRevision, type Store, type Tools } from './generate';
import { openAiModel, type Model, type ModelRequest, type Usage } from './openai';
import { commonsSearch } from './photos';
import { issueSaturday, scienceField } from './schedule';

function memory(files: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(files).map(([path, value]) => [path, JSON.stringify(value)]));
  const store: Store = {
    read: async (path) => data.get(path),
    write: async (path, text) => void data.set(path, text),
    remove: async (path) => void data.delete(path),
  };
  const json = (path: string): unknown => JSON.parse(data.get(path) ?? 'null');
  return { store, data, json };
}

const plan = { issueTitle: 'Новий випуск', country: 'Японія', fashion: 'Gucci', art: 'Фріда Кало', science: 'Заплутаність' };
const section = {
  title: 'Тема',
  originalTitle: null,
  sources: [1, 2, 3].map((n) => ({ title: `Джерело ${n}`, url: `https://example.org/${n}`, publisher: 'Архів' })),
  steps: [1, 2, 3, 4, 5].map((n) => ({
    heading: `Крок ${n}`,
    markdown: 'Тестовий текст. '.repeat(50),
    sourceNumbers: [1],
    photoQuery: n === 1 ? 'test' : null,
  })),
  questions: [1, 2, 3, 4, 5].map((n) => ({
    stepNumber: n,
    prompt: `Запитання ${n}`,
    correct: 'Так',
    wrong: ['Ні', 'Можливо'],
    explanation: 'Бо так.',
  })),
};

/** Answers by request name. A function can react to each call. */
function fakeModel(answers: Record<string, (request: ModelRequest<unknown>, call: number) => unknown> = {}) {
  const calls: ModelRequest<unknown>[] = [];
  const defaults: typeof answers = {
    issue_plan: () => plan,
    section: () => section,
    review: () => ({ problems: [] }),
    photos: () => ({ photos: [{ stepNumber: 1, candidate: 1, caption: 'Підпис', alt: 'Опис' }] }),
  };
  const model: Model = {
    async ask(request) {
      calls.push(request as ModelRequest<unknown>);
      const count = calls.filter((item) => item.name === request.name).length;
      const answer = (answers[request.name] ?? defaults[request.name])!(request as ModelRequest<unknown>, count);
      return { value: request.schema.parse(answer), consulted: [] };
    },
  };
  return { model, calls };
}

const tools = (store: Store, model: Model, extra: Partial<Tools> = {}): Tools => ({
  store,
  model,
  photos: async () => [
    { url: 'https://example.org/a.jpg', creditUrl: 'https://example.org/a', creator: 'Автор', license: 'CC0', description: '' },
  ],
  checkLink: async () => 200,
  now: new Date('2026-12-19T05:17:00Z'),
  log: () => undefined,
  ...extra,
});

describe('a normal Saturday', () => {
  it('publishes issue 4, locked until 08:00 Prague time', async () => {
    const { store, data, json } = memory();
    expect(await generateIssue(tools(store, fakeModel().model), false)).toEqual({ kind: 'published', id: 'issue-4' });
    const issue = issueSchema.parse(json('issues/issue-4.json'));
    expect(issue).toMatchObject({ number: 4, publishedOn: '2026-12-19', origin: 'generated' });
    expect(isUnlocked(issue, new Date('2026-12-19T06:59:00Z'))).toBe(false);
    expect(isUnlocked(issue, new Date('2026-12-19T07:00:00Z'))).toBe(true);
    expect(issue.sections[0]!.media[0]).toMatchObject({ license: 'CC0', creator: 'Автор' });
    expect(indexSchema.parse(json('index.json')).issues).toHaveLength(1);
    expect([...data.keys()].filter((path) => path.startsWith('work/'))).toEqual([]);
  });

  it('does not create a second issue when run again', async () => {
    const { store } = memory();
    await generateIssue(tools(store, fakeModel().model), false);
    const again = fakeModel();
    expect((await generateIssue(tools(store, again.model), false)).kind).toBe('exists');
    expect(again.calls).toEqual([]);
  });

  it('opens a missed issue at once, and the next Saturday still gets its own', async () => {
    const { store, json } = memory();
    const run = (time: string, country: string) => {
      const next = { ...plan, country, fashion: `${country} 2`, art: `${country} 3`, science: `${country} 4` };
      const model = fakeModel({
        issue_plan: () => next,
        section: (request) => ({ ...section, title: /на тему «(.+?)»/.exec(request.input)![1]! }),
      }).model;
      return generateIssue(tools(store, model, { now: new Date(time) }), false);
    };
    const sunday = '2026-12-20T10:00:00Z';
    expect(await run(sunday, 'Японія')).toEqual({ kind: 'published', id: 'issue-4' });
    const issue = issueSchema.parse(json('issues/issue-4.json'));
    expect(issue.publishedOn).toBe('2026-12-19');
    expect(isUnlocked(issue, new Date(sunday))).toBe(true);
    expect((await run('2026-12-21T10:00:00Z', 'Перу')).kind).toBe('exists');
    expect(await run('2026-12-26T05:17:00Z', 'Перу')).toEqual({ kind: 'published', id: 'issue-5' });
  });

  it('continues after issues imported by hand and avoids their topics', async () => {
    const { store } = memory({
      'sync/app.json': { version: 1, mistakes: [], issues: [{ number: 6, topics: [{ topic: 'country', title: 'Японія' }] }] },
    });
    const fake = fakeModel({ issue_plan: (_request, call) => (call === 1 ? plan : { ...plan, country: 'Перу' }) });
    expect((await generateIssue(tools(store, fake.model), false)).id).toBe('issue-7');
    expect(fake.calls.filter((call) => call.name === 'issue_plan')).toHaveLength(2);
  });

  it('gives a trial issue a separate number and no lock', async () => {
    const { store, json } = memory();
    expect((await generateIssue(tools(store, fakeModel().model), true)).id).toBe('trial-9001');
    expect(issueSchema.parse(json('issues/trial-9001.json')).unlocksAt).toBeUndefined();
    expect((await generateIssue(tools(store, fakeModel().model), false)).id).toBe('issue-4');
  });
});

describe('when something is wrong', () => {
  it('stops instead of repeating past topics', async () => {
    const fake = fakeModel({ issue_plan: () => ({ ...plan, fashion: 'DIOR' }) });
    await expect(generateIssue(tools(memory().store, fake.model), false)).rejects.toThrow('DIOR');
  });

  it('sends serious review problems back and publishes the corrected text', async () => {
    const fake = fakeModel({
      review: (_request, call) => ({
        problems: call === 1 ? [{ place: 'Запитання 2', problem: 'Хибна відповідь.', serious: true, fix: 'Виправити' }] : [],
      }),
    });
    expect((await generateIssue(tools(memory().store, fake.model), false)).kind).toBe('published');
    const second = fake.calls.filter((call) => call.name === 'section')[1]!;
    expect(second.input).toContain('Хибна відповідь.');
  });

  it('keeps a draft, not an issue, when a link is dead', async () => {
    const { store, data } = memory();
    const checkLink = async (url: string) => (url.endsWith('/2') ? 404 : 200);
    const outcome = await generateIssue(tools(store, fakeModel().model, { checkLink }), false);
    expect(outcome.kind).toBe('draft');
    expect(data.has('drafts/issue-4.json')).toBe(true);
    expect(data.has('index.json')).toBe(false);
  });

  it('accepts a blocked page only if the search really opened it', async () => {
    const outcome = await generateIssue(tools(memory().store, fakeModel().model, { checkLink: async () => 403 }), false);
    expect(outcome.kind).toBe('draft');
  });

  it('keeps finished sections after a failure and continues from them', async () => {
    const { store } = memory();
    const broken = fakeModel({
      section: (request) => {
        if (request.input.includes('«Фріда Кало»')) throw new Error('OpenAI відповів 500');
        return section;
      },
    });
    expect((await generateIssue(tools(store, broken.model), false)).kind).toBe('draft');
    const retry = fakeModel();
    expect((await generateIssue(tools(store, retry.model), false)).kind).toBe('published');
    expect(retry.calls.filter((call) => call.name === 'section')).toHaveLength(1);
  });

  it('rejects repeated answers', async () => {
    const bad = structuredClone(section);
    bad.questions[0]!.wrong = ['так', 'Ні'];
    const outcome = await generateIssue(tools(memory().store, fakeModel({ section: () => bad }).model), false);
    expect(outcome).toMatchObject({ kind: 'draft' });
    expect(outcome.kind === 'draft' && outcome.problems[0]).toContain('однакові варіанти');
  });
});

it('writes fresh questions only for reported mistakes, once a week', async () => {
  const { store, json } = memory({
    'sync/app.json': {
      version: 1,
      issues: [],
      mistakes: [
        { questionId: 'q', sectionId: 'issue-1-art', stepId: 'issue-1-art-s1', sectionTitle: 'Моне', stepText: 'Текст', prompt: 'Що?', sourceIds: ['src1'] },
      ],
    },
  });
  const question = { prompt: 'Нове?', correct: 'Так', wrong: ['Ні', 'Хтозна'], explanation: 'Бо.' };
  const { model } = fakeModel({
    fresh_questions: () => ({ questions: [{ mistakeNumber: 1, ...question }, { mistakeNumber: 5, ...question }] }),
  });
  expect(await generateRevision(tools(store, model))).toBe(1);
  expect(await generateRevision(tools(store, model))).toBe(0);
  const { extras } = extrasFileSchema.parse(json('revision/2026-12-19.json'));
  expect(extras[0]).toMatchObject({ sectionId: 'issue-1-art', question: { stepId: 'issue-1-art-s1' } });
});

it('finds the right Saturday in winter and summer', () => {
  expect(issueSaturday(new Date('2026-12-19T05:17:00Z')).unlocksAt).toBe('2026-12-19T08:00:00+01:00');
  expect(issueSaturday(new Date('2027-07-03T04:17:00Z')).unlocksAt).toBe('2027-07-03T08:00:00+02:00');
  // Still Friday in UTC, but already Saturday in Prague.
  expect(issueSaturday(new Date('2026-12-18T23:30:00Z')).date).toBe('2026-12-19');
  // Sunday to Friday belong to the Saturday before, also across a year and a clock change.
  expect(issueSaturday(new Date('2026-12-19T23:30:00Z')).date).toBe('2026-12-19');
  expect(issueSaturday(new Date('2027-01-01T12:00:00Z')).date).toBe('2026-12-26');
  expect(issueSaturday(new Date('2027-03-28T12:00:00Z')).unlocksAt).toBe('2027-03-27T08:00:00+01:00');
  expect([4, 5, 6].map(scienceField)).toEqual(['квантова фізика', 'психологія', 'нейронаука']);
});

describe('OpenAI client', () => {
  const usage = (): Usage => ({ calls: 0, searches: 0, inputTokens: 0, outputTokens: 0 });
  const reply = {
    status: 'completed',
    usage: { input_tokens: 10, output_tokens: 5 },
    output: [
      { type: 'web_search_call', action: { type: 'search', sources: [{ type: 'url', url: 'https://example.org/' }] } },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(plan) }] },
    ],
  };
  const create = (responses: Response[], used: Usage, maxCalls = 10) => {
    const sent: { body: string }[] = [];
    const model = openAiModel({
      apiKey: 'test',
      model: 'test-model',
      maxCalls,
      usage: used,
      wait: async () => undefined,
      fetch: async (_url, init) => {
        sent.push({ body: String(init?.body) });
        return responses.shift()!;
      },
    });
    return { model, sent };
  };
  const ask = async (model: Model) => {
    const { z } = await import('zod');
    return model.ask({ name: 'x', instructions: '', input: '', searches: 3, schema: z.object({ country: z.string() }) });
  };

  it('retries a busy server, caps searches and counts usage', async () => {
    const used = usage();
    const { model, sent } = create([new Response('', { status: 429 }), Response.json(reply)], used);
    expect((await ask(model)).consulted).toEqual(['https://example.org/']);
    expect(JSON.parse(sent[1]!.body)).toMatchObject({ max_tool_calls: 3, store: false, text: { format: { strict: true } } });
    expect(used).toEqual({ calls: 2, searches: 1, inputTokens: 10, outputTokens: 5 });
  });

  it('does not retry a rejected key and stops at the call limit', async () => {
    const used = usage();
    await expect(ask(create([new Response('', { status: 401 })], used).model)).rejects.toThrow('401');
    expect(used.calls).toBe(1);
    await expect(ask(create([], used, 1).model)).rejects.toThrow('Досягнуто межі');
  });
});

it('uses only photos with a clear reusable licence', async () => {
  const page = (license: string) => ({
    title: `File:${license}.jpg`,
    imageinfo: [
      { thumburl: 'https://example.org/t.jpg?x=1', descriptionurl: 'https://example.org/p', mime: 'image/jpeg', width: 900, extmetadata: { LicenseShortName: { value: license }, Artist: { value: '<a href="x">Автор</a>' } } },
    ],
  });
  const body = { query: { pages: { 1: page('CC BY-SA 4.0'), 2: page('Fair use'), 3: page('CC BY-NC 4.0') } } };
  const search = commonsSearch(async () => Response.json(body), async () => undefined);
  expect(await search('test')).toMatchObject([{ license: 'CC BY-SA 4.0', creator: 'Автор', url: 'https://example.org/t.jpg' }]);
});
