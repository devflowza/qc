import { expect, test } from '@playwright/test';
import { open, pickCampaign, signIn } from './helpers';

const SCREENS: Array<[string, string]> = [
  ['/', 'Dashboard'],
  ['/hot', 'Hot-saw profile'],
  ['/final', 'Final piece inspection'],
  ['/feedback', 'Alerts & feedback'],
  ['/plans', 'Rolling plan'],
  ['/register', 'Inspection register & reports'],
  ['/trace', 'Traceability'],
];

/** Proposal section 8: tablet-friendly screens for use at the hot saw and the inspection bed. */
test('the screens fit a 1024 px tablet without sideways scrolling', async ({ page }) => {
  await signIn(page, 'inspector');
  for (const [path, title] of SCREENS) {
    await open(page, path, title);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${title} is wider than the screen`).toBeLessThanOrEqual(1);
  }
});

test('readings can be entered with the on-screen number keypad', async ({ page }) => {
  await signIn(page, 'inspector');
  await open(page, '/hot', 'Hot-saw profile');
  await pickCampaign(page, 'RP-2026-050');
  await page.getByLabel('On-screen number keypad').check();

  const depth = page.getByLabel('Section depth', { exact: true });
  await depth.tap();
  const keypad = page.getByRole('group', { name: 'Number keypad' });
  await expect(keypad).toContainText('Section depth');
  for (const key of ['2', '4', '0', '.', '6']) await keypad.getByRole('button', { name: key, exact: true }).tap();
  await expect(depth).toHaveValue('240.6');
  await keypad.getByRole('button', { name: 'Delete last digit' }).tap();
  await expect(depth).toHaveValue('240.');
  await keypad.getByRole('button', { name: '4', exact: true }).tap();
  await expect(depth).toHaveValue('240.4');

  // "Next reading" moves to the next characteristic of the sample.
  await keypad.getByRole('button', { name: 'Next reading' }).tap();
  await expect(keypad).toContainText('Flange width');
  for (const key of ['1', '2', '0']) await keypad.getByRole('button', { name: key, exact: true }).tap();
  await expect(page.getByLabel('Flange width — DS', { exact: true })).toHaveValue('120');

  // Touch targets are at least 44 px high.
  const box = await keypad.getByRole('button', { name: '5', exact: true }).boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await keypad.getByRole('button', { name: 'Hide keypad' }).tap();
  await expect(keypad).toHaveCount(0);
});
