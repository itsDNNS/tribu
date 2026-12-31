const { test, expect } = require('../helpers/fixtures');
const { navigateTo } = require('../helpers/navigation');

async function expectNoHorizontalOverflow(page) {
  expect(await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth
  )).toBeLessThanOrEqual(2);
}

test('planning and family views fit the viewport', async ({ authedPage: page }) => {
  for (const view of ['Recipes', 'Templates', 'Contacts', 'School timetables', 'Meal plan']) {
    await test.step(view, async () => {
      await navigateTo(page, view);
      await expect(page.getByRole('heading', { name: view, level: 1 })).toBeVisible();
      if (view === 'Contacts') await expect(page.getByRole('group', { name: 'Contacts' })).toBeVisible();
      if (view === 'Meal plan') await expect(page.getByRole('button', { name: 'Next week' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });
  }
});

test('system views and admin sections fit the viewport', async ({ authedPage: page }) => {
  for (const [view, title] of [
    ['Activity', 'Activity history'], ['Notifications', 'Notifications'],
    ['Settings', 'Settings'], ['Admin', 'Manage your family'],
  ]) {
    await test.step(view, async () => {
      await navigateTo(page, view);
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });
  }
  await expect(page.getByRole('button', { name: 'Add member', exact: true })).toBeVisible();
  for (const [section, action] of [
    ['Invitations', 'Create invite link'], ['Displays', 'Add display'], ['Backups', 'Create backup'],
  ]) {
    await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: section, exact: true }).click();
    await expect(page.getByRole('button', { name: action, exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
});
