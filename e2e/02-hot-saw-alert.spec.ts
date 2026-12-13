import { expect, test } from '@playwright/test';
import { dialog, enterReadings, open, pickCampaign, resultOf, signIn, toast, unique } from './helpers';

/**
 * Proposal 6.4: in-process profile inspection with feedback to Production.
 * A reading outside the limits raises an alert; Production acknowledges it
 * with the action taken; QC closes it when the next sample is good.
 */
test('a hot-saw reading outside limits raises an alert that Production acknowledges and QC closes', async ({ page }) => {
  const sample = unique('HS');
  const bloom = unique('BL');

  // ---- QC Inspector records the sample
  await signIn(page, 'inspector');
  await open(page, '/hot', 'Hot-saw profile');
  await pickCampaign(page, 'RP-2026-050');
  await expect(page.getByLabel('Heat number')).toHaveValue('H24931');
  await expect(page.getByLabel('Section designation')).toHaveValue('IPE 240');
  await expect(page.getByLabel('Verified limit set')).toHaveValue('en-default');

  await page.getByLabel('Shift', { exact: true }).selectOption('A');
  await page.getByLabel('Profile report no.').fill('PR-0615');
  await page.getByLabel('Bloom ID').fill(bloom);
  await page.getByLabel('Hot-saw sample ID').fill(sample);
  await page.getByLabel('Measurement basis').selectOption('Cooled sample');
  await page.getByLabel('Instrument IDs').fill('VC-014');

  await enterReadings(page, {
    'Section depth': '240.6',
    'Flange width — DS': '120.3',
    'Flange width — OS': '119.8',
    'Web thickness': '7.4',
    'Flange thickness — DS top': '9.9',
    'Flange thickness — DS bottom': '9.8',
    'Flange thickness — OS top': '9.7',
    'Flange thickness — OS bottom': '9.9',
    'Out of square': '0.8',
    'Web off-centre': '1.2',
  });
  // The limits come from EN 10034 for IPE 240: web thickness 6.2 mm, 5.5 to 6.9.
  await expect(resultOf(page, 'Section depth')).toContainText('Within limits');
  await expect(resultOf(page, 'Web thickness')).toContainText('Outside limits');
  await expect(page.getByText('1 reading(s) outside limits')).toBeVisible();

  await page.getByLabel('Surface condition').selectOption('Acceptable');
  await page.getByLabel('Inspector decision').selectOption('Hold');
  await page.getByLabel('Reason', { exact: true }).selectOption('Suspected dimensional deviation');

  // Feedback to Production is compulsory when a reading is outside limits.
  await page.getByRole('button', { name: 'Save inspection' }).click();
  await expect(page.getByText('Enter the finding or adjustment requested from Production.')).toBeVisible();

  await page.getByLabel('Communicated to').fill('Mill shift foreman');
  await page.getByLabel('Time communicated').fill('10:42');
  await page.getByLabel('Finding or adjustment requested').fill('Web thickness above the upper limit. Requested a web roll gap check.');
  await page.getByRole('button', { name: 'Save inspection' }).click();
  await expect(toast(page, /Inspection saved · HS-\d+/)).toBeVisible();
  await expect(page.getByText(/profile alert raised for final cross-check and sent to Production/)).toBeVisible();

  // The form keeps the campaign for the next sample and clears this sample's readings.
  await expect(page.getByLabel('Campaign / rolling plan')).not.toHaveValue('');
  await expect(page.getByLabel('Hot-saw sample ID')).toHaveValue('');
  await expect(page.getByLabel('Web thickness', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Sign out' }).click();

  // ---- Production sees the alert and answers it
  await signIn(page, 'planner');
  await open(page, '/feedback', 'Alerts & feedback');
  const row = page.getByRole('row').filter({ hasText: bloom });
  await expect(row).toContainText('Alert open');
  await expect(row).toContainText('Web thickness 7.4 mm');
  await row.click();
  await expect(dialog(page)).toContainText(sample);
  await dialog(page).getByRole('button', { name: 'Acknowledge alert' }).click();
  await dialog(page).getByLabel('Action taken or planned').fill('Web roll gap reduced by 0.4 mm at 10:55.');
  await dialog(page).getByRole('button', { name: 'Acknowledge alert' }).click();
  await expect(toast(page, 'Alert acknowledged.')).toBeVisible();
  // Production cannot close an alert or change the entry.
  await expect(dialog(page).getByRole('button', { name: 'Close alert' })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: 'Correct decision' })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByLabel('Show').selectOption({ label: 'Acknowledged by Production' });
  await expect(page.getByRole('row').filter({ hasText: bloom })).toContainText('Web roll gap reduced by 0.4 mm');
  await page.getByRole('button', { name: 'Sign out' }).click();

  // ---- QC closes the alert
  await signIn(page, 'inspector');
  await open(page, '/feedback', 'Alerts & feedback');
  await page.getByRole('row').filter({ hasText: bloom }).click();
  await dialog(page).getByRole('button', { name: 'Close alert' }).click();
  await dialog(page).getByLabel('How the issue was resolved').fill('Next sample within limits on web thickness.');
  await dialog(page).getByRole('button', { name: 'Close alert' }).click();
  await expect(toast(page, 'Alert closed.')).toBeVisible();
  await expect(dialog(page)).toContainText('Alert closed');
});
