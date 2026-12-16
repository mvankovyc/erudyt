import { expect, type Page } from '@playwright/test';
import type { Issue } from '../src/contract/schema';

export async function paste(page: Page, text: string) {
  await page.goto('./#/import');
  await page.getByLabel('Або вставте JSON чи текст випуску').fill(text);
  await page.getByRole('button', { name: 'Перевірити випуск' }).click();
}

export async function importIssue(page: Page, issue: Issue) {
  await paste(page, JSON.stringify(issue));
  await page.getByRole('button', { name: 'Зберегти випуск' }).click();
  // Exact, because the preview heading also contains the title before saving finishes.
  await expect(page.getByRole('heading', { name: issue.title, exact: true })).toBeVisible();
}

/** Checks that this section is the expanded part of the main path. */
export async function openTrail(page: Page, title: string) {
  await expect(page.locator('.main-path details[open] h3')).toHaveText(title);
}

/** Reads every step of the current subpath in order and finishes the section. */
export async function readTrail(page: Page, steps: number) {
  for (let n = 1; n <= steps; n += 1) {
    const current = page.locator('[aria-current="step"] a');
    const href = (await current.getAttribute('href'))!;
    await current.click();
    await page
      .getByRole('button', { name: n === steps ? 'Завершити розділ' : 'Прочитано' })
      .click();
    // The trail moves on only after the step is saved.
    if (n < steps) await expect(current).not.toHaveAttribute('href', href);
  }
  await expect(page.getByText('✓ Розділ завершено')).toBeVisible();
}

export async function completeSection(page: Page, issue: Issue, title: string) {
  await page.goto(`./#/issue/${issue.id}`);
  await openTrail(page, title);
  await readTrail(page, 2);
}

/** Answers every question correctly and returns the prompts that were shown. */
export async function takeTest(page: Page, total: number): Promise<string[]> {
  const prompts: string[] = [];
  for (let n = 1; n <= total; n += 1) {
    await expect(page.getByText(`Запитання ${n} з ${total}`)).toBeVisible();
    prompts.push(await page.locator('legend').innerText());
    await page.getByLabel('Правильний варіант', { exact: true }).check();
    await page.getByRole('button', { name: 'Перевірити' }).click();
    await expect(page.getByRole('status')).toContainText('✓ Правильно');
    await page.getByRole('button', { name: n === total ? 'Показати результат' : 'Далі' }).click();
  }
  return prompts;
}
