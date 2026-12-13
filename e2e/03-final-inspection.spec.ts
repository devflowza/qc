import { expect, test } from '@playwright/test';
import { dialog, enterReadings, open, pickCampaign, piecePanel, resultOf, signIn, signOut, toast, unique } from './helpers';

/**
 * Proposal 6.5 to 6.8: final product inspection piece by piece, cross-check of
 * the open hot-saw alerts of the campaign, QC Manager review, a corrected
 * decision with its reason, and the trail all of that leaves.
 */
test('final inspection of two cut pieces, QC Manager review and a corrected decision', async ({ page }) => {
  const bundle = unique('BDL');
  const first = unique('CP1');
  const second = unique('CP2');
  const bar = unique('BAR');

  // ---- QC Inspector records the bundle
  await signIn(page, 'inspector');
  await open(page, '/final', 'Final piece inspection');
  await pickCampaign(page, 'RP-2026-050');
  await expect(page.getByLabel('Heat number')).toHaveValue('H24931');

  // The campaign has an open hot-saw alert: it must be cross-checked before saving.
  await expect(page.getByRole('heading', { name: 'Profile alerts for final cross-check' })).toBeVisible();

  await page.getByLabel('Shift', { exact: true }).selectOption('A');
  await page.getByLabel('Bundle number(s), if applicable').fill(bundle);
  await page.getByLabel('Inspection basis').selectOption('Continuous check after issue');
  await page.getByLabel('Ordered cut length (mm)').fill('12000');
  await page.getByLabel('Length tolerance basis').selectOption('plus');
  await page.getByLabel('Instrument IDs').fill('MT-021, SQ-004');
  await expect(page.getByLabel('Verified limit set')).toHaveValue('en-default');

  await page.getByLabel('Total cut pieces').fill('2');
  await page.getByRole('button', { name: 'Set piece rows from total' }).click();
  await expect(piecePanel(page, 2)).toBeVisible();
  await expect(piecePanel(page, 3)).toHaveCount(0);

  const one = piecePanel(page, 1);
  await one.getByLabel('Cut piece ID').fill(first);
  await one.getByLabel('Parent rolled-bar ID').fill(bar);
  await enterReadings(one, {
    'Cut length': '12040',
    'Straightness qxx': '6',
    'Straightness qyy': '5',
    'Out of square': '1.0',
    'Web off-centre': '1.5',
  });
  await expect(resultOf(one, 'Cut length')).toContainText('Within limits');
  await one.getByLabel('Surface condition').selectOption('Acceptable');
  await one.getByLabel('Inspector decision').selectOption('Prime');

  const two = piecePanel(page, 2);
  await two.getByLabel('Cut piece ID').fill(second);
  await two.getByLabel('Parent rolled-bar ID').fill(bar);
  await enterReadings(two, {
    'Cut length': '12180',
    'Straightness qxx': '7',
    'Straightness qyy': '4',
    'Out of square': '1.2',
    'Web off-centre': '1.0',
  });
  // Ordered 12 000 mm with 0 / +100 mm: 12 180 mm is too long.
  await expect(resultOf(two, 'Cut length')).toContainText('Outside limits');
  await two.getByLabel('Surface condition').selectOption('Acceptable');
  await two.getByLabel('Inspector decision').selectOption('Refinish');
  await two.getByLabel('Reason', { exact: true }).selectOption('Re-cut to ordered length');

  // The cross-check of the open profile alert is compulsory.
  await page.getByRole('button', { name: 'Save inspection' }).click();
  await expect(page.getByText('Review the profile alerts and record your cross-check outcome before saving.')).toBeVisible();
  await page.getByLabel('Cross-check outcome / remarks').fill('Web thickness re-measured on both pieces: within limits.');

  // A Refinish piece needs its defect and the measured value.
  await page.getByRole('button', { name: 'Save inspection' }).click();
  await expect(page.getByText('Select a defect and enter its measured value for every Refinish entry.')).toBeVisible();
  await two.getByLabel('Defect', { exact: true }).selectOption({ label: 'Excess length' });
  await two.getByLabel(/^Defect value/).fill('80');

  await page.getByRole('button', { name: 'Save inspection' }).click();
  const saved = toast(page, /Inspection saved · FI-\d+/);
  await expect(saved).toBeVisible();
  const recordNo = /FI-\d+/.exec((await saved.textContent()) ?? '')?.[0] ?? '';
  expect(recordNo).not.toBe('');
  await signOut(page);

  // ---- QC Manager reviews the entry and corrects the second piece
  await signIn(page, 'qcmanager');
  await open(page, '/register', 'Inspection register & reports');
  await page.getByLabel('Traceability search').fill(second);
  const row = page.getByRole('row').filter({ hasText: recordNo });
  await expect(row).toContainText('IPE 240');
  await row.click();
  await expect(dialog(page)).toContainText(`Final piece inspection · ${recordNo}`);
  await expect(dialog(page)).toContainText(first);
  await expect(dialog(page)).toContainText('Web thickness re-measured on both pieces');

  await dialog(page).getByRole('button', { name: 'Mark reviewed' }).click();
  await dialog(page).getByLabel('Review note').fill('Checked against the cold-saw log.');
  await dialog(page).getByRole('button', { name: 'Mark reviewed' }).click();
  await expect(toast(page, 'Entry marked as reviewed.')).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'Mark reviewed' })).toHaveCount(0);

  await dialog(page).getByRole('button', { name: 'Correct decision' }).click();
  const piece = dialog(page).getByLabel('Piece', { exact: true });
  await piece.selectOption({ value: (await piece.locator('option', { hasText: second }).getAttribute('value')) ?? '' });
  await dialog(page).getByLabel('Corrected decision').selectOption('Non Prime');
  await dialog(page).getByLabel('Reason', { exact: true }).selectOption('Length outside limits');
  // A correction without its reason is refused.
  await dialog(page).getByRole('button', { name: 'Save correction' }).click();
  await expect(toast(page, 'Decision corrected and recorded in the audit log.')).toHaveCount(0);
  await dialog(page).getByLabel('Reason for the correction').fill('Customer accepts the over-length piece as non-prime (concession CC-118).');
  await dialog(page).getByRole('button', { name: 'Save correction' }).click();
  await expect(toast(page, 'Decision corrected and recorded in the audit log.')).toBeVisible();
  await expect(dialog(page).getByRole('heading', { name: 'Decision corrections' })).toBeVisible();
  await expect(dialog(page)).toContainText('concession CC-118');
  await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();

  // ---- Traceability: the piece leads back to the heat, the plan and the entry
  await open(page, '/trace', 'Traceability');
  await page.getByLabel('Piece, bar, heat, bloom, bundle or plan number').fill(second);
  await page.getByRole('button', { name: 'Trace' }).click();
  const main = page.getByRole('main');
  await expect(main).toContainText('RP-2026-050');
  await expect(main).toContainText('H24931');
  await expect(main).toContainText(recordNo);
  await expect(main).toContainText('Non Prime');

  // ---- Audit log: who did what
  await open(page, '/audit', 'Audit log');
  await page.getByLabel('Search').fill(recordNo);
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  const log = page.getByRole('table');
  await expect(log).toContainText('Decision corrected');
  await expect(log).toContainText('Reviewed');
  await expect(log).toContainText('Created');
  await expect(log).toContainText('Deepak Nair');
  await expect(log).toContainText('Salim Al Harthy');
});

/** Proposal 6.5: a bundle can also be entered as totals by decision. */
test('final inspection entered as bundle and piece totals by decision', async ({ page }) => {
  const bundle = unique('BT');
  await signIn(page, 'inspector');
  await open(page, '/final', 'Final piece inspection');
  await pickCampaign(page, 'RP-2026-049');
  await page.getByLabel('Shift', { exact: true }).selectOption('B');
  await page.getByLabel('Final inspection entry').selectOption({ label: 'Bundle and piece totals by decision' });
  await expect(page.getByRole('heading', { name: 'Totals by decision' })).toBeVisible();
  await page.getByLabel('Bundle number(s), if applicable').fill(bundle);
  await page.getByLabel('Inspection basis').selectOption('Random sampling');
  await page.getByLabel('Pieces physically inspected').fill('12');
  // This campaign has a hot-saw alert that Production has acknowledged but QC has not closed yet.
  await page.getByLabel('Cross-check outcome / remarks').fill('Flange width checked on the sampled pieces: within limits.');

  await page.getByLabel('Prime bundles', { exact: true }).fill('3');
  await page.getByLabel('Prime pieces', { exact: true }).fill('96');
  await page.getByLabel('Hold pieces', { exact: true }).fill('4');
  // Every disposition other than Prime needs its reason.
  await page.getByRole('button', { name: 'Save inspection' }).click();
  await expect(page.getByText('Enter a reason or remark for each non-Prime disposition.')).toBeVisible();
  await page.getByLabel('Hold reason or remarks', { exact: true }).fill('Awaiting mechanical test results.');
  await page.getByRole('button', { name: 'Save inspection' }).click();
  await expect(toast(page, /Inspection saved · FI-\d+/)).toBeVisible();

  await open(page, '/register', 'Inspection register & reports');
  await page.getByLabel('Traceability search').fill(bundle);
  const row = page.getByRole('row').filter({ hasText: bundle });
  await expect(row).toContainText('Prime');
  await expect(row).toContainText('Hold');
});
