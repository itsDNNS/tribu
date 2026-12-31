const { test, expect } = require('../helpers/fixtures');
const { navigateTo } = require('../helpers/navigation');

async function expectNoHorizontalOverflow(page) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 2);
}

test.describe('Phase 2 redesign system views', () => {
  test('activity, notifications, settings, and admin use the warm system shells', async ({ authedPage: page }) => {
    await navigateTo(page, 'Activity');
    await expect(page.locator('.activity-page')).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('heading', { name: 'Activity history', level: 1 })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await navigateTo(page, 'Notifications');
    await expect(page.locator('.notifications-page')).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('heading', { name: 'Notifications', level: 1 })).toBeAttached();
    await expectNoHorizontalOverflow(page);

    await navigateTo(page, 'Settings');
    await expect(page.locator('.settings-page')).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeAttached();
    await expect(page.locator('.ms-card')).toHaveCount(4);
    await expectNoHorizontalOverflow(page);

    await navigateTo(page, 'Admin');
    await expect(page.locator('.admin-page')).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('heading', { name: 'Manage your family', level: 1 })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
