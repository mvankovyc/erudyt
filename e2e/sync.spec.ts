import { expect, test, type Page } from '@playwright/test';
import { SYNC_PATH } from '../src/contract/content';
import { testIssue } from '../src/fixtures/issues';
import { completeSection } from './helpers';

const titles = { country: 'Японія', fashion: 'Gucci', art: 'Фріда Кало', science: 'Заплутаність' };

/** Stands in for GitHub. No test ever contacts the real service. */
async function fakeGitHub(page: Page, files: Record<string, unknown>) {
  const uploads: { path: string; body: unknown }[] = [];
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (request.headers()['authorization'] !== 'Bearer good-key') return route.fulfill({ status: 401, headers });
    const path = new URL(request.url()).pathname.replace('/repos/me/erudyt-content/contents/', '');
    if (request.method() === 'PUT') {
      const { content } = request.postDataJSON() as { content: string };
      uploads.push({ path, body: JSON.parse(Buffer.from(content, 'base64').toString('utf8')) });
      return route.fulfill({ status: 201, headers, json: {} });
    }
    if (!(path in files)) return route.fulfill({ status: 404, headers, json: {} });
    return route.fulfill({ headers, json: files[path] });
  });
  return uploads;
}

async function connect(page: Page, key: string) {
  await page.goto('./#/settings');
  await page.getByLabel('Сховище (власник/назва)').fill('me/erudyt-content');
  await page.getByLabel('Ключ доступу GitHub').fill(key);
  await page.getByRole('button', { name: /Під’єднати|Зберегти й перевірити/ }).click();
}

test('a new issue downloads by itself, stays locked until its time and then opens', async ({ page }) => {
  const issue = { ...testIssue(4, titles), origin: 'generated' as const, unlocksAt: '2026-12-19T08:00:00+01:00' };
  await page.clock.install({ time: new Date('2026-12-19T06:50:00Z') });
  const uploads = await fakeGitHub(page, {
    'index.json': {
      version: 1,
      revision: [],
      issues: [{ id: issue.id, number: 4, revision: 1, path: 'issues/issue-4.json', trial: false, unlocksAt: issue.unlocksAt, topics: [] }],
    },
    'issues/issue-4.json': issue,
  });
  await connect(page, 'wrong-key');
  await expect(page.getByRole('alert')).toContainText('не прийняв ключ');
  await connect(page, 'good-key');
  await expect(page.getByText(`Завантажено: ${issue.title}`)).toBeVisible();
  expect(uploads.at(-1)).toMatchObject({ path: SYNC_PATH, body: { issues: [{ number: 4 }], mistakes: [] } });
  // The key is never shown again.
  await expect(page.getByLabel('Ключ доступу GitHub')).toHaveValue('');

  await page.goto('./#/');
  await expect(page.getByText(/Випуск 4 відкриється/)).toContainText('08:00');
  await expect(page.getByRole('link', { name: /Японія/ })).toHaveCount(0);
  await page.goto('./#/topics');
  await expect(page.getByText('Нічого не знайдено.')).toBeVisible();

  await page.goto('./#/');
  await page.clock.runFor('11:00');
  await expect(page.getByRole('link', { name: /Японія/ })).toBeVisible();
});

test('a trial issue is labelled and can be removed for good', async ({ page }) => {
  const issue = { ...testIssue(9001, titles), origin: 'trial' as const };
  await fakeGitHub(page, {
    'index.json': {
      version: 1,
      revision: [],
      issues: [{ id: issue.id, number: 9001, revision: 1, path: 'issues/trial-9001.json', trial: true, topics: [] }],
    },
    'issues/trial-9001.json': issue,
  });
  await connect(page, 'good-key');
  await expect(page.getByText(/Завантажено/)).toBeVisible();
  await page.goto(`./#/issue/${issue.id}`);
  await expect(page.getByText(/Пробний випуск/).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Повідомити про помилку' })).toHaveAttribute(
    'href',
    /^https:\/\/github\.com\/me\/erudyt-content\/issues\/new\?/,
  );
  await page.getByRole('button', { name: 'Видалити пробний випуск' }).click();
  await page.getByRole('button', { name: 'Точно видалити?' }).click();
  await expect(page.getByText('Тут ще немає випусків')).toBeVisible();
  await page.reload();
  await page.goto('./#/settings');
  await page.getByRole('button', { name: 'Зберегти й перевірити випуски' }).click();
  await expect(page.getByText('Нових випусків немає.')).toBeVisible();
});

test('an issue without one section can be finished and fully tested', async ({ page }) => {
  const full = testIssue(5, titles);
  const sections = full.sections.filter((section) => section.topic !== 'fashion');
  const issue = { ...full, origin: 'generated' as const, sections };
  await fakeGitHub(page, {
    'index.json': {
      version: 1,
      revision: [],
      issues: [{ id: issue.id, number: 5, revision: 1, path: 'issues/issue-5.json', trial: false, topics: [] }],
    },
    'issues/issue-5.json': issue,
  });
  await connect(page, 'good-key');
  await expect(page.getByText(/Завантажено/)).toBeVisible();
  for (const section of sections) await completeSection(page, issue, section.title);
  await page.goto(`./#/issue/${issue.id}`);
  await expect(page.getByText('3 з 3 розділів')).toBeVisible();
  await expect(page.getByText('Випуск пройдено')).toBeVisible();
  await page.getByRole('button', { name: 'Повний тест за випуском' }).click();
  await expect(page.getByText(/Запитання 1 з/)).toBeVisible();
});
