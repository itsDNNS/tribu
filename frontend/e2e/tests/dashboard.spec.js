const { test, expect } = require('../helpers/fixtures');
const { getFamilyId, seedCalendarEvent, seedTask, seedShoppingList, seedShoppingItem, seedMealPlan } = require('../helpers/api-setup');
const { navigateTo } = require('../helpers/navigation');
const { contrastRatio } = require('../helpers/contrast');

function parseRgb(value) {
  const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) throw new Error(`Unsupported color value: ${value}`);
  return match.slice(1, 4).map(Number);
}

function compositeRgb(foreground, background, opacity = 1) {
  const foregroundRgb = parseRgb(foreground);
  const backgroundRgb = Array.isArray(background) ? background : parseRgb(background);
  const alphaMatch = foreground.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)/);
  const alpha = (alphaMatch ? Number(alphaMatch[1]) : 1) * opacity;
  return foregroundRgb.map((channel, index) => (channel * alpha) + (backgroundRgb[index] * (1 - alpha)));
}

function localIsoDaysFromToday(daysFromToday, hour = 9, minute = 0) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  date.setHours(hour, minute, 0, 0);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(hour)}:${pad(minute)}:00`;
}

test.describe('Today', () => {
  test('resizes the agenda and keeps the selected person when the side panel reopens', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: /try demo/i }).first().click();
    const agenda = page.locator('.today-main');
    const panel = page.locator('#today-side');
    const toggle = page.locator('.today-panel-toggle');
    const person = page.locator('.today-bar').getByRole('button', { name: /Anna/ });
    await person.click();
    await expect(panel).toBeVisible();
    const narrow = await agenda.boundingBox();
    expect((await panel.boundingBox()).y).toBeCloseTo(narrow.y);
    await toggle.click();
    await expect(panel).toBeHidden();
    expect((await agenda.boundingBox()).width).toBeGreaterThan(narrow.width);
    await toggle.press('Enter');
    await expect(panel).toBeVisible();
    await expect(person).toHaveAttribute('aria-pressed', 'true');

    for (const width of [900, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.locator('.today-bar select')).toHaveValue('2');
      await expect.poll(async () => (await panel.boundingBox()).y).toBeGreaterThan((await agenda.boundingBox()).y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  });

  test('names Today, shows the date and keeps search in the header', async ({ authedPage: page }, testInfo) => {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Today', { timeout: 10000 });
    if (testInfo.project.name.includes('Mobile')) {
      await expect(page.locator('.app-header-title small')).toHaveText('Today');
      await expect(page.locator('.app-header-title strong')).toHaveText(/\d/);
    } else {
      await expect(page.locator('.today-head p')).toHaveText(/\d/);
    }
    await page.locator('.app-header').getByRole('button', { name: /Search/i }).click();
    await expect(page.locator('.search-panel')).toBeVisible();
    await expect(page.getByPlaceholder(/Search|suchen/i)).toBeFocused();
  });

  test('keeps global search reachable while long results arrive on a phone', async ({ authedPage: page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const title = 'FamilyAppointment'.repeat(8);
    await page.route('**/api/search?**', route => route.fulfill({ json: {
      calendar: [{ id: 1, title, starts_at: '2027-03-16T09:00:00' }],
    } }));
    await page.locator('.app-header-search').click();
    const input = page.locator('.search-input');
    const initialY = (await input.boundingBox()).y;
    await input.fill('Family');
    const row = page.locator('.search-result-item').filter({ hasText: title });
    await expect(row).toBeVisible();
    expect((await input.boundingBox()).y).toBeCloseTo(initialY);
    expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await input.press('ArrowDown');
    await expect(page.locator('.search-result-item').first()).toBeFocused();
  });

  test('shows overdue tasks first, then the day, tomorrow and the week ahead', async ({ authedPage: page, apiCtx }) => {
    const familyId = await getFamilyId(apiCtx);
    const today = localIsoDaysFromToday(0, 0, 0).slice(0, 10);
    await seedTask(apiCtx, familyId, { title: 'E2E today task', due_date: `${today}T00:00:00`, due_is_date: true });
    await seedTask(apiCtx, familyId, { title: 'E2E overdue task', due_date: localIsoDaysFromToday(-3, 0, 0), due_is_date: true });
    await seedCalendarEvent(apiCtx, familyId, {
      title: 'E2E all-day event', starts_at: `${today}T00:00:00`, ends_at: `${localIsoDaysFromToday(1, 0, 0)}`, all_day: true,
    });
    await seedCalendarEvent(apiCtx, familyId, { title: 'E2E tomorrow event', starts_at: localIsoDaysFromToday(1, 9, 0) });
    await seedCalendarEvent(apiCtx, familyId, { title: 'E2E later event', starts_at: localIsoDaysFromToday(3, 9, 0) });
    await seedMealPlan(apiCtx, familyId, { plan_date: today, meal_name: 'E2E pasta', slot: 'noon' });

    await page.reload();
    const day = page.locator('#main-content').getByRole('region', { name: 'Today' });
    await expect(day).toContainText('E2E today task', { timeout: 10000 });
    await expect(day).toContainText('E2E pasta');
    await expect(day.locator('.today-row-meal')).toContainText('Noon');
    const allDay = day.locator('.today-row', { hasText: 'E2E all-day event' });
    await expect(allDay.locator('.today-row-time')).toHaveText('');
    await expect(day).not.toContainText('E2E overdue task');
    await expect(day).not.toContainText('E2E tomorrow event');

    const tomorrow = page.getByRole('region', { name: /^Tomorrow, / });
    await expect(tomorrow.locator('.today-row', { hasText: 'E2E tomorrow event' })).toContainText(/0?9:00/);
    const week = page.getByRole('region', { name: 'Upcoming days' });
    await expect(week.locator('.today-week-item', { hasText: 'E2E later event' })).toContainText(/0?9:00/);
    await expect(week).not.toContainText('E2E tomorrow event');

    const overdue = page.getByRole('region', { name: 'Overdue' });
    await expect(overdue.getByText('E2E overdue task')).toBeVisible();
    await expect(overdue.locator('.task-row-due')).toContainText('Since');
    expect((await overdue.boundingBox()).y).toBeLessThan((await day.boundingBox()).y);

    await week.getByRole('button', { name: /E2E later event/ }).click();
    await expect(page.locator('.tc-calendar-grid, .ui-month-grid, .ui-day-strip').first()).toBeVisible({ timeout: 10000 });
  });

  test('an event opens its details over Today (K5)', async ({ authedPage: page, apiCtx }) => {
    const familyId = await getFamilyId(apiCtx);
    const today = localIsoDaysFromToday(0, 0, 0).slice(0, 10);
    await seedCalendarEvent(apiCtx, familyId, {
      title: 'E2E parents evening', starts_at: `${today}T23:00:00`, ends_at: `${today}T23:30:00`, location: 'School hall',
    });

    await page.reload();
    const day = page.locator('#main-content').getByRole('region', { name: 'Today' });
    await day.getByRole('button', { name: /E2E parents evening/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Event' });
    await expect(dialog).toContainText('E2E parents evening');
    await expect(dialog).toContainText('School hall');

    await dialog.getByRole('button', { name: 'Show in calendar' }).click();
    await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible({ timeout: 10000 });
  });

  test('completes a task from Today with undo', async ({ authedPage: page, apiCtx }) => {
    const familyId = await getFamilyId(apiCtx);
    const today = localIsoDaysFromToday(0, 0, 0).slice(0, 10);
    const task = await seedTask(apiCtx, familyId, { title: 'E2E tick me', due_date: `${today}T00:00:00`, due_is_date: true });
    const status = async () => {
      const res = await apiCtx.get(`/api/tasks?family_id=${familyId}`);
      return (await res.json()).items.find((item) => item.id === task.id)?.status;
    };

    await page.reload();
    const check = page.getByRole('checkbox', { name: 'Mark task: E2E tick me' });
    await check.click({ timeout: 10000 });
    await expect(check).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(check).toHaveAttribute('aria-checked', 'false');
    expect(await status()).toBe('open');

    await check.click();
    await expect.poll(status, { timeout: 15000 }).toBe('done');
  });

  test('shows and dismisses the first-week setup checklist', async ({ authedPage: page }) => {
    const hint = page.getByRole('region', { name: 'Set up Tribu' }).first();
    await expect(hint).toBeVisible({ timeout: 10000 });
    await hint.getByRole('button', { name: /Continue/ }).click();
    const checklist = page.locator('.setup-checklist-panel');
    await expect(checklist).toContainText('Invite your family');
    await expect(checklist).toContainText('Create a shared shopping list');
    await checklist.getByRole('button', { name: 'Hide for later' }).click();
    await expect(page.getByRole('region', { name: 'Set up Tribu' })).toHaveCount(0, { timeout: 10000 });
  });

  test('moves household activity to a dedicated history view', async ({ authedPage: page, apiCtx, testUser }) => {
    const familyId = await getFamilyId(apiCtx);
    await seedTask(apiCtx, familyId, {
      title: 'E2E Activity Task',
      description: 'private detail should stay out of the activity feed',
    });
    await seedCalendarEvent(apiCtx, familyId, {
      title: 'E2E Calendar Activity',
      description: 'calendar private detail should stay out',
      location: 'calendar private location should stay out',
    });

    await page.reload();
    await page.locator('#main-content').waitFor({ timeout: 15000 });

    await expect(page.getByRole('region', { name: 'Recent activity' })).toHaveCount(0);

    await navigateTo(page, 'Activity');
    await expect(page.getByRole('heading', { name: 'Activity history' })).toBeVisible({ timeout: 10000 });
    const activityFeed = page.getByRole('region', { name: 'Recent activity' });
    // Phrased by the client from the entry's action and object name.
    await expect(activityFeed).toContainText(`${testUser.displayName} created “E2E Activity Task”`, { timeout: 10000 });
    await expect(activityFeed).toContainText(`${testUser.displayName} added the event “E2E Calendar Activity”`, { timeout: 10000 });
    await expect(activityFeed).not.toContainText('private detail');
    await expect(activityFeed).not.toContainText('calendar private location');
  });

  test('triages a quick note from Today', async ({ authedPage: page, apiCtx }) => {
    const familyId = await getFamilyId(apiCtx);
    const res = await apiCtx.post('/api/quick-capture', { data: { family_id: familyId, text: 'Buy apples from market', destination: 'inbox' } });
    expect(res.ok()).toBeTruthy();
    await page.reload();

    const notes = page.getByRole('button', { name: /^Notes/ });
    await expect(notes).toHaveText('Notes 1', { timeout: 10000 });
    await notes.click();
    const list = page.getByRole('region', { name: 'Notes' });
    await expect(list).toContainText('Buy apples from market');
    await list.getByRole('button', { name: 'Shopping', exact: true }).click();
    await expect(list).toHaveCount(0, { timeout: 10000 });
    await expect(notes).toBeDisabled();
  });

  test('keeps the timeline readable in all themes', async ({ authedPage: page, apiCtx }) => {
    const familyId = await getFamilyId(apiCtx);
    const today = localIsoDaysFromToday(0, 0, 0).slice(0, 10);
    await seedTask(apiCtx, familyId, { title: 'E2E contrast task', due_date: `${today}T00:00:00`, due_is_date: true });
    for (const theme of ['light', 'dark', 'midnight-glass']) {
      await page.evaluate((themeKey) => window.localStorage.setItem('tribu_theme', themeKey), theme);
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme, { timeout: 10000 });
      const row = page.locator('.today-row', { hasText: 'E2E contrast task' });
      await expect(row).toBeVisible({ timeout: 10000 });
      const colors = await row.evaluate((element) => ({
        title: getComputedStyle(element.querySelector('.today-row-title')).color,
        surface: getComputedStyle(element.closest('.today-list')).backgroundColor,
        page: getComputedStyle(document.body).backgroundColor,
      }));
      const surface = compositeRgb(colors.surface, parseRgb(colors.page));
      expect(contrastRatio(parseRgb(colors.title), surface), `${theme} timeline text contrast`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('keeps weekly plan cards and filters readable in all themes', async ({ authedPage: page, apiCtx }) => {
    const familyId = await getFamilyId(apiCtx);
    const today = localIsoDaysFromToday(0, 10).slice(0, 10);
    await seedCalendarEvent(apiCtx, familyId, { title: 'Weekly contrast event', starts_at: `${today}T10:00:00` });
    await seedTask(apiCtx, familyId, { title: 'Weekly contrast task', due_date: today });

    for (const theme of ['light', 'dark', 'midnight-glass']) {
      await page.evaluate((themeKey) => {
        window.localStorage.setItem('tribu_theme', themeKey);
      }, theme);
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme, { timeout: 10000 });
      await page.locator('#main-content').waitFor({ timeout: 15000 });
      await navigateTo(page, 'Week at a glance');
      await expect(page.getByRole('heading', { name: 'Week at a glance' })).toBeVisible({ timeout: 10000 });
      await expect(page.locator('.week-entry-title', { hasText: 'Weekly contrast event' })).toBeVisible();
      await expect(page.locator('.week-entry-title', { hasText: 'Weekly contrast task' })).toBeVisible();
      const filters = page.getByRole('button', { name: 'Filters', exact: true });
      if (await filters.isVisible() && await filters.getAttribute('aria-expanded') === 'false') {
        await filters.click();
      }
      await expect(page.locator('.week-kind-chip').first()).toBeVisible();

      const checks = await page.evaluate(() => {
        const selectors = [
          '.weekly-plan-header h1',
          '.weekly-plan-week-pill',
          '.week-day-name',
          '.week-day-date',
          '.week-entry-title',
          '.week-entry-meta',
          '.week-day-free',
          '.week-list-chip',
          '.week-kind-chip',
        ];
        return selectors.flatMap((selector) => [...document.querySelectorAll(selector)].filter(element => element.checkVisibility({ visibilityProperty: true })).map((element) => {
          // Transparent surfaces inherit the color painted by their ancestors.
          const ctx = document.createElement('canvas').getContext('2d');
          const backgrounds = [];
          for (let current = element; current; current = current.parentElement) {
            backgrounds.unshift(getComputedStyle(current).backgroundColor);
          }
          for (const color of ['#fff', ...backgrounds]) {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
          }
          const background = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
          ctx.fillStyle = getComputedStyle(element).color;
          ctx.fillRect(0, 0, 1, 1);
          return { selector, background, color: [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) };
        }));
      });

      for (const check of checks) {
        const ratio = contrastRatio(check.color, check.background);
        expect(ratio, `${theme} ${check.selector} contrast`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test('keeps weekly plan print output light, readable, and free of app chrome', async ({ authedPage: page, apiCtx }) => {
    const familyId = await getFamilyId(apiCtx);
    const today = await page.evaluate(() => {
      const date = new Date();
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    });
    await seedCalendarEvent(apiCtx, familyId, { title: 'Weekly print event', starts_at: `${today}T10:00:00` });
    await seedTask(apiCtx, familyId, { title: 'Weekly print task', due_date: today });
    const shoppingList = await seedShoppingList(apiCtx, familyId, 'Weekly print groceries');
    await seedShoppingItem(apiCtx, shoppingList.id, 'Weekly print apples');

    await page.evaluate(() => {
      window.localStorage.setItem('tribu_theme', 'midnight-glass');
    });
    await page.reload();
    await page.locator('#main-content').waitFor({ timeout: 15000 });
    await navigateTo(page, 'Week at a glance');
    await expect(page.getByRole('heading', { name: 'Week at a glance' })).toBeVisible({ timeout: 10000 });

    await page.emulateMedia({ media: 'print' });
    const shopping = page.getByRole('region', { name: 'Shopping reminders', exact: true });
    await expect(shopping).toHaveCount(1);
    await expect(shopping).toContainText('Weekly print groceries');
    await expect(page.getByRole('region', { name: 'Events', exact: true })).toContainText('Weekly print event');
    await expect(page.getByRole('region', { name: 'Tasks and routines', exact: true })).toContainText('Weekly print task');
    const printState = await page.evaluate(() => {
      const styleOf = (selector) => {
        const element = document.querySelector(selector);
        return element ? window.getComputedStyle(element) : null;
      };
      const pageStyle = styleOf('.weekly-plan-page');
      const sectionStyle = styleOf('.weekly-plan-section');
      const toolbarStyle = styleOf('.week-glance-nav .weekly-plan-nav');
      const boardStyle = styleOf('.week-board') || styleOf('.ui-weekly-compact');
      const navStyle = styleOf('.bottom-nav');
      return {
        pageBackground: pageStyle?.backgroundColor,
        sectionBackground: sectionStyle?.backgroundColor,
        headerColor: styleOf('.weekly-plan-header h1')?.color,
        toolbarDisplay: toolbarStyle?.display,
        boardDisplay: boardStyle?.display,
        bottomNavDisplay: navStyle?.display || 'none',
      };
    });

    expect(printState.pageBackground).toBe('rgb(255, 255, 255)');
    expect(printState.sectionBackground).toBe('rgb(255, 255, 255)');
    expect(printState.headerColor).toBe('rgb(26, 21, 32)');
    expect(printState.toolbarDisplay).toBe('none');
    // The day board is for the screen; printing keeps the sections.
    expect(printState.boardDisplay).toBe('none');
    expect(printState.bottomNavDisplay).toBe('none');
    await page.emulateMedia({ media: 'screen' });
  });
});
