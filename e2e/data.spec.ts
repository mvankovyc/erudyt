import { readFile } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { issueOne } from '../src/fixtures/issues';
import { completeSection, importIssue, openTrail, paste } from './helpers';

/** Builds a small solid PNG, so that no test depends on a live website. */
function makePng(size: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    const checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((size * 3 + 1) * size, 0))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const png = makePng(40);

const section = (heading: string) => `## ${heading}
### Вступ
Тестовий текст.
### Тест
1. Тестове запитання?
А) Так
Б) Ні
### Відповіді
1 — А — бо так у тексті
### Джерела
- Архів: https://example.org/archive
`;
const magazine = `# Випуск 9. Тестовий журнал
12.12.2026
${['Країна: Тестландія', 'Модний дім: Тест Мод', 'Художник: Тест Митець', 'Наука: Тест Ефект'].map(section).join('\n')}`;

test('pasted text becomes a draft, survives closing and can be fixed and published', async ({ page }) => {
  await paste(page, magazine);
  await expect(page.getByRole('heading', { name: 'Чернетка випуску' })).toBeVisible();
  await page.getByLabel('Тема випуску').fill('Виправлена тема');
  await page.goto('about:blank');
  await page.goto('./#/import');
  await page.getByRole('link', { name: /Виправлена тема/ }).click();

  await page.getByRole('button', { name: 'Опублікувати випуск' }).click();
  await expect(page.getByRole('alert')).toContainText('Потрібно виправити: 4');
  for (const topic of ['Країна', 'Модний дім', 'Художник', 'Наука']) {
    await page.getByRole('button', { name: `${topic} → запитання 1 → крок уроку` }).click();
    await page.locator(':focus').selectOption({ label: 'Вступ' });
  }
  await page.getByRole('button', { name: 'Опублікувати випуск' }).click();
  await expect(page.getByRole('heading', { name: 'Виправлена тема', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Тестландія' })).toBeVisible();
});

test('a phone photo can be attached and is shown in the lesson offline', async ({ page, context }) => {
  await importIssue(page, issueOne);
  await page.getByRole('button', { name: /Редагувати випуск/ }).click();
  await page.getByText(/^Країна: Швейцарія/).click();
  await page.getByText('1. Крок 1: Швейцарія').click();
  await page.getByRole('button', { name: 'Додати зображення' }).first().click();
  await page.getByLabel('Фото з телефона').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByText('✓ Фото з телефона додано')).toBeVisible();
  await page.getByLabel('Підпис').fill('Тестове фото');
  await page.getByLabel('Опис для незрячих').fill('Тестовий опис');
  await page.getByRole('button', { name: 'Опублікувати випуск' }).click();
  await openTrail(page, 'Швейцарія');
  await page.getByRole('link', { name: /Крок 1/ }).click();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  const image = page.getByRole('img', { name: 'Тестовий опис' }).first();
  await expect(image).toBeVisible();
  expect(await image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole('button', { name: /Збільшити зображення/ }).click();
  await page.getByRole('button', { name: 'Закрити' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('a broken image leaves its caption and source link', async ({ page }) => {
  await page.route('https://images.example.org/**', (route) => route.abort());
  const issue = structuredClone(issueOne);
  issue.sections[0]!.media.push({
    id: 'test-1-country-m1',
    kind: 'image',
    url: 'https://images.example.org/missing.jpg',
    caption: 'Підпис лишається',
    alt: 'Опис',
    creditUrl: 'https://example.org/credit',
    cacheable: false,
  });
  issue.sections[0]!.steps[0]!.mediaIds.push('test-1-country-m1');
  await importIssue(page, issue);
  await openTrail(page, 'Швейцарія');
  await page.getByRole('link', { name: /Крок 1/ }).click();
  await expect(page.getByText('Фото не завантажилося')).toBeVisible();
  await expect(page.getByText('Підпис лишається')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Джерело фото' })).toBeVisible();
});

test('a backup restores progress, and a damaged one changes nothing', async ({ page }) => {
  await importIssue(page, issueOne);
  await completeSection(page, issueOne, 'Швейцарія');

  await page.goto('./#/settings');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Завантажити резервну копію' }).click();
  const raw = await readFile(await (await downloading).path());

  const file = page.getByLabel('Файл резервної копії');
  await file.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(page.getByRole('alert')).toContainText('Резервна копія пошкоджена');
  await expect(page.getByRole('button', { name: 'Замінити й відновити' })).toBeHidden();

  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open('erudyt');
        open.onsuccess = () => {
          const tx = open.result.transaction(['issues', 'progress'], 'readwrite');
          tx.objectStore('issues').clear();
          tx.objectStore('progress').clear();
          tx.oncomplete = () => resolve(open.result.close());
        };
      }),
  );
  await page.reload();
  await page.goto('./#/');
  await expect(page.getByText('Тут ще немає випусків')).toBeVisible();
  await page.goto('./#/settings');
  await file.setInputFiles({ name: 'good.json', mimeType: 'application/json', buffer: raw });
  await page.getByRole('button', { name: 'Замінити й відновити' }).click();
  await expect(page.getByText('Дані відновлено.')).toBeVisible();
  await page.goto('./#/');
  await expect(page.getByText('1 з 4 розділів')).toBeVisible();
});

test('a mistake can be practised and then disappears', async ({ page }) => {
  await importIssue(page, issueOne);
  await completeSection(page, issueOne, 'Швейцарія');
  await page.getByRole('button', { name: 'Короткий тест розділу' }).click();
  await page.getByLabel('Хибний варіант', { exact: true }).check();
  await page.getByRole('button', { name: 'Перевірити' }).click();
  await page.goto('./#/revision');
  await expect(page.getByRole('heading', { name: 'Помилки: 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Робота над помилками' }).click();
  await page.getByLabel('Правильний варіант', { exact: true }).check();
  await page.getByRole('button', { name: 'Перевірити' }).click();
  await page.getByRole('button', { name: 'Показати результат' }).click();
  await page.getByRole('link', { name: 'До повторення' }).click();
  await expect(page.getByRole('heading', { name: /Останні/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Помилки/ })).toBeHidden();
});
