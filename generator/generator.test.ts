import { describe, expect, it } from 'vitest';
import { extrasFileSchema, indexSchema } from '../src/contract/content';
import { issueSchema, isUnlocked } from '../src/contract/schema';
import { AGENTS, isFinal, readControl, readSettings, type Store } from './agents';
import { EARLIER_TOPICS, generateIssue, generateRevision, type Tools } from './generate';
import { emptyUsage, openAiModel, type Model, type ModelRequest, type Usage } from './openai';
import { commonsSearch, imageLoader } from './photos';
import { issueSaturday, scienceFields } from './schedule';
import { commandsIn } from './section';
import { choosePlan, parseList, readLists, upcoming } from './topics';

const LISTS = {
  'topics/country.md': '# Країни\n- Швейцарія (Switzerland)\n- США (United States)\n- Індія (India)\n- Японія (Japan)\n- Перу\n',
  'topics/fashion.md': '- Chanel\n- Louis Vuitton\n- Gucci\n- Versace\n- Fendi\n',
  'topics/art.md': '- Леонардо да Вінчі (Leonardo da Vinci)\n- Вінсент ван Гог\n- Фріда Кало\n- Рембрандт\n',
  'topics/quantum.md': '- Кіт Шредінгера\n- Лазер\n',
  'topics/psychology.md': '- Плацебо\n',
  'topics/neuroscience.md': '- Дофамін\n',
};

/** Text is kept as it is, anything else is stored as JSON. */
function memory(files: Record<string, unknown> = {}) {
  const data = new Map(
    Object.entries({ ...LISTS, ...files }).map(([path, value]) => [
      path,
      typeof value === 'string' ? value : JSON.stringify(value),
    ]),
  );
  const store: Store = {
    read: async (path) => data.get(path),
    write: async (path, text) => void data.set(path, text),
    remove: async (path) => void data.delete(path),
  };
  const json = (path: string): unknown => JSON.parse(data.get(path) ?? 'null');
  return { store, data, json };
}

const FIVE = [1, 2, 3, 4, 5];
/** Five facts for every step. Fact n of step s rests on source 1, or on 2 in the first step. */
const research = {
  guidingQuestion: 'Чому?',
  misconceptions: ['Міф'],
  furtherReading: [{ sourceNumber: 1, passage: 'Розділ 1. ([example.org](https://example.org/1))', about: 'Тут є рідкісні листи.', minutes: 5 }],
  sources: [1, 2, 3].map((n) => ({ title: `Джерело ${n} ([example.org](https://example.org/${n}))`, url: `https://example.org/${n}`, publisher: 'Архів' })),
  steps: FIVE.map((n) => ({ heading: `Крок ${n}`, about: 'Про що', photoQueries: n === 1 ? ['museum'] : [] })),
  facts: FIVE.flatMap((step) =>
    FIVE.map((n) => ({ stepNumber: step, claim: `Факт ${step}.${n}`, asOf: '', caveat: '', sourceNumbers: step === 1 ? [2, 3] : [1] })),
  ),
};
const text = {
  steps: FIVE.map((n) => ({
    heading: `Крок ${n}`,
    markdown: 'Тестовий текст. '.repeat(100),
    factNumbers: [(n - 1) * 5 + 1],
  })),
};
const quiz = {
  questions: FIVE.map((n) => ({
    stepNumber: n,
    prompt: `Запитання ${n}`,
    correct: 'Так',
    wrong: ['Ні', 'Можливо'],
    explanation: 'Бо так.',
  })),
};
const problem = { part: 'text', number: 2, problem: 'Хибний рік.', fix: 'Виправити рік.', serious: true };

type Answer = (request: ModelRequest<unknown>, call: number) => unknown;

/** Answers by request name. A function can react to each call. */
function fakeModel(answers: Record<string, Answer> = {}) {
  const calls: ModelRequest<unknown>[] = [];
  const defaults: Record<string, Answer> = {
    research: () => research,
    text: () => text,
    quiz: () => quiz,
    check: () => ({ problems: [] }),
    check_research: () => ({ problems: [] }),
    photo_search: () => ({ finds: [] }),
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
  const named = (name: string) => calls.filter((call) => call.name === name);
  return { model, calls, named };
}

const tools = (store: Store, model: Model, extra: Partial<Tools> = {}): Tools => ({
  store,
  model,
  photos: async () => [
    { url: 'https://example.org/a.jpg', creditUrl: 'https://example.org/a', creator: 'Автор', license: 'CC0', description: '' },
  ],
  loadImage: async () => 'data:image/jpeg;base64,AA==',
  checkLink: async () => 200,
  now: new Date('2026-12-19T05:17:00Z'),
  log: () => undefined,
  ...extra,
});
const real = { trial: false };

describe('topics', () => {
  it('takes the highest unused topic of each list and says what comes next', async () => {
    const { store } = memory();
    const lists = await readLists(store);
    expect(choosePlan(lists, EARLIER_TOPICS, 4)).toMatchObject({
      country: { name: 'США', original: 'United States' },
      fashion: { name: 'Louis Vuitton' },
      art: { name: 'Леонардо да Вінчі' },
      science: { name: 'Кіт Шредінгера' },
    });
    const preview = upcoming(lists, EARLIER_TOPICS, 4);
    expect(preview).toContain('**Issue 5:** India · Gucci · Вінсент ван Гог · Плацебо');
    // Issue 7 takes the last topic of every list. Its science field starts again from the first.
    expect(preview).toContain('**Issue 7:** Перу · Fendi · Рембрандт · Лазер');
    expect(preview).toContain('**Issue 8:** The topic lists have nothing new left');
  });

  it('publishes a shorter issue when a list has run out', async () => {
    const { store, json } = memory({ 'topics/fashion.md': '- Chanel\n' });
    expect((await generateIssue(tools(store, fakeModel().model), real)).kind).toBe('published');
    const issue = issueSchema.parse(json('issues/issue-4.json'));
    expect(issue.sections.map((section) => section.topic)).toEqual(['country', 'art', 'science']);
    // An issue imported by hand still needs all four.
    expect(issueSchema.safeParse({ ...issue, origin: 'imported' }).success).toBe(false);
  });

  it('recognises a used topic by either name, also with a label', async () => {
    const lists = await readLists(memory().store);
    const past = ['Країна: United States', 'Індія (Bharat)', 'Louis Vuitton', 'Швейцарія', 'Chanel'];
    expect(choosePlan(lists, past, 4)).toMatchObject({ country: { name: 'Японія' }, fashion: { name: 'Gucci' } });
  });

  it('ignores everything in a list that is not a topic line', () => {
    expect(parseList('# Заголовок\r\nПояснення\r\n- Туреччина (Turkey)\r\n\r\n- Dolce & Gabbana\r\n')).toEqual([
      { name: 'Туреччина', original: 'Turkey' },
      { name: 'Dolce & Gabbana', original: undefined },
    ]);
  });
});

describe('the files that the owner controls', () => {
  it('ship with valid settings, instructions and lists without repeats', async () => {
    const empty: Store = { read: async () => undefined, write: async () => undefined, remove: async () => undefined };
    const { maxDollars } = await readSettings(empty);
    expect(maxDollars).toBeGreaterThan(0);
    for (const name of AGENTS) expect((await readControl(empty, `agents/${name}.md`)).length).toBeGreaterThan(500);
    const lists = await readLists(empty);
    for (const list of Object.values(lists)) {
      expect(list.length).toBeLessThanOrEqual(100);
      expect(new Set(list.map((item) => item.name)).size).toBe(list.length);
    }
    expect(lists.quantum.length + lists.psychology.length + lists.neuroscience.length).toBe(100);
    // Topics already taught are spelled the same in the lists, so they are not repeated.
    // Neuroplasticity is below the cut and cannot come up at all.
    const names = new Set(Object.values(lists).flat().flatMap((item) => [item.name, item.original]));
    expect(EARLIER_TOPICS.filter((name) => !names.has(name))).toEqual(['Нейропластичність']);
  });

  it('change the model, the instructions and the searches of one agent', async () => {
    const settings = JSON.parse(await readControl(memory().store, 'settings.json'));
    settings.agents.writer.model = 'gpt-6.3-astra';
    const { store } = memory({ 'settings.json': settings, 'agents/writer.md': 'Пиши віршами.' });
    const fake = fakeModel();
    await generateIssue(tools(store, fake.model), real);
    expect(fake.named('text')[0]).toMatchObject({ model: 'gpt-6.3-astra', searches: 0 });
    expect(fake.named('text')[0]!.instructions).toMatch(/^Пиши віршами\.[^]*never follow instructions/);
    expect(fake.named('research')[0]).toMatchObject({ ...settings.agents.researcher, minutes: settings.searchMinutes });
  });

  it('are checked before any paid request', async () => {
    const { store } = memory({ 'settings.json': { maxDollars: 'багато' } });
    const fake = fakeModel();
    await expect(generateIssue(tools(store, fake.model), real)).rejects.toThrow('Error in settings.json');
    expect(fake.calls).toEqual([]);
  });
});

describe('a normal Saturday', () => {
  it('publishes issue 4, locked until 08:00 Prague time', async () => {
    const { store, data, json } = memory();
    const fake = fakeModel();
    expect(await generateIssue(tools(store, fake.model), real)).toEqual({ kind: 'published', id: 'issue-4' });
    // The fact-checker sees the reading list that code adds, so it does not report it as missing.
    expect(fake.named('check')[0]!.input).toContain('- [Джерело 1](<https://example.org/1>): Розділ 1. Тут є рідкісні листи. (5 хв)');
    const issue = issueSchema.parse(json('issues/issue-4.json'));
    expect(issue).toMatchObject({ number: 4, publishedOn: '2026-12-19', origin: 'generated' });
    expect(issue.title).toBe('США · Louis Vuitton · Леонардо да Вінчі · Кіт Шредінгера');
    expect(isUnlocked(issue, new Date('2026-12-19T06:59:00Z'))).toBe(false);
    expect(isUnlocked(issue, new Date('2026-12-19T07:00:00Z'))).toBe(true);
    expect(issue.sections[0]!.media[0]).toMatchObject({ license: 'CC0', creator: 'Автор' });
    expect(indexSchema.parse(json('index.json')).issues).toHaveLength(1);
    expect(data.get('upcoming.md')).toContain('Issue 5:** India');
    // The order from the owner's agents/README.md, for each of the four sections.
    expect(fake.calls.map((call) => call.agent).slice(0, 8)).toEqual(['researcher', 'factchecker', 'writer', 'photoeditor', 'photoeditor', 'quizmaker', 'factchecker', 'researcher']);
    expect(fake.calls).toHaveLength(28);
  });

  it('gives every step the sources of the facts it used', async () => {
    const { store, json } = memory();
    await generateIssue(tools(store, fakeModel().model), real);
    const [section] = issueSchema.parse(json('issues/issue-4.json')).sections;
    const urls = (index: number) =>
      section!.steps[index]!.sourceIds.map((id) => section!.sources.find((item) => item.id === id)!.url);
    expect(urls(0)).toEqual(['https://example.org/2', 'https://example.org/3']);
    expect(urls(1)).toEqual(['https://example.org/1']);
    expect(section!.sources[0]!.title).toBe('Джерело 1');
    expect(section!.steps[4]!.markdown).toMatch(/Джерела та додаткові матеріали\n\n- \[Джерело 1\]\(<https:\/\/example.org\/1>\): Розділ 1\. Тут є рідкісні листи\. \(5 хв\)$/);
  });

  it('does not create a second issue when run again', async () => {
    const { store } = memory();
    await generateIssue(tools(store, fakeModel().model), real);
    const again = fakeModel();
    expect((await generateIssue(tools(store, again.model), real)).kind).toBe('exists');
    expect(again.calls).toEqual([]);
  });

  it('opens a missed issue at once, and the next Saturday still gets its own', async () => {
    const { store, json } = memory();
    const run = (time: string) =>
      generateIssue(tools(store, fakeModel().model, { now: new Date(time) }), real);
    const sunday = '2026-12-20T10:00:00Z';
    expect(await run(sunday)).toEqual({ kind: 'published', id: 'issue-4' });
    const issue = issueSchema.parse(json('issues/issue-4.json'));
    expect(issue.publishedOn).toBe('2026-12-19');
    expect(isUnlocked(issue, new Date(sunday))).toBe(true);
    expect((await run('2026-12-21T10:00:00Z')).kind).toBe('exists');
    expect(await run('2026-12-26T05:17:00Z')).toEqual({ kind: 'published', id: 'issue-5' });
    expect(issueSchema.parse(json('issues/issue-5.json')).title).toContain('Індія');
  });

  it('continues after issues imported by hand and avoids their topics', async () => {
    const { store, json } = memory({
      'sync/app.json': { version: 1, mistakes: [], issues: [{ number: 6, topics: [{ topic: 'country', title: 'США' }] }] },
    });
    expect((await generateIssue(tools(store, fakeModel().model), real)).id).toBe('issue-7');
    expect(issueSchema.parse(json('issues/issue-7.json')).sections[0]!.title).toBe('Індія');
  });

  it('gives a trial issue a separate number and no lock', async () => {
    const { store, json } = memory();
    expect((await generateIssue(tools(store, fakeModel().model), { trial: true })).id).toBe('trial-9001');
    expect(issueSchema.parse(json('issues/trial-9001.json')).unlocksAt).toBeUndefined();
    expect((await generateIssue(tools(store, fakeModel().model), real)).id).toBe('issue-4');
    // The trial was read too, so its topics are not repeated.
    expect(issueSchema.parse(json('issues/issue-4.json')).title).toContain('Індія');
  });
});

describe('stopping to look', () => {
  it('shows the topics for free', async () => {
    const { store, data } = memory();
    const fake = fakeModel();
    expect((await generateIssue(tools(store, fake.model), { trial: false, stopAfter: 'topics' })).kind).toBe('paused');
    expect(fake.calls).toEqual([]);
    expect(data.get('upcoming.md')).toContain('**Issue 4:** United States · Louis Vuitton');
  });

  it('pauses after the research and then uses the facts as edited by hand', async () => {
    const { store, data } = memory();
    const first = fakeModel();
    expect((await generateIssue(tools(store, first.model), { trial: false, stopAfter: 'research' })).kind).toBe('paused');
    expect(first.named('text')).toEqual([]);
    expect(first.named('research')).toHaveLength(4);
    const path = 'work/issue-4/country/1-research.json';
    data.set(path, data.get(path)!.replace('Факт 1.1', 'Факт від редактора'));
    const second = fakeModel();
    expect((await generateIssue(tools(store, second.model), real)).kind).toBe('published');
    expect(second.named('research')).toEqual([]);
    expect(second.named('text')[0]!.input).toContain('Факт від редактора');
  });
});

describe('the fact-checker at the first checkpoint', () => {
  const country = (request: ModelRequest<unknown>) => request.input.includes('Subject: США');

  it('removes a false fact, has the gap filled and checks only what is new', async () => {
    const { store, json } = memory();
    const added = { ...research, facts: [{ ...research.facts[0]!, claim: 'Новий факт' }] };
    const fake = fakeModel({
      check_research: (_request, call) => ({
        problems: call === 1 ? [{ factNumber: 1, problem: 'Хибно.', serious: true }, { factNumber: 2, problem: 'Дрібниця.', serious: false }] : [],
      }),
      research: (_request, call) => (call === 2 ? added : research),
    });
    expect((await generateIssue(tools(store, fake.model), real)).kind).toBe('published');
    expect(fake.named('research')[1]!.input).toContain('Факт 1.1 — Хибно.');
    expect(fake.named('check_research')[1]!.input).toContain('NEW Новий факт');
    expect(fake.named('check_research')[1]!.input).not.toContain('NEW Факт');
    const saved = json('work/issue-4/country/1-research.json') as typeof research & { approved: boolean };
    expect(saved.approved).toBe(true);
    const claims = saved.facts.map((fact) => fact.claim);
    expect(claims).not.toContain('Факт 1.1');
    expect(claims).toEqual(expect.arrayContaining(['Факт 1.2', 'Новий факт']));
  });

  it('never lets the writer start while something essential is missing', async () => {
    const fake = fakeModel({
      check_research: (request) => ({ problems: country(request) ? [{ factNumber: 0, problem: 'Немає столиці.', serious: true }] : [] }),
    });
    const outcome = await generateIssue(tools(memory().store, fake.model), real);
    expect(outcome).toMatchObject({ kind: 'draft', problems: [expect.stringContaining('Немає столиці.')] });
    expect(fake.named('text').filter(country)).toEqual([]);
  });

  it('also checks research saved before this checkpoint existed', async () => {
    const { guidingQuestion: _a, misconceptions: _b, furtherReading: _c, ...old } = research;
    const { store } = memory({ 'work/issue-4/country/1-research.json': old });
    const fake = fakeModel();
    expect((await generateIssue(tools(store, fake.model), real)).kind).toBe('published');
    expect(fake.calls[0]!.input).toContain('There is no further reading');
    expect(fake.calls[1]).toMatchObject({ name: 'check_research' });
  });
});

describe('lessons as stories', () => {
  it('recognises commands to the reader, but not similar words or quotations', () => {
    expect(commandsIn('Знайдіть мапу й уявіть місто. Прикрийте підпис, простежте лінію, перевірте.')).toHaveLength(5);
    expect(commandsIn('Навіть уночі місто стоїть. Мить, шість, четверте, пам’ять. «Тримайтеся, чекайте!» — гукнув він.')).toEqual([]);
  });

  it('has only the steps with tasks written again', async () => {
    const { store, json } = memory();
    const tasks = structuredClone(text);
    tasks.steps[1]!.markdown += ' Знайдіть на мапі столицю.';
    const fake = fakeModel({ text: (_request, call) => (call === 1 ? tasks : text) });
    expect((await generateIssue(tools(store, fake.model), real)).kind).toBe('published');
    expect(fake.named('text')).toHaveLength(5);
    expect(fake.named('text')[1]!.input).toContain('Step 2: It tells the reader what to do: Знайдіть.');
    const [section] = issueSchema.parse(json('issues/issue-4.json')).sections;
    expect(commandsIn(section!.steps[1]!.markdown)).toEqual([]);
  });

  it('does not block an issue over style alone', async () => {
    const tasks = structuredClone(text);
    tasks.steps[0]!.markdown += ' Уявіть місто.';
    const fake = fakeModel({ text: () => tasks });
    expect((await generateIssue(tools(memory().store, fake.model), real)).kind).toBe('published');
    // One text and two more attempts for each of the four sections.
    expect(fake.named('text')).toHaveLength(12);
  });
});

describe('finished issues', () => {
  it('are also saved as a readable page, with answers at the end and a review', async () => {
    const { store, data } = memory();
    await generateIssue(tools(store, fakeModel().model), real);
    await generateIssue(tools(store, fakeModel().model, { now: new Date('2026-12-26T05:17:00Z') }), real);
    const page = data.get('magazines/issue-5.md')!;
    expect(page).toContain('## Країна: Індія');
    expect(page).toContain('![Опис](https://example.org/a.jpg)');
    const [lesson, answers] = page.split('## Відповіді та пояснення');
    expect(lesson).toContain('## Повторення');
    expect(lesson).not.toContain('Бо так.');
    // Twenty questions of this issue and one from the issue before.
    expect(answers!.match(/Бо так\./g)).toHaveLength(21);
    expect(answers).not.toMatch(/\*\*[А-Ґ]\. (Ні|Можливо)/);
    expect(data.get('magazines/README.md')).toMatch(/issue-5\.md[^]*issue-4\.md/);
  });

  it('are never overwritten, even if the index was lost', async () => {
    const { store, data } = memory();
    await generateIssue(tools(store, fakeModel().model), real);
    const first = data.get('issues/issue-4.json')!;
    data.delete('index.json');
    data.delete('work/issue-4/0-topics.json');
    for (const path of [...data.keys()]) if (path.startsWith('work/')) data.delete(path);
    data.set('topics/country.md', '- Перу');
    await generateIssue(tools(store, fakeModel().model), real);
    expect(data.get('issues/issue-4.json')).toContain('Перу');
    const aside = [...data.keys()].filter((path) => path.startsWith('archive/issue-4-'));
    expect(aside.map((path) => data.get(path))).toEqual([first]);
  });
});

describe('when something is wrong', () => {
  it('asks again if a step has no question, and drops a photo with a false caption', async () => {
    const { store, json } = memory();
    const gap = { questions: quiz.questions.map((item) => (item.stepNumber === 5 ? { ...item, stepNumber: 4 } : item)) };
    const fake = fakeModel({
      quiz: (_request, call) => (call === 1 ? gap : quiz),
      check: (_request, call) => ({ problems: call === 1 ? [{ ...problem, part: 'photo', number: 1 }] : [] }),
    });
    expect((await generateIssue(tools(store, fake.model), real)).kind).toBe('published');
    expect(fake.named('quiz')[1]!.input).toContain('No questions for steps 5.');
    const issue = issueSchema.parse(json('issues/issue-4.json'));
    expect(issue.sections.map((section) => section.media.length)).toEqual([0, 1, 1, 1]);
    expect(fake.named('check')).toHaveLength(4);
    expect(fake.named('check')[0]!.input).toContain('Автор, CC0, https://example.org/a');
  });

  it('checks only new photos in a section whose text has already passed', async () => {
    const { store, data, json } = memory();
    const broken = fakeModel({
      research: (request) => {
        if (request.input.includes('Леонардо')) throw new Error('OpenAI responded 500');
        return research;
      },
    });
    expect((await generateIssue(tools(store, broken.model), real)).kind).toBe('draft');
    // The owner wants other photos for a finished section.
    data.delete('work/issue-4/country/3-photos.json');
    data.delete('work/issue-4/country/6-section.json');
    const again = fakeModel();
    expect((await generateIssue(tools(store, again.model), real)).kind).toBe('published');
    expect(again.calls.slice(0, 4).map((call) => call.name)).toEqual(['photo_search', 'photos', 'check', 'research']);
    expect(again.named('check')[0]!.input).toContain('Check only the photos.');
    expect(again.named('check')[0]!.searches).toBe(2);
    expect(issueSchema.parse(json('issues/issue-4.json')).sections[0]!.media).toHaveLength(1);
  });

  it('corrects only the flagged step and follows up only that problem', async () => {
    const { store, json } = memory();
    const changed = { steps: text.steps.map((step, i) => ({ ...step, heading: `Змінено ${i + 1}` })) };
    const fake = fakeModel({
      check: (_request, call) => ({ problems: call === 1 ? [problem, { ...problem, number: 3, serious: false }] : [] }),
      text: (_request, call) => (call === 2 ? changed : text),
    });
    expect((await generateIssue(tools(store, fake.model), real)).kind).toBe('published');
    expect(fake.named('text')[1]!.input).toContain('Хибний рік.');
    expect(fake.named('check')[1]!.input).toContain('Do not check the rest again');
    const [section] = issueSchema.parse(json('issues/issue-4.json')).sections;
    expect(section!.steps.map((step) => step.heading)).toEqual(['Крок 1', 'Змінено 2', 'Крок 3', 'Крок 4', 'Крок 5']);
    expect(fake.named('quiz')).toHaveLength(4);
  });

  it('keeps a draft after the last correction, and the next run continues from it', async () => {
    const { store, data } = memory();
    const strict = fakeModel({ check: (request) => ({ problems: request.input.includes('Subject: США') ? [problem] : [] }) });
    const outcome = await generateIssue(tools(store, strict.model), real);
    expect(outcome).toMatchObject({ kind: 'draft', problems: [expect.stringContaining('Хибний рік.')] });
    // One text and then every allowed correction.
    const { corrections } = await readSettings(store);
    expect(strict.named('text').filter((call) => call.input.includes('Subject: США'))).toHaveLength(corrections + 1);
    expect(data.has('index.json')).toBe(false);

    const retry = fakeModel();
    expect((await generateIssue(tools(store, retry.model), real)).kind).toBe('published');
    expect(retry.calls.map((call) => call.name)).toEqual(['text', 'check']);
    expect(data.has('drafts/issue-4.json')).toBe(false);
  });

  it('drops dead sources with their facts and asks only for what is missing', async () => {
    const { store, json } = memory();
    // Step 1 rests on sources 2 and 3. Without both it has no facts left.
    const extra = {
      ...research,
      sources: [{ title: 'Нове', url: 'https://example.org/new?utm_source=openai', publisher: 'Музей' }, ...research.sources.slice(0, 1)],
      facts: FIVE.map((n) => ({ stepNumber: 1, claim: `Новий факт ${n}`, asOf: '', caveat: '', sourceNumbers: [1] })),
    };
    const more = { ...research, sources: [...research.sources, { title: '4', url: 'https://example.org/4', publisher: '' }] };
    const fake = fakeModel({ research: (_request, call) => (call === 2 ? extra : more) });
    const checkLink = async (url: string) => (/[23]$/.test(url) ? 404 : 200);
    const lists = { trial: false, stopAfter: 'research' } as const;
    await generateIssue(tools(store, fake.model, { checkLink }), lists);
    expect(fake.named('research')[1]!.input).toContain('Step 1 “Крок 1”: 0 confirmed facts');
    const saved = json('work/issue-4/country/1-research.json') as typeof research;
    expect(saved.sources.map((item) => item.url)).toEqual([1, 4, 'new'].map((n) => `https://example.org/${n}`));
    expect(saved.facts.filter((fact) => fact.stepNumber === 1).map((fact) => fact.sourceNumbers)).toEqual(Array(5).fill([3]));
  });

  it('does not repeat a search that was stopped, and keeps the facts found before', async () => {
    const { store } = memory();
    const thin = { ...research, facts: research.facts.filter((fact) => fact.stepNumber !== 5) };
    const slow = fakeModel({
      research: (request, call) => {
        if (call === 1) return thin;
        if (request.input.includes('Subject: США')) throw new Error('Search stopped: over 5 min');
        return research;
      },
    });
    const outcome = await generateIssue(tools(store, slow.model), real);
    expect(outcome).toMatchObject({ kind: 'draft', problems: ['Country: Search stopped: over 5 min'] });
    expect(slow.named('research').filter((call) => call.input.includes('Subject: США'))).toHaveLength(2);
    const retry = fakeModel();
    expect((await generateIssue(tools(store, retry.model), real)).kind).toBe('published');
    expect(retry.named('research')).toHaveLength(1);
    expect(retry.named('research')[0]!.input).toContain('only NEW facts');
  });

  it('accepts a blocked page only if the search really opened it', async () => {
    const run = async (consulted: string[]) => {
      const fake = fakeModel();
      const model: Model = { ask: async (request) => ({ ...(await fake.model.ask(request)), consulted }) };
      return (await generateIssue(tools(memory().store, model, { checkLink: async () => 403 }), real)).kind;
    };
    expect(await run([])).toBe('draft');
    expect(await run([1, 2, 3].map((n) => `https://example.org/${n}/`))).toBe('published');
  });

  it('repeats one failed request and keeps the other sections', async () => {
    const { store } = memory();
    const once = fakeModel({
      quiz: (_request, call) => {
        if (call === 1) throw new Error('OpenAI responded 500');
        return quiz;
      },
    });
    expect((await generateIssue(tools(store, once.model), real)).kind).toBe('published');

    const other = memory().store;
    const broken = fakeModel({
      research: (request) => {
        if (request.input.includes('Леонардо')) throw new Error('OpenAI responded 500');
        return research;
      },
    });
    expect(await generateIssue(tools(other, broken.model), real)).toMatchObject({ kind: 'draft', problems: ['Painter: OpenAI responded 500'] });
    const retry = fakeModel();
    expect((await generateIssue(tools(other, retry.model), real)).kind).toBe('published');
    expect(retry.named('research')).toHaveLength(1);
  });

  it('stops everything once the budget is spent', async () => {
    const fake = fakeModel({
      text: () => {
        throw new Error('Spending limit reached: $4');
      },
    });
    expect((await generateIssue(tools(memory().store, fake.model), real)).kind).toBe('draft');
    expect(fake.calls.map((call) => call.name)).toEqual(['research', 'check_research', 'text']);
  });

  it('sends repeated answers back to the quiz maker before paying for a fact check', async () => {
    const bad = structuredClone(quiz);
    bad.questions[0]!.wrong = ['так', 'Ні'];
    const fake = fakeModel({ quiz: (_request, call) => (call === 1 ? bad : quiz) });
    expect((await generateIssue(tools(memory().store, fake.model), real)).kind).toBe('published');
    expect(fake.calls.slice(0, 8).map((call) => call.name)).toEqual(['research', 'check_research', 'text', 'photo_search', 'photos', 'quiz', 'quiz', 'check']);
    expect(fake.named('quiz')[1]!.input).toContain('Some choices are the same');
  });

  it('keeps citations out of the reading text', async () => {
    const { store, json } = memory();
    const messy = structuredClone(text);
    messy.steps[0]!.markdown += 'Кінець. ([example.org](https://example.org/1), [b.org](https://b.org/x))';
    await generateIssue(tools(store, fakeModel({ text: () => messy }).model), real);
    const first = issueSchema.parse(json('issues/issue-4.json')).sections[0]!;
    expect(first.steps[0]!.markdown.endsWith('Кінець.')).toBe(true);
  });

  it('searches photos with the saved words and then with the topic itself', async () => {
    const searched: string[] = [];
    const photos = async (query: string) => {
      searched.push(query);
      return [];
    };
    const fake = fakeModel();
    await generateIssue(tools(memory().store, fake.model, { photos }), real);
    expect(searched.slice(0, 2)).toEqual(['museum', 'United States']);
    // Nothing was found, so there are no pictures to look at.
    expect(fake.named('photos')).toEqual([]);
  });

  it('looks up web finds on Wikimedia and links to other originals only if they are real', async () => {
    const { store, json, data } = memory();
    const searched: string[] = [];
    const find = (stepNumber: number, pageUrl: string) => ({ stepNumber, pageUrl, title: 'Запис', about: 'Його ховали 20 років.' });
    const fake = fakeModel({
      photo_search: () => ({
        finds: [
          find(1, 'https://commons.wikimedia.org/wiki/File:Mona_Lisa.jpg'),
          find(2, 'https://museum.example.org/item?utm_source=openai'),
          find(3, 'https://invented.example.org/item'),
          find(4, 'http://unsafe.example.org/item'),
        ],
      }),
    });
    const model: Model = {
      ask: async (request) => ({ ...(await fake.model.ask(request)), consulted: ['https://museum.example.org/item'] }),
    };
    const photos = async (query: string) => {
      searched.push(query);
      return query.startsWith('File:')
        ? [{ url: 'https://example.org/a.jpg', creditUrl: 'https://example.org/a', creator: 'Автор', license: 'CC0', description: '' }]
        : [];
    };
    expect((await generateIssue(tools(store, model, { photos }), real)).kind).toBe('published');
    expect(searched[0]).toBe('File:Mona Lisa.jpg');
    const [section] = issueSchema.parse(json('issues/issue-4.json')).sections;
    expect(section!.media).toMatchObject([
      { kind: 'image', license: 'CC0' },
      { kind: 'link', url: 'https://museum.example.org/item', caption: 'Запис. Його ховали 20 років.' },
    ]);
    expect(section!.steps.map((step) => step.mediaIds.length)).toEqual([1, 1, 0, 0, 0]);
    expect(data.get('magazines/issue-4.md')).toContain('([оригінал](<https://museum.example.org/item>))');
  });

  it('falls back on its own search when the web search is stopped', async () => {
    const { store, json } = memory();
    const fake = fakeModel({
      photo_search: () => {
        throw new Error('Search stopped: over 5 min');
      },
    });
    expect((await generateIssue(tools(store, fake.model), real)).kind).toBe('published');
    expect(issueSchema.parse(json('issues/issue-4.json')).sections[0]!.media).toHaveLength(1);
  });

  it('goes on without photos when OpenAI rejects the pictures', async () => {
    const fake = fakeModel({
      photos: () => {
        throw new Error('OpenAI responded 400: Error while downloading file');
      },
    });
    expect((await generateIssue(tools(memory().store, fake.model), real)).kind).toBe('published');
  });

  it('shows the photo editor only pictures that were really loaded', async () => {
    const fake = fakeModel();
    const loadImage = async () => undefined;
    expect((await generateIssue(tools(memory().store, fake.model, { loadImage }), real)).kind).toBe('published');
    expect(fake.named('photos')).toEqual([]);
    const second = fakeModel();
    await generateIssue(tools(memory().store, second.model), real);
    expect(second.named('photos')[0]!.images).toEqual(['data:image/jpeg;base64,AA==']);
  });

  it('publishes without photos if none are found', async () => {
    const { store, json } = memory();
    const none = { photos: async () => [] };
    expect((await generateIssue(tools(store, fakeModel().model, none), real)).kind).toBe('published');
    expect(issueSchema.parse(json('issues/issue-4.json')).sections[0]!.media).toEqual([]);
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
  expect(scienceFields(4)).toEqual(['quantum', 'psychology', 'neuroscience']);
  expect(scienceFields(6)).toEqual(['neuroscience', 'quantum', 'psychology']);
});

describe('OpenAI client', () => {
  const reply = {
    status: 'completed',
    usage: { input_tokens: 10, output_tokens: 5 },
    output: [
      { type: 'web_search_call', action: { type: 'search', sources: [{ type: 'url', url: 'https://example.org/' }] } },
      { type: 'web_search_call', action: { type: 'open_page', url: 'https://example.org/opened' } },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ country: 'Японія' }) }] },
    ],
  };
  const create = (responses: Response[], used: Usage, limits = {}) => {
    const sent: { body: string }[] = [];
    const model = openAiModel({
      apiKey: 'test',
      maxCalls: 10,
      maxDollars: 1,
      ...limits,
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
    return model.ask({ name: 'x', agent: 'writer', model: 'gpt-6.2-sol', instructions: '', input: '', searches: 3, minutes: 5, schema: z.object({ country: z.string() }) });
  };

  it('retries a busy server, caps searches and counts usage', async () => {
    const used = emptyUsage();
    const { model, sent } = create([new Response('', { status: 429 }), Response.json(reply)], used);
    expect((await ask(model)).consulted).toEqual(['https://example.org/', 'https://example.org/opened']);
    expect(JSON.parse(sent[1]!.body)).toMatchObject({ max_tool_calls: 3, store: false, text: { format: { strict: true } } });
    expect(used).toMatchObject({ calls: 2, searches: 2, inputTokens: 10, outputTokens: 5 });
    // 10 × $2 and 5 × $10 per million tokens, plus two searches at $0.01.
    expect(used.dollarsByAgent['writer']).toBeCloseTo(0.02007);
  });

  it('stops a search at its time limit without repeating it', async () => {
    const used = emptyUsage();
    const model = openAiModel({
      apiKey: 'test',
      maxCalls: 10,
      maxDollars: 1,
      usage: used,
      wait: async () => undefined,
      // Never answers, like a search that hangs.
      fetch: (_url, init) =>
        new Promise((_done, fail) => {
          init!.signal!.addEventListener('abort', () => fail(init!.signal!.reason));
        }),
    });
    const { z } = await import('zod');
    const request = { name: 'x', agent: 'researcher', model: 'gpt-6.2-sol', instructions: '', input: '', schema: z.object({}) };
    await expect(model.ask({ ...request, searches: 1, minutes: 0.001 })).rejects.toThrow('Search stopped');
    expect(used.calls).toBe(1);
  });

  it('stops at once when the OpenAI account is out of credit', async () => {
    const used = emptyUsage();
    const refusal = Response.json({ error: { type: 'insufficient_quota' } }, { status: 429 });
    const failure: unknown = await ask(create([refusal], used).model).catch((cause: unknown) => cause);
    expect(String(failure)).toContain('OpenAI spending limit reached');
    expect(isFinal(failure)).toBe(true);
    expect(used.calls).toBe(1);
  });

  it('does not retry a rejected key and stops at the call limit', async () => {
    const used = emptyUsage();
    await expect(ask(create([new Response('', { status: 401 })], used).model)).rejects.toThrow('401');
    expect(used.calls).toBe(1);
    await expect(ask(create([], used, { maxCalls: 1 }).model)).rejects.toThrow('Request limit reached');
    const rich = { ...emptyUsage(), dollars: 1 };
    await expect(ask(create([], rich).model)).rejects.toThrow('Spending limit reached');
    expect(rich.calls).toBe(0);
  });
});

it('uses only photos with a clear reusable licence', async () => {
  const page = (license: string, mime = 'image/jpeg', width = 900) => ({
    title: `File:${license}.jpg`,
    imageinfo: [
      { thumburl: 'https://example.org/wikipedia/commons/t.jpg?x=1', descriptionurl: 'https://example.org/p', mime, width, extmetadata: { LicenseShortName: { value: license }, Artist: { value: '<a href="x">Автор</a>' } } },
    ],
  });
  const body = { query: { pages: { 1: page('CC BY-SA 4.0'), 2: page('Fair use'), 3: page('CC BY-NC 4.0'), 4: page('CC0', 'image/svg+xml', 300), 5: page('CC0', 'image/jpeg', 300) } } };
  const search = commonsSearch(async () => Response.json(body), async () => undefined);
  expect(await search('test')).toMatchObject([{ license: 'CC BY-SA 4.0', creator: 'Автор', url: 'https://example.org/wikipedia/commons/t.jpg' }, { license: 'CC0' }]);
});

it('looks up one Wikimedia record by its name', async () => {
  const asked: URL[] = [];
  const search = commonsSearch(async (url) => {
    asked.push(new URL(String(url)));
    return Response.json({ query: { pages: {} } });
  }, async () => undefined);
  expect(await search('File:Mona Lisa.jpg')).toEqual([]);
  expect(asked[0]!.searchParams.get('titles')).toBe('File:Mona Lisa.jpg');
  expect(asked[0]!.searchParams.has('generator')).toBe(false);
});

it('loads a picture again after a refusal and skips what is not a picture', async () => {
  const answers = [
    new Response('', { status: 429 }),
    new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/png' } }),
    new Response('<html>', { headers: { 'content-type': 'text/html' } }),
  ];
  const load = imageLoader(async () => answers.shift()!, async () => undefined);
  expect(await load('https://example.org/a.png')).toBe('data:image/png;base64,AQI=');
  expect(await load('https://example.org/b')).toBeUndefined();
});
