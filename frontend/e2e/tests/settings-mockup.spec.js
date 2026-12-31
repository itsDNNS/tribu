const { test, expect } = require('@playwright/test');

test.use({ serviceWorkers: 'block' });

async function openSettings(page) {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    const responses = {
      '/auth/me': { id: 1, email: 'dennis@example.com', display_name: 'Dennis', has_completed_onboarding: true, must_change_password: false },
      '/families/me': [{ family_id: 7, family_name: 'Familie Braun', role: 'admin', is_adult: true }],
      '/families/7/members': [{ user_id: 1, display_name: 'Dennis', role: 'admin', is_adult: true, color: '#73518d' }],
      '/dashboard/summary': { next_events: [], upcoming_birthdays: [] },
      '/calendar/events': { items: [] }, '/tasks': { items: [] },
      '/contacts': [], '/birthdays': [], '/shopping/lists': [], '/notifications': [],
      '/notifications/unread-count': { count: 3 }, '/nav/order': { nav_order: ['dashboard', 'calendar', 'settings'] },
      '/admin/settings/time-format': { time_format: '24h' },
    };
    if (path === '/notifications/stream') return route.fulfill({ status:200, contentType:'text/event-stream',body:'' });
    return route.fulfill({ status:200,contentType:'application/json',body:JSON.stringify(responses[path] ?? {}) });
  });
  await page.goto('/#settings');
  await expect(page.getByRole('heading', { name:'Settings',exact:true })).toBeVisible();
}

for (const width of [320, 390, 1024, 1440]) {
  test(`settings controls and detail navigation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height:1000 });
    await openSettings(page);
    if (width === 320 || width === 1440) {
      await expect(page.locator('.app-header-badge')).toHaveText('3');
      await page.getByRole('switch', { name:'Unread notification count' }).click();
      await expect(page.locator('.app-header-badge')).toHaveCount(0);
      await page.getByRole('switch', { name:'Unread notification count' }).click();
      await expect(page.locator('.app-header-badge')).toHaveText('3');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name:'Profile & security',exact:true }).click();
    await expect(page.getByLabel('Date of birth')).toBeVisible();
    await expect(page.getByRole('combobox', {name:'Settings section'})).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', {name:'All settings'}).click();
    await expect(page.getByRole('heading', { name:'Settings',exact:true })).toBeFocused();
    await page.getByRole('combobox', {name:'Language',exact:true}).selectOption('de');
    await expect(page.getByRole('heading', {name:'Einstellungen',exact:true})).toBeAttached();
    await page.getByRole('combobox', {name:'Erscheinungsbild',exact:true}).selectOption('light');
    await expect(page.locator('html')).toHaveAttribute('data-theme','light');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('combobox', {name:'Erscheinungsbild',exact:true}).selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width <= 768) {
      // The avatar opens the account menu; Today is the first tab.
      await page.locator('.app-header').getByRole('button', { name: 'Konto und Einstellungen', exact: true }).click();
      const menu = page.getByRole('dialog');
      await expect(menu).toBeVisible();
      await menu.getByRole('button', { name: 'Schließen', exact: true }).click();
      await expect(menu).toBeHidden();
      await page.locator('.ui-bottom-nav').getByRole('button', { name: 'Heute', exact: true }).click();
      await expect(page.locator('.ui-bottom-nav').getByRole('button', { name: 'Heute', exact: true })).toHaveAttribute('aria-current', 'page');
    } else {
      await page.locator('.sidebar .nav-item').filter({hasText:'Heute'}).click();
    }
    await expect(page.getByRole('heading', {name:'Heute',level:1})).toBeVisible();
  });
}
