import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { open, signIn, signOut, toast } from './helpers';

/** Proposal 6.6 to 6.8: register and reports, traceability and the audit log. */
test('the Viewer filters the register, reads the statistics and downloads the CSV; the export is audited', async ({ page }) => {
  await signIn(page, 'viewer');
  await open(page, '/register', 'Inspection register & reports');

  // Detail view of one campaign.
  await page.getByLabel('Rolling campaign').selectOption('RP-2026-048');
  await expect(page.getByRole('heading', { name: 'Detail report' })).toBeVisible();
  const entries = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Entries', exact: true }) });
  await expect(entries.getByRole('row').filter({ hasText: 'RP-2026-048' }).first()).toBeVisible();
  await expect(entries.getByRole('row').filter({ hasText: 'RP-2026-050' })).toHaveCount(0);

  // Only the hot-saw entries, then only those with a profile issue.
  await page.getByLabel('Stage').selectOption({ label: 'Hot-saw profile' });
  await expect(entries.getByRole('row').filter({ hasText: /FI-\d+/ })).toHaveCount(0);
  await expect(entries.getByRole('row').filter({ hasText: /HS-\d+/ }).first()).toBeVisible();
  await page.getByLabel('Follow-up').selectOption({ label: 'Hot-saw entries with a profile issue' });
  await expect(entries.getByRole('row').filter({ hasText: /HS-\d+/ }).first()).toContainText(/Alert/);

  // CSV of what is shown.
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  await expect(toast(page, `${file.suggestedFilename()} downloaded.`)).toBeVisible();
  const csv = await readFile(await file.path(), 'utf8');
  const lines = csv.trim().split(/\r?\n/);
  expect(lines.length).toBeGreaterThan(1);
  expect(lines[0]).toContain('Heat');
  expect(csv).toContain('RP-2026-048');
  expect(csv).not.toContain('RP-2026-050');

  // Summary and statistics views.
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('View').selectOption('Summary');
  await expect(page.getByRole('heading', { name: 'Summary report' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Prime');
  await page.getByLabel('View').selectOption('Statistics');
  await expect(page.getByRole('heading', { name: 'Statistics report' })).toBeVisible();
  await expect(page.getByText('Measurement parameters')).toBeVisible();
  await expect(page.getByText('Statistics to show')).toBeVisible();
  await page.getByLabel('Section').selectOption('IPE 240');
  await expect(page.getByRole('main')).toContainText('Web thickness');
  await expect(page.getByRole('main')).toContainText(/Mean|Average/);

  // Traceability by heat number.
  await open(page, '/trace', 'Traceability');
  await page.getByLabel('Piece, bar, heat, bloom, bundle or plan number').fill('H24931');
  await page.getByRole('button', { name: 'Trace' }).click();
  await expect(page.getByRole('heading', { name: /match(es)? for “H24931”/ })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('RP-2026-050');
  await expect(page.getByRole('main')).toContainText('IPE 240');
  await page.getByLabel('Piece, bar, heat, bloom, bundle or plan number').fill('NO-SUCH-PIECE-000');
  await page.getByRole('button', { name: 'Trace' }).click();
  await expect(page.getByRole('main')).toContainText('Nothing found for “NO-SUCH-PIECE-000”');
  await signOut(page);

  // The export left its trace in the audit log.
  await signIn(page, 'admin');
  await open(page, '/audit', 'Audit log');
  await page.getByLabel('User').fill('viewer');
  await page.getByLabel('Action').selectOption({ label: 'Exported' });
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  const log = page.getByRole('table');
  await expect(log.getByRole('row').filter({ hasText: 'Exported' }).first()).toContainText('Fatma Al Zadjali');
});

test('the dashboard summarises the period and leads to the open alerts', async ({ page }) => {
  await signIn(page, 'qcmanager');
  await open(page, '/', 'Dashboard');
  const main = page.getByRole('main');
  await expect(main).toContainText('Prime');
  await expect(main).toContainText(/alert/i);
  await main.locator('button.alert-item').first().click();
  await expect(page.getByRole('dialog')).toContainText(/Hot-saw profile · HS-\d+/);
});
