import { expect, type Locator, type Page } from '@playwright/test';

/** The demonstration accounts (src/core/demo-seed.ts). */
export const PASSWORD = 'MsmDemo2026';

export async function signIn(page: Page, username: string, password = PASSWORD): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
}

/** A value that does not collide when the suite runs again on the same server. */
export const unique = (prefix: string): string => `${prefix}-${Date.now().toString(36).toUpperCase().slice(-6)}`;

/** Opens a screen through the address bar and waits for its title. */
export async function open(page: Page, path: string, title: string | RegExp): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 2, name: title })).toBeVisible();
}

/** Selects the option whose text contains the given words. */
export async function selectContaining(select: Locator, text: string): Promise<void> {
  const option = select.locator('option', { hasText: text }).first();
  await expect(option).toBeAttached();
  await select.selectOption({ value: (await option.getAttribute('value')) ?? '' });
}

/** Picks the campaign and its first planned line on an inspection screen. */
export async function pickCampaign(page: Page, planNo: string): Promise<void> {
  await selectContaining(page.getByLabel('Campaign / rolling plan'), planNo);
  await page.getByLabel('Planned section / grade').selectOption({ index: 1 });
}

/** Types readings into the measurement table inside `scope`, by characteristic name. */
export async function enterReadings(scope: Locator | Page, readings: Record<string, string>): Promise<void> {
  for (const [name, value] of Object.entries(readings)) {
    await scope.getByLabel(name, { exact: true }).fill(value);
  }
}

/** The result shown beside one characteristic ("Within limits", "Outside limits", ...). */
export function resultOf(scope: Locator | Page, name: string): Locator {
  // The inner locator of `has` is looked up inside each row, so it starts from the page.
  const page = 'goto' in scope ? scope : scope.page();
  return scope.locator('tr').filter({ has: page.getByLabel(name, { exact: true }) }).locator('td.result output');
}

/** The panel of one cut piece on the final inspection screen. */
export const piecePanel = (page: Page, n: number): Locator =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: `Cut piece ${n}`, exact: true }) });

/** The open dialog. */
export const dialog = (page: Page): Locator => page.getByRole('dialog');

export const toast = (page: Page, text: string | RegExp): Locator => page.locator('.toast').filter({ hasText: text });
