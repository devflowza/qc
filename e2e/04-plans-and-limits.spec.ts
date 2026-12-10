import { expect, test, type Locator, type Page } from '@playwright/test';
import { dialog, open, selectContaining, signIn, signOut, toast, unique } from './helpers';

const planCard = (page: Page, planNo: string): Locator =>
  page.locator('section.panel').filter({ has: page.getByRole('heading', { name: new RegExp(`^${planNo} · `) }) });

/** Proposal 6.3: production planning by section and grade, and its link to the inspection screens. */
test('Production declares a rolling plan, starts it, and the campaign reaches the inspection screens', async ({ page }) => {
  const planNo = unique('RP-E2E');
  const heat = unique('H');

  await signIn(page, 'planner');
  await open(page, '/plans', 'Rolling plan');
  await page.getByLabel('Plan number').fill(planNo);
  await page.getByLabel('Shift', { exact: true }).selectOption('B');
  await page.getByLabel('Prepared by').fill('Rashid Al Amri');

  const lines = page.locator('form tbody tr');
  await lines.nth(0).getByLabel('Section').selectOption('IPE 200');
  await lines.nth(0).getByLabel('Grade').selectOption('S275JR');
  await lines.nth(0).getByLabel('Heat number').fill(heat);
  await lines.nth(0).getByLabel('Planned blooms').fill('40');
  await page.getByRole('button', { name: 'Add section / grade' }).click();
  await lines.nth(1).getByLabel('Section').selectOption('UPN 200');
  await lines.nth(1).getByLabel('Grade').selectOption('S355JR');
  await lines.nth(1).getByLabel('Planned blooms').fill('25');
  await expect(page.getByText('65 planned blooms')).toBeVisible();
  await page.getByLabel('Planning remarks').fill('Roll change after line 1.');
  await page.getByRole('button', { name: 'Save rolling plan' }).click();
  await expect(toast(page, 'Rolling plan saved.')).toBeVisible();

  await page.getByLabel('Find plan, section, grade or heat').fill(planNo);
  const card = planCard(page, planNo);
  await expect(card).toContainText('Planned');
  await expect(card).toContainText('65 planned blooms');
  await expect(card).toContainText(heat);

  // The same plan number cannot be used twice.
  await page.getByLabel('Plan number').fill(planNo);
  await page.getByLabel('Shift', { exact: true }).selectOption('B');
  await page.getByLabel('Prepared by').fill('Rashid Al Amri');
  await lines.nth(0).getByLabel('Section').selectOption('IPE 200');
  await lines.nth(0).getByLabel('Grade').selectOption('S275JR');
  await lines.nth(0).getByLabel('Planned blooms').fill('10');
  await page.getByRole('button', { name: 'Save rolling plan' }).click();
  await expect(page.locator('form .error, form [role="alert"]').first()).toContainText(/already/i);

  await card.getByRole('button', { name: 'Start rolling' }).click();
  await expect(toast(page, `Plan ${planNo}: Rolling.`)).toBeVisible();
  await expect(card).toContainText('Rolling');
  // Production can see the inspection screens but has no access to final inspection.
  await page.goto('/final');
  await expect(page.getByRole('heading', { name: 'Not available for your user level' })).toBeVisible();
  await signOut(page);

  // The inspector finds the campaign with its two lines, section and heat prefilled.
  await signIn(page, 'inspector');
  await open(page, '/hot', 'Hot-saw profile');
  await selectContaining(page.getByLabel('Campaign / rolling plan'), planNo);
  const line = page.getByLabel('Planned section / grade');
  await expect(line.locator('option')).toHaveCount(3);
  await selectContaining(line, 'IPE 200');
  await expect(page.getByLabel('Section designation')).toHaveValue('IPE 200');
  await expect(page.getByLabel('Heat number')).toHaveValue(heat);
  // Inspectors read the plan but cannot change it.
  await open(page, '/plans', 'Rolling plan');
  await page.getByLabel('Find plan, section, grade or heat').fill(planNo);
  await expect(planCard(page, planNo)).toBeVisible();
  await expect(planCard(page, planNo).getByRole('button', { name: 'Mark completed' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save rolling plan' })).toHaveCount(0);
  await signOut(page);

  await signIn(page, 'planner');
  await open(page, '/plans', 'Rolling plan');
  await page.getByLabel('Find plan, section, grade or heat').fill(planNo);
  await planCard(page, planNo).getByRole('button', { name: 'Mark completed' }).click();
  await expect(toast(page, `Plan ${planNo}: Completed.`)).toBeVisible();
});

/** Proposal 6.2: tolerance management with versions and QC Manager approval. */
test('a limit set is drafted, submitted, approved by the QC Manager and only then offered to inspectors', async ({ page }) => {
  const drawing = `Customer drawing ${unique('D')}`;

  // ---- The Administrator prepares the set but cannot approve it
  await signIn(page, 'admin');
  await open(page, '/limits', 'Inspection limits');
  const form = page.locator('form.panel').filter({ has: page.getByRole('heading', { name: 'New limit set' }) });
  await form.getByLabel('Stage').selectOption({ label: 'Hot-saw profile' });
  await form.getByLabel('Section designation').selectOption('IPE 300');
  await form.getByLabel('Standard / drawing').fill(drawing);
  await form.getByLabel('Edition / revision').fill('Rev. A');
  await form.getByLabel('Clause / table reference').fill('Sheet 2, table 1');
  await form.getByRole('button', { name: 'Start from the standard limits' }).click();

  // The table now holds what EN 10034 limits for IPE 300. Tighten the web thickness (nominal 7.1 mm).
  const names = await form.getByLabel('Characteristic').evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value));
  const web = names.indexOf('Web thickness');
  expect(web).toBeGreaterThanOrEqual(0);
  const row = form.locator('tbody tr').nth(web);
  await expect(row.getByLabel('Nominal')).toHaveValue('7.1');
  await row.getByLabel('Minimum').fill('6.8');
  await row.getByLabel('Maximum').fill('7.4');
  await form.getByLabel('Notes for the approver').fill('Tighter web thickness agreed with the customer.');
  await expect(form.getByRole('button', { name: 'Save verified set' })).toHaveCount(0);
  await form.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(toast(page, /submitted for QC Manager approval\./)).toBeVisible();

  await page.getByLabel('Find section, set or standard').fill(drawing);
  const item = page.locator('details').filter({ hasText: drawing });
  await expect(item).toContainText(/Awaiting approval|Pending/i);
  await item.locator('summary').click();
  await expect(item.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await signOut(page);

  // ---- Not offered to inspectors while it awaits approval
  await signIn(page, 'inspector');
  await open(page, '/hot', 'Hot-saw profile');
  await page.getByLabel('Section designation').selectOption('IPE 300');
  const limitSet = page.getByLabel('Verified limit set');
  await expect(limitSet).toHaveValue('en-default');
  await expect(limitSet.locator('option', { hasText: drawing })).toHaveCount(0);
  await signOut(page);

  // ---- The QC Manager approves it
  await signIn(page, 'qcmanager');
  await open(page, '/limits', 'Inspection limits');
  await page.getByLabel('Find section, set or standard').fill(drawing);
  await item.locator('summary').click();
  await item.getByRole('button', { name: 'Approve' }).click();
  await expect(dialog(page)).toContainText('Approve limits');
  await dialog(page).getByLabel('Approval note').fill('Checked against the customer drawing.');
  await dialog(page).getByRole('button', { name: 'Approve' }).click();
  await expect(toast(page, /approved and now offered on the inspection screens\./)).toBeVisible();
  await expect(item).toContainText('Verified by');
  await expect(item).toContainText('Salim Al Harthy');
  await signOut(page);

  // ---- Now the inspector judges IPE 300 against the approved set
  await signIn(page, 'inspector');
  await open(page, '/hot', 'Hot-saw profile');
  await page.getByLabel('Section designation').selectOption('IPE 300');
  await expect(limitSet.locator('option', { hasText: drawing })).toHaveCount(1);
  await selectContaining(limitSet, drawing);
  const webRow = page.locator('tr').filter({ has: page.getByLabel('Web thickness', { exact: true }) });
  await expect(webRow).toContainText('6.8');
  await expect(webRow).toContainText('7.4');
  await page.getByLabel('Web thickness', { exact: true }).fill('7.6');
  // 7.6 mm is inside EN 10034 but outside the customer's limits.
  await expect(webRow.locator('td.result output')).toContainText('Outside limits');
});
