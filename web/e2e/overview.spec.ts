import { expect, test } from '@playwright/test';

// Smoke test: the dashboard loads against a freshly deployed fund on a local chain and shows the
// figures the contracts start with. No wallet is connected, so every screen is read-only.

test('the overview shows a newly launched fund, read-only', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.goto('/');

  await expect(page.locator('.banner')).toHaveText('Testnet demo. Fictional fund. Not an offer of securities.');
  await expect(page.getByRole('heading', { level: 1, name: 'Fund overview' })).toBeVisible();
  await expect(page.locator('#chain-name')).toHaveText('Local Anvil chain');

  // The desk launches at a NAV of $1.00 with no shares, no cash and no investors.
  const metric = (label: string) => page.locator('.metric', { hasText: label }).locator('.metric-value');
  await expect(metric('Net asset value per share')).toHaveText('1.000000 tUSD');
  await expect(metric('Shares outstanding')).toHaveText('0.00');
  await expect(metric('Cash held by the desk')).toHaveText('0.00 tUSD');
  await expect(metric('Holders')).toHaveText('0 of 0 wallets');

  // All five contracts and all five roles are listed.
  const tables = page.locator('#view table');
  await expect(tables.nth(0).locator('tbody tr')).toHaveCount(5);
  await expect(tables.nth(1).locator('tbody tr')).toHaveCount(5);

  // With no wallet there is nothing to sign: the role screens show no forms.
  const tabs = page.getByRole('navigation', { name: 'Screens' });
  for (const [tab, heading] of [
    ['Investor registry', 'Investor registry'],
    ['Subscribe and redeem', 'Subscribe and redeem'],
    ['Fund operations', 'Fund operations'],
  ] as const) {
    await tabs.getByRole('link', { name: tab }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.locator('form.action button[type=submit]')).toHaveCount(0);
  }

  // The activity log shows the deployment: four administrator grants, the launch NAV and four role grants.
  await tabs.getByRole('link', { name: 'Activity log' }).click();
  await expect(page.locator('#view tbody tr')).toHaveCount(9);
  await expect(page.locator('#view tbody')).toContainText('Fund launched');

  expect(errors).toEqual([]);
});
