const { test, expect } = require('../helpers/fixtures');
const { navigateTo } = require('../helpers/navigation');

test('settings preferences persist for a real account and all eleven sections open', async ({ authedPage: page }) => {
  await navigateTo(page, 'Settings');
  await page.getByRole('switch', { name: 'Compact Today view', exact: true }).click();
  await page.getByRole('switch', { name: 'Unread notification count', exact: true }).click();
  await page.getByRole('combobox', { name: 'Week starts on' }).selectOption('sunday');
  await page.getByRole('combobox', { name: 'Appearance' }).selectOption('dark');
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('fr');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-dashboard-density', 'compact');
  // The overview speaks French now (#550).
  await expect(page.getByRole('switch', { name: 'Vue Aujourd’hui compacte', exact: true })).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Nombre de notifications non lues', exact: true })).not.toBeChecked();
  await expect(page.getByRole('combobox', { name: 'La semaine commence le', exact: true })).toHaveValue('sunday');
  await page.getByRole('combobox', { name: 'Langue', exact: true }).selectOption('en');

  await navigateTo(page, 'Dashboard');
  const gap = () => page.locator('.today-main').evaluate(el => parseFloat(getComputedStyle(el).rowGap));
  await expect.poll(gap).toBeGreaterThan(0);
  const compactGap = await gap();
  await navigateTo(page, 'Calendar');
  await expect(page.locator('.tc-calendar-grid, .ui-day-strip').first()).toBeVisible();
  const compact = await page.locator('.calendar-page').getAttribute('data-density') === 'compact';
  if (compact) {
    // Phones open on the week strip; the month opens from its name.
    await expect(page.locator('.ui-day-strip button').first()).toHaveAttribute('aria-label', /^Sunday,/);
    await page.getByRole('button', { name: /^Month, / }).click();
    await expect(page.locator('.ui-weekday').first()).toHaveText('Sun');
    await expect(page.locator('[data-date]').first()).toHaveAttribute('aria-label', /^Sunday,/);
  } else {
    await expect(page.locator('.tc-weekday').first()).toHaveText('Sunday');
    await expect(page.locator('[data-date]').first()).toHaveAttribute('aria-label', /^Sunday,/);
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await expect(page.locator('.tc-week-heading').first()).toContainText(/^Sunday/);
  }
  await navigateTo(page, 'Settings');
  await page.getByRole('button', { name: 'Profile & security', exact: true }).click();
  const sections = page.getByRole('combobox', { name: 'Settings section' });
  for (const key of ['account', 'navigation', 'notifications', 'phone_sync', 'tokens',
    'areas', 'data', 'webhooks', 'notification_destinations', 'store_links', 'about']) {
    const label = await sections.locator(`option[value="${key}"]`).textContent();
    await sections.selectOption(key);
    await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible();
    await expect(page.locator('.ms-detail > .settings-grid')).toBeVisible();
  }
  await page.getByRole('button', { name: 'All settings', exact: true }).click();
  await page.getByRole('switch', { name: 'Compact Today view', exact: true }).click();
  await page.getByRole('switch', { name: 'Unread notification count', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('switch', { name: 'Compact Today view', exact: true })).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'Unread notification count', exact: true })).toBeChecked();
  await navigateTo(page, 'Dashboard');
  await expect.poll(gap).toBeGreaterThan(compactGap);
});
