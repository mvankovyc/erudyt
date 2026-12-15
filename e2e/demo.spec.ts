import { expect, test } from '@playwright/test';
import { issueOne } from '../src/fixtures/issues';
import { openTrail, readTrail } from './helpers';

test('demo issues stay separate from the real archive', async ({ page }) => {
  // Photos are replaced, so that the test never depends on a live website.
  await page.route('https://*.wikimedia.org/**', (route) => route.abort());
  await page.goto('./#/');
  await page.getByRole('button', { name: 'Переглянути демо-випуски' }).click();
  await expect(page.getByRole('heading', { name: 'Демо: несподіваний погляд' })).toBeVisible();
  await openTrail(page, 'Естонія');
  await readTrail(page, 3);

  await page.getByRole('button', { name: 'До мого архіву' }).click();
  await expect(page.getByText('Тут ще немає випусків')).toBeVisible();
  await page.goto('./#/import');
  await page.getByLabel('Або вставте JSON чи текст випуску').fill(JSON.stringify(issueOne));
  await page.getByRole('button', { name: 'Перевірити випуск' }).click();
  await page.getByRole('button', { name: 'Зберегти випуск' }).click();
  await expect(page.getByText('0 з 4 розділів')).toBeVisible();
  await page.goto('./#/');
  await page.getByRole('button', { name: 'Переглянути демо-випуски' }).click();
  await expect(page.getByText('1 з 4 розділів')).toBeVisible();
});
