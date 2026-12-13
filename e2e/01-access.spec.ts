import { expect, test } from '@playwright/test';
import { PASSWORD, open, signIn, signOut } from './helpers';

test.describe('sign-in and access by user level', () => {
  test('a visitor is sent to the sign-in page and returns to the page asked for', async ({ page }) => {
    await page.goto('/register');
    await expect(page).toHaveURL(/\/login\?next=%2Fregister/);
    await page.getByLabel('Username').fill('viewer');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Inspection register & reports' })).toBeVisible();
  });

  test('a wrong password is refused without saying which part was wrong', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Username').fill('inspector');
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Incorrect username or password.')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('the API refuses requests that do not come from the application or have no session', async ({ request }) => {
    const bare = await request.get('/api/auth/me');
    expect(bare.status()).toBe(403);
    const noSession = await request.get('/api/auth/me', { headers: { 'x-qc-request': '1' } });
    expect(noSession.status()).toBe(401);
    const forged = await request.post('/api/auth/login', {
      headers: { 'x-qc-request': '1', origin: 'https://attacker.example', 'content-type': 'application/json' },
      data: { username: 'admin', password: PASSWORD },
    });
    expect(forged.status()).toBe(403);
    const health = await request.get('/api/health');
    expect(health.status()).toBe(200);
  });

  test('the Viewer reads reports but cannot record, plan or administer', async ({ page }) => {
    await signIn(page, 'viewer');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Register & reports' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Traceability' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Section master' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: /Alerts & feedback/ })).toHaveCount(0);

    await open(page, '/hot', 'Hot-saw profile');
    await expect(page.getByText('Your user level can view hot-saw profile entries.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save inspection' })).toHaveCount(0);

    await open(page, '/plans', 'Rolling plan');
    await expect(page.getByRole('button', { name: 'Save rolling plan' })).toHaveCount(0);

    await page.goto('/users');
    await expect(page.getByRole('heading', { name: 'Not available for your user level' })).toBeVisible();
    await page.goto('/audit');
    await expect(page.getByRole('heading', { name: 'Not available for your user level' })).toBeVisible();

    // The server refuses as well, whatever the screen shows.
    const users = await page.request.get('/api/users', { headers: { 'x-qc-request': '1' } });
    expect(users.status()).toBe(403);
    const plan = await page.request.post('/api/plans', {
      headers: { 'x-qc-request': '1', 'content-type': 'application/json' },
      data: { planNo: 'RP-VIEWER', date: '2026-12-01', shift: 'A', preparedBy: 'x', lines: [] },
    });
    expect(plan.status()).toBe(403);
  });

  test('the access matrix shows the five user levels, and signing out ends the session', async ({ page }) => {
    await signIn(page, 'planner');
    await open(page, '/access', 'Access matrix');
    for (const level of ['Admin', 'QC Manager', 'Inspector', 'Production', 'Viewer']) {
      await expect(page.getByRole('columnheader', { name: level, exact: true })).toBeVisible();
    }
    for (const level of ['Administrator', 'QC Manager', 'QC Inspector', 'Production / Planner', 'Viewer (Management)']) {
      await expect(page.getByRole('cell', { name: level, exact: true })).toBeVisible();
    }
    await signOut(page);
    await page.goto('/plans');
    await expect(page).toHaveURL(/\/login/);
    const after = await page.request.get('/api/auth/me', { headers: { 'x-qc-request': '1' } });
    expect(after.status()).toBe(401);
  });
});
