import { expect, it } from 'vitest';
import { issueSchema } from '../contract/schema';
import { MISSING_SOURCE, parseMagazine, withFinalIds } from './parseMagazine';
import { conversionPrompt } from './prompt';

// Synthetic text: it only exercises the formats that a chat answer may contain.
const text = `# Тестовий журнал. Випуск 7
12 грудня 2026

## 🌍 1. Країна: Тестландія
### Географія
Перший абзац про гори.【12†source】

Другий абзац з [джерелом](https://example.org/geo) і [пасткою](javascript:alert).
<AsyncImage query="гори Тестландії" />
<div class="grid"><script>alert(1)</script></div>
### Історія
Текст про історію.
### Тест
1. Що є в країні?
А) Море
Б) Гори
2. Яка столиця?
А) Одна
Б) Друга
### Відповіді
1 — Б, 2 — А

## Модний дім — Тест Мод
Вступний текст.
### Джерела
- Архів: https://example.org/archive

## Художник: Тест Митець
Текст.

## Психологія: Тест Ефект
Текст.

## Підсумковий тест
1. Загальне запитання?
А) Так
Б) Ні
Відповідь: А
`;

const draft = parseMagazine(text, 'draft-x');
const [country, fashion, art, science] = draft.issue.sections;

it('reads the number, date and four section boundaries', () => {
  expect(draft.issue).toMatchObject({ number: 7, publishedOn: '2026-12-12' });
  expect(draft.issue.sections.map((section) => section.title)).toEqual([
    'Тестландія',
    'Тест Мод',
    'Тест Митець',
    'Тест Ефект',
  ]);
  expect(country!.steps.map((step) => step.heading)).toEqual(['Географія', 'Історія']);
  expect(art!.steps).toHaveLength(1);
  expect(science!.steps[0]!.markdown).toBe('Текст.');
});

it('separates quizzes from reading and matches the answer key', () => {
  const [first, second] = country!.questions;
  expect(country!.steps.map((step) => step.markdown).join()).not.toContain('Яка столиця');
  expect(first!.choices.find((c) => c.id === first!.correctChoiceId)?.text).toBe('Гори');
  expect(second!.choices.find((c) => c.id === second!.correctChoiceId)?.text).toBe('Одна');
});

it('keeps paragraphs, image hints and real links, and drops markup', () => {
  const step = country!.steps[0]!;
  expect(step.markdown).toContain('гори.');
  expect(step.markdown).toContain(MISSING_SOURCE);
  expect(step.markdown).toContain('\n\nДругий абзац');
  expect(step.markdown).not.toMatch(/<|javascript:|†/);
  expect(country!.media).toMatchObject([{ kind: 'unresolved', searchHint: 'гори Тестландії' }]);
  expect(country!.sources.map((source) => source.url)).toEqual(['https://example.org/geo']);
  expect(fashion!.sources).toMatchObject([{ title: 'Архів', url: 'https://example.org/archive' }]);
});

it('holds recap questions for review', () => {
  expect(draft.unparsed).toContain('Загальне запитання?');
  expect(draft.unparsed).toContain('Відповідь: А');
  expect(science!.questions).toEqual([]);
});

it('does not guess a missing answer or a mismatched letter', () => {
  const parsed = parseMagazine(
    '## Країна: Х\nТекст\n### Тест\n1. Так?\nА) Так\nБ) Ні\n### Відповіді\n1 — Г',
    'draft-y',
  );
  expect(parsed.issue.sections[0]!.questions[0]!.correctChoiceId).toBe('');
  expect(issueSchema.safeParse(parsed.issue).success).toBe(false);
});

it('turns draft IDs into final ones', () => {
  const final = withFinalIds(draft.issue);
  expect(final.id).toBe('issue-7');
  expect(JSON.stringify(final)).not.toContain('draft-x');
});

it('builds the prompt from the real schema', () => {
  const prompt = conversionPrompt();
  for (const field of ['correctChoiceId', 'nonVisualPrompt', 'searchHint', 'publishedOn']) {
    expect(prompt).toContain(field);
  }
});
