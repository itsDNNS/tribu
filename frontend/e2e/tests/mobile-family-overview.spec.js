const { test, expect } = require('@playwright/test');
const { mockResponsivePlanner } = require('../helpers/responsive-planner');

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  locale: 'de-DE',
  timezoneId: 'Europe/Berlin',
  serviceWorkers: 'block',
});

// How much of the family's day fits on a phone, in the German demo.
const VIEWS = {
  dashboard: { rows: '.today-page :is(.task-row, .today-row)', whole: 8, start: 170 },
  calendar: { rows: '.ui-event-card', whole: 4, start: 330 },
  shopping: { rows: '.shop-sections .shop-tile', whole: 6, start: 250 },
  tasks: { rows: '.task-row', whole: 6, start: 220 },
};

async function openDemo(page) {
  await page.clock.setFixedTime(new Date('2026-12-24T18:36:00+01:00'));
  await page.goto('/');
  await page.locator('.btn-demo, .welcome-demo').first().click();
  await expect(page.locator('.app-header-demo')).toBeVisible();
  await show(page, 'dashboard');
}

async function show(page, view) {
  await page.evaluate((hash) => { window.location.hash = hash; }, view);
  await expect(page.locator(VIEWS[view].rows).first()).toBeVisible();
}

const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

// What a finger hits at a point of a row, given as shares of its size.
const hit = (row, x, y = 0.5) => row.evaluate((element, [left, top]) => {
  const box = element.getBoundingClientRect();
  return document.elementFromPoint(box.left + box.width * left, box.top + box.height * top)
    ?.closest('button, summary, [role=checkbox]')?.className || null;
}, [x, y]);

test('the reference day shows whole rows above the tab bar in every view', async ({ page }) => {
  await openDemo(page);
  for (const [view, { rows, whole, start }] of Object.entries(VIEWS)) {
    await show(page, view);
    const hint = page.locator('.once-hint button');
    if (await hint.count()) await hint.tap();
    await page.evaluate(() => window.scrollTo(0, 0));
    const seen = await page.evaluate((selector) => {
      const floor = (document.querySelector('.shop-mobile-dock') || document.querySelector('.ui-bottom-nav')).getBoundingClientRect().top;
      const boxes = [...document.querySelectorAll(selector)].map((row) => row.getBoundingClientRect());
      return { start: boxes[0].top, whole: boxes.filter((box) => box.top >= 0 && box.bottom <= floor).length };
    }, rows);
    expect(seen.whole, view).toBeGreaterThanOrEqual(whole);
    expect(seen.start, view).toBeLessThanOrEqual(start);
    expect(await noOverflow(page), view).toBe(true);
  }
});

test('a row opens wherever it is touched and its other actions stay apart', async ({ page }) => {
  await openDemo(page);
  const today = page.locator('.today-row', { hasText: 'Einkaufen' });
  for (const x of [0.05, 0.6, 0.97]) expect(await hit(today, x)).toContain('today-row-main');
  for (const x of [0.1, 0.5, 0.9]) expect(await hit(today.locator('.task-row-check'), x)).toContain('task-row-check');

  await show(page, 'calendar');
  const event = page.locator('.ui-event-card').first();
  for (const x of [0.02, 0.1, 0.5, 0.85]) expect(await hit(event, x)).toContain('ui-event-content');
  expect(await hit(event, 0.94)).toContain('ui-event-more');
  const time = await event.locator('time').boundingBox();
  await page.touchscreen.tap(time.x + 5, time.y + 5);
  await expect(page.getByRole('dialog')).toContainText('Arzttermin Leon');
  await page.keyboard.press('Escape');
  await expect(event.locator('.ui-event-content')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(event.locator('.ui-event-more')).toBeFocused();
  await page.keyboard.press('Enter');
  const options = page.getByRole('dialog', { name: 'Arzttermin Leon' });
  await expect(options.getByRole('button', { name: 'Duplizieren' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(event.locator('.ui-event-more')).toBeFocused();

  await show(page, 'tasks');
  const task = page.locator('.task-row').first();
  expect(await hit(task, 0.08)).toContain('task-row-check');
  for (const x of [0.3, 0.78]) expect(await hit(task, x)).toContain('task-row-main');
  expect(await hit(task, 0.93)).toContain('task-row-more');
});

test('overlapping events say so between their rows', async ({ page }) => {
  await openDemo(page);
  await show(page, 'calendar');
  const friday = page.locator('[data-agenda-date="2026-12-25"]');
  await expect(friday.locator('.ui-event-overlap')).toHaveText('Überschneidung 19:30 bis 20:30');
  const [before, note, after] = await Promise.all([
    friday.locator('.ui-event-card', { hasText: 'Elternabend' }),
    friday.locator('.ui-event-overlap'),
    friday.locator('.ui-event-card', { hasText: 'Spieleabend' }),
  ].map((locator) => locator.boundingBox()));
  expect(before.y).toBeLessThan(note.y);
  expect(note.y).toBeLessThan(after.y);
});

test('the person picker and the month keep every choice on one line', async ({ page }) => {
  await openDemo(page);
  await show(page, 'calendar');
  const people = page.getByRole('combobox', { name: 'Familienfilter' });
  await expect(people.locator('option')).toHaveText(['Alle', 'Dennis', 'Anna', 'Max', 'Lena']);
  const bar = page.locator('.tc-date-nav');
  const height = (await bar.boundingBox()).height;
  await people.selectOption({ label: 'Dennis' });
  const name = page.locator('.person-filter-picker > span[aria-hidden]').filter({ hasText: 'Dennis' });
  expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect((await bar.boundingBox()).height).toBe(height);
  await expect(page.getByRole('button', { name: 'Monat, Dez. 2026' })).not.toHaveAttribute('aria-expanded');
  await page.getByRole('button', { name: 'Monat, Dez. 2026' }).tap();
  await expect(page.locator('.ui-month-grid')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Datum auswählen' })).toBeVisible();
  await page.getByRole('button', { name: 'Woche, Dez. 2026' }).tap();
  await expect(page.locator('.ui-day-strip')).toBeVisible();
});

test('the notes and the shopping list open from Today without saving a demo', async ({ page }) => {
  await openDemo(page);
  const writes = [];
  page.on('request', (request) => { if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(request.url()); });
  const notes = page.getByRole('button', { name: 'Notizen 2' });
  await notes.tap();
  const list = page.getByRole('region', { name: 'Notizen' });
  await list.getByRole('button', { name: 'Aufgabe' }).first().tap();
  await expect(page.getByRole('button', { name: 'Notizen 1' })).toHaveAttribute('aria-expanded', 'true');
  await list.getByRole('button', { name: 'Einkauf' }).tap();
  await expect(list).toHaveCount(0);
  await expect(page.locator('.app-header')).toBeInViewport();
  await page.locator('.today-bar').getByRole('button', { name: 'Einkauf 10' }).tap();
  await expect(page.locator('.shop-mobile-dock').getByRole('button', { name: 'Einkaufen' })).toBeInViewport();
  expect(writes).toEqual([]);
});

test('a message about the shopping list leaves the bar below it free', async ({ page }) => {
  await openDemo(page);
  await show(page, 'shopping');
  await page.locator('.shop-tile-menu').first().tap();
  await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).tap();
  const message = page.locator('.toast', { hasText: 'Bananen entfernt' });
  await expect(message).toBeVisible();
  const dock = await page.locator('.shop-mobile-dock').boundingBox();
  await expect.poll(async () => { const box = await message.boundingBox(); return box.y + box.height; }).toBeLessThanOrEqual(dock.y);
});

test('first use: the swipe tip comes after the rows and covers nothing', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.use.isMobile, 'the tip is for touch devices');
  await openDemo(page);
  const tip = page.locator('.once-hint');
  for (const view of ['shopping', 'tasks']) {
    await show(page, view);
    await tip.scrollIntoViewIfNeeded();
    const button = tip.getByRole('button', { name: 'Verstanden' });
    expect(await button.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    })).toBe(true);
    const last = await page.locator(VIEWS[view].rows).last().boundingBox();
    expect((await tip.boundingBox()).y).toBeGreaterThanOrEqual(last.y + last.height);
    await button.tap();
    await expect(tip).toHaveCount(0);
  }
  await page.reload();
  await openDemo(page);
  await show(page, 'tasks');
  await expect(tip).toHaveCount(0);
});

test('the notes close while they load again and only open when asked', async ({ page }) => {
  await mockResponsivePlanner(page);
  const note = { id: 1, text: 'Klempner anrufen', status: 'open' };
  let notes = [note];
  let answer = (route) => route.abort();
  await page.route('**/api/quick-capture/inbox?*', (route) => answer(route));
  await page.route('**/api/quick-capture/inbox/1/dismiss', (route) => { notes = []; return route.fulfill({ json: {} }); });
  await page.goto('/#dashboard');
  const button = page.locator('.today-bar').getByRole('button', { name: /^Notizen/ });
  const panel = page.locator('#today-notes');
  await button.tap();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  answer = async (route) => { await held; await route.fulfill({ json: { items: notes, total: notes.length } }); };
  await panel.getByRole('alert').getByRole('button').tap();
  await expect(panel.getByRole('status')).toBeVisible();
  await button.tap();
  await expect(panel).toHaveCount(0);
  release();
  await expect(button).toHaveText('Notizen 1');
  await expect(button).toHaveAttribute('aria-expanded', 'false');

  await button.tap();
  await panel.getByRole('button', { name: 'Verwerfen' }).tap();
  await expect(button).toBeDisabled();
  // The dismissed note is still on the server while it can be undone.
  notes = [note, { ...note, id: 2 }];
  await page.locator('.ui-bottom-nav').getByRole('button', { name: 'Neu', exact: true }).tap();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('textbox').first().fill('Klempner anrufen');
  await sheet.getByRole('group', { name: 'Art von Klempner anrufen' }).getByRole('button').last().tap();
  await sheet.getByRole('button', { name: 'Anlegen' }).tap();
  await expect(button).toHaveText('Notizen 1');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toHaveCount(0);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`the start placeholder keeps the bar of Today in its place at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockResponsivePlanner(page);
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route('**/api/families/me*', async (route) => { await held; await route.fallback(); });
    await page.goto('/#dashboard');
    const before = await page.locator('.today-skeleton-bar').boundingBox();
    release();
    await expect(page.locator('.today-bar')).toBeVisible();
    expect(Math.abs((await page.locator('.today-bar').boundingBox()).y - before.y)).toBeLessThanOrEqual(1);
  });
}

// Each view with the request it cannot do without and the bar above its list.
const SOURCES = [
  ['dashboard', '**/api/tasks?*', '.today-bar', 'Für heute ist nichts geplant.', { items: [] }],
  ['calendar', '**/api/calendar/events?*', '.tc-date-nav', 'Ein Tag mit Platz für euch.', { items: [] }],
  ['shopping', '**/api/shopping/lists?*', '.shop-listbar', 'Platz für eure Einkaufslisten.', []],
  ['shopping', '**/api/shopping/lists/1/items*', '.shop-listbar', 'Platz für eure Lieblingsdinge.', []],
  ['tasks', '**/api/tasks?*', '.tasks-filters', 'Keine Aufgaben vorhanden', { items: [] }],
];

// A family without events or meals, so that an empty list is the whole answer.
async function openEmpty(page) {
  await mockResponsivePlanner(page);
  await page.route('**/api/calendar/events?*', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/meal-plans?*', (route) => route.fulfill({ json: [] }));
}

for (const [view, url, bar, empty, nothing] of SOURCES) {
  test(`${view} waits for ${url} without calling itself empty or moving its bar`, async ({ page }) => {
    await openEmpty(page);
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(url, async (route) => {
      await held;
      await route.fulfill({ json: nothing });
    });
    await page.goto(`/#${view}`);
    await expect(page.locator('#main-content [role=status][aria-busy]')).toBeVisible();
    await expect(page.locator('.app-header')).toBeVisible();
    await expect(page.getByText(empty)).toHaveCount(0);
    const before = await page.locator(bar).boundingBox();
    release();
    await expect(page.getByText(empty)).toBeVisible();
    await expect(page.locator('#main-content [role=status][aria-busy]')).toHaveCount(0);
    expect((await page.locator(bar).boundingBox()).y).toBe(before.y);
  });

  test(`${view} reports a failed ${url} and tries again`, async ({ page }) => {
    await openEmpty(page);
    let failing = true;
    await page.route(url, (route) => (failing ? route.abort() : route.fulfill({ json: nothing })));
    await page.goto(`/#${view}`);
    const alert = page.locator('#main-content').getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(page.getByText(empty)).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    failing = false;
    await alert.getByRole('button').tap();
    await expect(page.getByText(empty)).toBeVisible();
    await expect(alert).toHaveCount(0);
  });
}

for (const width of [320, 360]) {
  test(`every view fits ${width}px and keeps its controls in reach`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await openDemo(page);
    // The demo button sits below the fold of the sign-in page.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    for (const view of Object.keys(VIEWS)) {
      await show(page, view);
      expect(await noOverflow(page), view).toBe(true);
      const small = await page.evaluate(() => [...document.querySelectorAll('.app-header button, .today-bar :is(button, select), .tc-date-nav :is(button, select), .tasks-filters :is(button, select), .shop-listbar button, .shop-addbar button, .shop-mobile-dock button')]
        .filter((element) => { const box = element.getBoundingClientRect(); return box.width && Math.min(box.width, box.height) < 43.5; })
        .map((element) => element.getAttribute('aria-label') || element.textContent));
      expect(small, view).toEqual([]);
    }

    // Every spot of the picker opens it, and it names who is chosen.
    await show(page, 'calendar');
    const picker = page.locator('.tc-date-nav .person-filter-picker');
    await picker.locator('select').selectOption({ label: 'Dennis' });
    const name = picker.locator('span[aria-hidden]');
    await expect(name).toHaveText('Dennis');
    expect(await name.evaluate((element) => element.clientWidth > 0 && element.scrollWidth <= element.clientWidth)).toBe(true);
    for (const y of [0.05, 0.5, 0.95]) {
      expect(await picker.evaluate((element, share) => {
        const box = element.getBoundingClientRect();
        return document.elementFromPoint(box.left + box.width / 2, box.top + box.height * share)?.tagName;
      }, y)).toBe('SELECT');
    }
    await picker.locator('select').selectOption({ label: 'Alle' });
    const [time, title] = await page.locator('.ui-event-card', { hasText: 'Ganztägig' }).first().evaluate((card) => {
      const text = document.createRange();
      text.selectNodeContents(card.querySelector('time'));
      return [text.getBoundingClientRect().right, card.querySelector('.ui-event-copy').getBoundingClientRect().left];
    });
    expect(title - time).toBeGreaterThan(4);

    // A new list stays in reach however many lists there are.
    await show(page, 'shopping');
    await page.getByRole('button', { name: 'Neue Einkaufsliste' }).tap();
    await page.getByRole('dialog').getByRole('textbox').first().fill('Geschenke und Bastelbedarf');
    await page.keyboard.press('Enter');
    await expect(page.locator('.shop-list-tab')).toHaveCount(3);
    for (const left of [0, 999]) {
      await page.locator('.shop-listbar').evaluate((bar, x) => { bar.scrollLeft = x; }, left);
      await expect(page.locator('.shop-list-new')).toBeInViewport({ ratio: 1 });
      expect(await hit(page.locator('.shop-list-new'), 0.5)).toContain('shop-list-new');
    }
    // Its focus ring lies inside, where neither the bar nor its neighbour cuts it.
    await page.locator('.shop-list-tab').last().focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('.shop-list-new')).toBeFocused();
    await expect(page.locator('.shop-list-new')).toHaveCSS('outline-width', '2px');
    await expect(page.locator('.shop-list-new')).toHaveCSS('outline-offset', '-2px');
  });
}
