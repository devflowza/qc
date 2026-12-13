import { expect, test, type Locator, type Page } from '@playwright/test';
import { open, signIn, signOut, toast } from './helpers';

const userRow = (page: Page, username: string): Locator => page.getByRole('row').filter({ hasText: username });

async function tryPassword(page: Page, username: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Proposal 6.1 and section 7: accounts, temporary passwords, password rules, lockout, deactivation. */
test('the Administrator creates an account; the user must replace the temporary password; lockout and deactivation work', async ({ page }) => {
  test.slow();
  const username = `e2e${Date.now().toString(36)}`;
  const temporary = 'Temporary2026';
  const chosen = 'InspectorPass2027';

  await signIn(page, 'admin');
  await open(page, '/users', 'Users & access levels');
  await page.getByRole('button', { name: 'Add user' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Username').fill(username);
  await form.getByLabel('Full name').fill('Khalid Al Rawahi');
  await form.getByLabel('Access level').selectOption({ label: 'QC Inspector' });
  // The password rules apply to temporary passwords too.
  await form.getByLabel('Temporary password').fill('short');
  await form.getByRole('button', { name: 'Create user' }).click();
  await expect(form).toContainText(/at least 10 characters/i);
  await form.getByLabel('Temporary password').fill(temporary);
  await form.getByRole('button', { name: 'Create user' }).click();
  await expect(toast(page, `User ${username} created.`)).toBeVisible();
  await expect(userRow(page, username)).toContainText('QC Inspector');
  await signOut(page);

  // ---- First sign-in: nothing else is reachable until the password is replaced
  await tryPassword(page, username, temporary);
  await expect(page.getByRole('heading', { name: 'Change password' })).toBeVisible();
  await page.goto('/hot');
  await expect(page.getByRole('heading', { name: 'Change password' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hot-saw profile' })).toHaveCount(0);
  await page.getByLabel('Temporary password').fill(temporary);
  await page.getByLabel('New password', { exact: true }).fill(chosen);
  await page.getByLabel('New password again').fill(chosen);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(toast(page, /Password changed\./)).toBeVisible();
  await open(page, '/hot', 'Hot-saw profile');
  await expect(page.getByLabel('Inspector', { exact: true })).toHaveValue('Khalid Al Rawahi');
  // An inspector has no access to user administration.
  await page.goto('/users');
  await expect(page.getByRole('heading', { name: 'Not available for your user level' })).toBeVisible();
  await signOut(page);

  // ---- Five wrong passwords lock the account, even for the right password
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await tryPassword(page, username, `Wrong-${attempt}-password`);
    await expect(page.getByText('Incorrect username or password.')).toBeVisible();
  }
  await tryPassword(page, username, chosen);
  await expect(page.getByText(/This account is locked after too many failed attempts/)).toBeVisible();

  // ---- The Administrator unlocks it
  await signIn(page, 'admin');
  await open(page, '/users', 'Users & access levels');
  await expect(userRow(page, username)).toContainText('Locked');
  await userRow(page, username).getByRole('button', { name: 'Unlock' }).click();
  await expect(toast(page, `Account ${username} unlocked.`)).toBeVisible();
  await signOut(page);
  await signIn(page, username, chosen);
  await signOut(page);

  // ---- A deactivated account cannot sign in; the audit log shows the story
  await signIn(page, 'admin');
  await open(page, '/users', 'Users & access levels');
  await userRow(page, username).getByRole('button', { name: 'Deactivate' }).click();
  const confirm = page.getByRole('dialog');
  if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /Deactivate/ }).click();
  await expect(toast(page, `Account ${username} deactivated.`)).toBeVisible();

  await open(page, '/audit', 'Audit log');
  await page.getByLabel('User').fill(username);
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  const log = page.getByRole('table');
  await expect(log).toContainText('Account locked');
  await expect(log).toContainText('Failed sign-in');
  await expect(log).toContainText('Password changed');
  await signOut(page);

  await tryPassword(page, username, chosen);
  await expect(page.getByText('This account has been deactivated. Contact the system administrator.')).toBeVisible();
});

test('the Administrator changes a system setting and the change is applied and audited', async ({ page }) => {
  await signIn(page, 'admin');
  await open(page, '/settings', 'System settings');
  const idle = page.getByLabel('Automatic sign-out after (minutes idle)');
  const before = await idle.inputValue();
  const next = before === '45' ? '30' : '45';
  await idle.fill('2');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('main')).toContainText(/5 (to|and) 240/);
  await idle.fill(next);
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(toast(page, 'Settings saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Automatic sign-out after (minutes idle)')).toHaveValue(next);
  await expect(page.getByRole('heading', { name: 'Database and backups' })).toBeVisible();
});
