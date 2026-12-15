import { expect, test } from '@playwright/test';
import { issueOne, issueTwo } from '../src/fixtures/issues';
import { completeSection, importIssue, openTrail, readTrail, takeTest } from './helpers';

test('Chanel scenario: only completed sections are tested', async ({ page }) => {
  // Chanel comes first here, so that it can be the only finished section of its issue.
  const [country, fashion, ...others] = issueTwo.sections;
  const chanelFirst = { ...issueTwo, sections: [fashion!, country!, ...others] };
  await importIssue(page, issueOne);
  await importIssue(page, chanelFirst);
  for (const section of issueOne.sections) await completeSection(page, issueOne, section.title);
  await completeSection(page, chanelFirst, 'Chanel');
  await page.goto(`./#/issue/${issueTwo.id}`);

  await page.getByRole('button', { name: 'Тест за випуском', exact: true }).click();
  const weekly = await takeTest(page, 5);
  expect(weekly.filter((prompt) => !prompt.startsWith('Chanel'))).toEqual([]);
  await expect(page.getByRole('heading', { name: '5 з 5 · 100%' })).toBeVisible();

  await page.getByRole('link', { name: 'Повторення', exact: true }).click();
  await page.getByRole('button', { name: 'Повне повторення' }).click();
  await expect(page.getByText('Охоплено 5 із 5 розділів')).toBeVisible();
  const review = await takeTest(page, 5);
  expect(review.join()).not.toMatch(/Сінгапур|Клімт|упередження/);
});

test('a test closed midway resumes with its answer', async ({ page }) => {
  await importIssue(page, issueOne);
  await completeSection(page, issueOne, 'Швейцарія');
  await page.getByRole('button', { name: 'Короткий тест розділу' }).click();
  const prompt = await page.locator('legend').innerText();
  await page.getByLabel('Хибний варіант', { exact: true }).check();
  await page.getByRole('button', { name: 'Перевірити' }).click();
  await expect(page.getByRole('status')).toContainText('✗ Неправильно');

  await page.goto('about:blank');
  await page.goto('./#/revision');
  await page.getByRole('link', { name: /Продовжити тест/ }).click();
  await expect(page.locator('legend')).toHaveText(prompt);
  await expect(page.getByRole('status')).toContainText('✗ Неправильно');
  await expect(page.getByLabel(/Ваша відповідь/)).toBeDisabled();
});

test('reading resumes from both tabs despite a newer issue', async ({ page }) => {
  await importIssue(page, issueOne);
  await openTrail(page, 'Швейцарія');
  await page.getByRole('link', { name: /Крок 1/ }).click();
  await page.getByRole('button', { name: 'Прочитано' }).click();
  const stepTwo = page.getByRole('heading', { name: 'Крок 2: Швейцарія' });
  await page.getByRole('link', { name: /Крок 2/ }).click();
  await expect(stepTwo).toBeVisible();
  await importIssue(page, issueTwo);
  await page.goto('./#/');
  await page.reload();
  const resume = page.getByRole('link', { name: /Продовжити/ });
  await expect(resume).toContainText('Випуск 1 · Швейцарія · крок 2 з 2');
  await resume.click();
  await expect(stepTwo).toBeVisible();

  await page.getByRole('link', { name: 'Теми', exact: true }).click();
  await page.getByLabel('Пошук за назвою').fill('швейц');
  await page.getByRole('link', { name: /Швейцарія/ }).click();
  await openTrail(page, 'Швейцарія');
  await expect(page.getByRole('link', { name: /Крок 1.*прочитано/ })).toBeVisible();
  await page.getByRole('link', { name: /Крок 2.*відкрито/ }).click();
  await expect(stepTwo).toBeVisible();
});

test('a malformed import names the problem and saves nothing', async ({ page }) => {
  await page.goto('./#/import');
  const broken = { ...issueOne, publishedOn: '2026-02-31' };
  await page.getByLabel('Або вставте JSON чи текст випуску').fill(JSON.stringify(broken));
  await page.getByRole('button', { name: 'Перевірити випуск' }).click();
  await expect(page.getByRole('alert')).toContainText('publishedOn');
  await page.goto('./#/');
  await expect(page.getByText('Тут ще немає випусків')).toBeVisible();
});

test('the production build reloads offline', async ({ page, context }) => {
  await importIssue(page, issueOne);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await openTrail(page, 'Швейцарія');
  await page.getByRole('link', { name: /Крок 1/ }).click();
  await expect(page.getByRole('heading', { name: 'Крок 1: Швейцарія' })).toBeVisible();
});

test('nothing scrolls sideways at 360 px', async ({ page }) => {
  await importIssue(page, issueOne);
  const lesson = `lesson/${issueOne.sections[0]!.id}/${issueOne.sections[0]!.steps[0]!.id}`;
  const trail = `section/${issueOne.sections[0]!.id}`;
  for (const route of [trail, '', 'topics', 'revision', 'import', `issue/${issueOne.id}`, lesson]) {
    await page.goto(`./#/${route}`);
    await expect(page.locator('h1, h2').first()).toBeVisible();
    const overflow = await page.evaluate(
      // Not innerWidth: mobile browsers widen it when the content overflows.
      () => document.documentElement.scrollWidth - screen.width,
    );
    expect(overflow, `route /${route}`).toBeLessThanOrEqual(0);
    const enlarged = await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
      const extra = document.documentElement.scrollWidth - screen.width;
      document.documentElement.style.fontSize = '';
      return extra;
    });
    expect(enlarged, `route /${route} at 200% text`).toBeLessThanOrEqual(0);
  }
});

test('the main path opens its four subpaths one after another', async ({ page }) => {
  await importIssue(page, issueOne);
  const titles = issueOne.sections.map((section) => section.title);
  const closed = page.locator('.banner.closed');
  await expect(closed).toHaveCount(3);
  await expect(closed.first()).toContainText(`Спершу завершіть «${titles[0]}»`);
  // Neither a typed address nor the topic list can skip ahead.
  const second = issueOne.sections[1]!;
  await page.goto(`./#/lesson/${second.id}/${second.steps[0]!.id}`);
  await expect(page.getByRole('heading', { name: 'Стежка випуску' })).toBeVisible();
  await page.goto('./#/topics');
  await expect(page.getByRole('link', { name: new RegExp(second.title) })).toContainText('Закрито');

  await page.goto(`./#/issue/${issueOne.id}`);
  for (const [index, title] of titles.entries()) {
    await openTrail(page, title);
    await expect(closed).toHaveCount(3 - index);
    await readTrail(page, 2);
    const next = titles[index + 1];
    if (next) await page.getByRole('link', { name: `Наступний розділ: ${next}` }).click();
  }
  await page.getByRole('link', { name: 'До стежки випуску' }).click();
  await expect(page.getByText('Випуск пройдено')).toBeVisible();
  // A finished subpath can be opened again, and its test starts from the path.
  await page.getByRole('heading', { name: titles[0]!, exact: true }).click();
  await page.getByRole('button', { name: /Короткий тест розділу/ }).click();
  await expect(page.getByText(/Запитання 1 з/)).toBeVisible();
});

test('a subpath opens step by step and leads through section, day and cumulative tests', async ({ page }) => {
  await importIssue(page, issueOne);
  const section = issueOne.sections[0]!;
  await openTrail(page, section.title);
  await expect(page.getByRole('link', { name: /Крок 2/ })).toHaveCount(0);
  await expect(page.locator('.trail > li').filter({ hasText: 'Крок 2' })).toContainText('закрито');
  // A typed address cannot skip ahead either.
  await page.goto(`./#/lesson/${section.id}/${section.steps[1]!.id}`);
  await expect(page.getByRole('heading', { name: section.title, exact: true })).toBeVisible();

  await page.getByRole('link', { name: /Крок 1/ }).click();
  await page.getByRole('button', { name: 'Прочитано' }).click();
  await page.getByRole('link', { name: /Крок 2/ }).click();
  await page.getByRole('button', { name: 'Завершити розділ' }).click();

  await page.getByRole('button', { name: 'Короткий тест розділу' }).click();
  await takeTest(page, 5);
  await page.getByRole('button', { name: 'Тест за сьогодні' }).click();
  await takeTest(page, 5);
  await page.getByRole('button', { name: 'Тест за всіма випусками' }).click();
  await takeTest(page, 5);
  await page.goto(`./#/section/${section.id}`);
  await expect(page.getByText('5 з 5 · 100%')).toBeVisible();
});
