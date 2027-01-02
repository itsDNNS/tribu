import {
  activeZones,
  cardHasContent,
  dayPart,
  normalizeStageConfig,
  resolveLanguage,
  rotatingCards,
  timeline,
  upcomingEvents,
  timetablePinned,
  weatherKind,
  zoneCards,
} from '../../../components/display/stageModel';
import { rotationSlot, zoneOffset } from '../../../components/display/useStageRotation';
import { buildStagePayload } from '../../test-utils/stageFixture';

describe('normalizeStageConfig', () => {
  test('fills defaults and keeps zone cards within their shape', () => {
    const config = normalizeStageConfig({
      display_mode: 'eink',
      refresh_interval_seconds: 10,
      layout_config: {
        version: 2,
        zones: { a: { cards: ['people', 'weather', 'weather', 'nope'], interval_seconds: 3 }, d: { cards: ['dinner'] } },
        stagger: false,
        day_parts: { evening_start: '19:30', morning_start: 'late' },
        language: 'de',
      },
    });
    expect(config.mode).toBe('eink');
    expect(config.refreshSeconds).toBe(300);
    expect(config.zones.a).toEqual({ cards: ['weather'], interval_seconds: 15 });
    expect(config.zones.d.cards).toEqual(['people', 'week']);
    expect(config.zones.b.cards).toEqual(['reminders', 'school']);
    expect(config.stagger).toBe(false);
    expect(config.dayParts).toMatchObject({ evening_start: '19:30', morning_start: '05:30' });
    expect(config.language).toBe('de');
    expect(config.themeMode).toBe('auto');
  });

  test('accepts a valid theme_mode override and falls back to auto otherwise', () => {
    expect(normalizeStageConfig({ layout_config: { version: 2, theme_mode: 'dark' } }).themeMode).toBe('dark');
    expect(normalizeStageConfig({ layout_config: { version: 2, theme_mode: 'light' } }).themeMode).toBe('light');
    expect(normalizeStageConfig({ layout_config: { version: 2, theme_mode: 'purple' } }).themeMode).toBe('auto');
    expect(normalizeStageConfig({}).themeMode).toBe('auto');
  });

  test('migrates the retired night_dim flag to an equivalent theme_mode', () => {
    expect(normalizeStageConfig({ layout_config: { version: 2, night_dim: true } }).themeMode).toBe('auto');
    expect(normalizeStageConfig({ layout_config: { version: 2, night_dim: false } }).themeMode).toBe('light');
  });

  test('treats retired grid layouts as the default stage', () => {
    const config = normalizeStageConfig({ layout_config: { columns: 3, rows: 3, widgets: [] } });
    expect(config.mode).toBe('tablet');
    expect(config.refreshSeconds).toBe(60);
    expect(config.zones.c.cards).toEqual(['soon', 'stars']);
  });
});

test('dayPart follows the configured boundaries, including across midnight', () => {
  const parts = { morning_start: '05:30', morning_end: '09:00', evening_start: '18:00', night_start: '22:00' };
  const at = (hh, mm) => new Date(2026, 8, 29, hh, mm);
  expect(dayPart(at(7, 12), parts)).toBe('morning');
  expect(dayPart(at(12, 0), parts)).toBe('day');
  expect(dayPart(at(19, 40), parts)).toBe('evening');
  expect(dayPart(at(23, 30), parts)).toBe('night');
  expect(dayPart(at(3, 0), parts)).toBe('night');
});

test('resolveLanguage prefers the configured language, then the device, then English', () => {
  expect(resolveLanguage('fr', ['de-DE'], ['en', 'de', 'fr'])).toBe('fr');
  expect(resolveLanguage('auto', ['de-DE', 'en-US'], ['en', 'de'])).toBe('de');
  expect(resolveLanguage('auto', ['xx-YY'], ['en', 'de'])).toBe('en');
});

test('upcomingEvents marks the running event as live and skips finished ones', () => {
  const payload = buildStagePayload();
  const events = upcomingEvents(payload, new Date(2026, 8, 29, 9, 0));
  expect(events.map((event) => event.title)).toEqual(['School', 'Work', 'Swimming', 'Zoo trip']);
  expect(events[0].live).toBe(true);
  expect(upcomingEvents(payload, new Date(2026, 8, 29, 17, 0)).map((event) => event.title)).toEqual(['Zoo trip']);
});

test('timeline groups events into member lanes positioned within the visible hours', () => {
  const payload = buildStagePayload();
  const now = new Date(2026, 8, 29, 7, 12);
  const data = timeline(payload.today_events, now);
  expect(data.startHour).toBe(6);
  expect(data.endHour).toBe(22);
  expect(data.lanes.map((lane) => lane.ref)).toEqual([0, 2]);
  const school = data.lanes[1].blocks[0];
  expect(school.left).toBeCloseTo(((7.75 - 6) / 16) * 100);
  expect(school.width).toBeCloseTo(((13.25 - 7.75) / 16) * 100);
  expect(data.nowPct).toBeCloseTo(((7.2 - 6) / 16) * 100);
  expect(timeline(payload.tomorrow_events, now, { day: new Date(2026, 8, 30), showNow: false }).nowPct).toBeNull();
});

test('empty cards are skipped but a zone always keeps one card', () => {
  const payload = buildStagePayload({ shopping: { open_count: 0, lists: [] } });
  const now = new Date(2026, 8, 29, 7, 12);
  expect(cardHasContent('weather', payload, { now })).toBe(false);
  expect(rotatingCards(['dinner', 'shopping', 'weather'], payload, { skipEmpty: true, now })).toEqual(['dinner']);
  expect(rotatingCards(['shopping', 'weather'], payload, { skipEmpty: true, now })).toEqual(['shopping']);
  expect(rotatingCards(['shopping', 'weather'], { ...payload, weather_configured: true }, { skipEmpty: true, now })).toEqual(['weather']);
  expect(rotatingCards(['shopping', 'weather'], payload, { skipEmpty: false, now })).toEqual(['shopping', 'weather']);
  // Evening looks at tomorrow's meals.
  expect(cardHasContent('dinner', payload, { ahead: true, now })).toBe(false);
});

test('weatherKind maps WMO codes', () => {
  expect(weatherKind(0)).toBe('clear');
  expect(weatherKind(2)).toBe('partly');
  expect(weatherKind(61)).toBe('rain');
  expect(weatherKind(75)).toBe('snow');
  expect(weatherKind(95)).toBe('storm');
});

test('rotation slots are derived from the clock and staggered per zone', () => {
  const intervalMs = 60000;
  expect(zoneOffset({ stagger: true, zoneIndex: 2, zoneCount: 4, intervalMs })).toBe(30000);
  expect(zoneOffset({ stagger: false, zoneIndex: 2, zoneCount: 4, intervalMs })).toBe(0);
  const slot = rotationSlot(125000, { cardCount: 3, intervalMs, offsetMs: 30000 });
  expect(slot).toEqual({ slot: 1, index: 1, startedAt: 90000, nextAt: 150000 });
});

describe('arrangements (Tribu 2.0)', () => {
  const week = { id: 1, name: 'Lena', include_saturday: false, periods: [], lessons: [] };
  const payload = buildStagePayload({ school_weeks: [week] });
  const config = (layout) => normalizeStageConfig({ display_mode: 'tablet', layout_config: { version: 2, ...layout } });
  // 2026-09-29 is a Tuesday, 2026-10-03 a Saturday.
  const at = (iso) => new Date(iso);

  test('the old full-screen content setting becomes the timetable arrangement', () => {
    expect(config({ content: 'timetable' }).arrangement).toBe('timetable');
    expect(config({ arrangement: 'cinema' }).arrangement).toBe('standard');
  });

  test('merged zones drop out of the arrangement', () => {
    expect(activeZones('standard')).toEqual(['a', 'b', 'c', 'd']);
    expect(activeZones('bottom_large')).toEqual(['a', 'b', 'c', 'd']);
    expect(activeZones('right_tall')).toEqual(['a', 'c', 'd']);
    expect(activeZones('timetable')).toEqual([]);
  });

  test('the week timetable only rotates in the large zone', () => {
    const cards = { d: { cards: ['timetable', 'week'] } };
    const now = at('2026-09-29T12:00:00');
    expect(zoneCards('d', config({ arrangement: 'bottom_large', zones: cards }), payload, { ahead: false, now })).toEqual(['timetable', 'week']);
    expect(zoneCards('d', config({ arrangement: 'standard', zones: cards }), payload, { ahead: false, now })).toEqual(['week']);
  });

  test('the pinned timetable holds the large zone on school mornings only', () => {
    const pinned = config({ arrangement: 'bottom_large', timetable_pin: { enabled: true, from: '06:30', until: '08:00' } });
    expect(timetablePinned(pinned, payload, at('2026-09-29T07:15:00'))).toBe(true);
    expect(zoneCards('d', pinned, payload, { ahead: false, now: at('2026-09-29T07:15:00') })).toEqual(['timetable']);
    expect(timetablePinned(pinned, payload, at('2026-09-29T08:00:00'))).toBe(false);
    expect(timetablePinned(pinned, payload, at('2026-10-03T07:15:00'))).toBe(false);
    expect(timetablePinned(pinned, { ...payload, school_weeks: [] }, at('2026-09-29T07:15:00'))).toBe(false);
    const off = config({ arrangement: 'bottom_large', timetable_pin: { enabled: false, from: '06:30', until: '08:00' } });
    expect(timetablePinned(off, payload, at('2026-09-29T07:15:00'))).toBe(false);
    const standard = config({ arrangement: 'standard', timetable_pin: { enabled: true, from: '06:30', until: '08:00' } });
    expect(timetablePinned(standard, payload, at('2026-09-29T07:15:00'))).toBe(false);
  });
});

test('day context respects explicit choice, exclusive all-day end and participant grouping', () => {
  const { dayContext } = require('../../../components/display/stageModel');
  const day = new Date(2026, 11, 30, 7, 12);
  const holiday = { title: 'School break', all_day: true, display_as_context: true, starts_at: '2026-12-22T00:00:00', ends_at: '2027-01-11T00:00:00', member_refs: [2, 1] };
  const birthday = { title: 'Birthday', all_day: true, starts_at: '2026-12-30T00:00:00', ends_at: '2026-12-31T00:00:00', member_refs: [0] };
  const model = dayContext([holiday, { ...holiday, member_refs: [1, 2] }, birthday, { title: 'Timed', all_day: false, display_as_context: true }], day);
  expect(model.contexts).toHaveLength(1);
  expect(model.contexts[0].until.getDate()).toBe(10);
  expect(model.contexts[0].member_refs).toEqual([1, 2]);
  expect(model.allDay.map((e) => e.title)).toEqual(['Birthday']);
  expect(model.allDay[0].until).toBeNull();
});

test('imminent appointment takes precedence over a routine already running', () => {
  const { focusEvents, stageLooksAhead, laneLabels } = require('../../../components/display/stageModel');
  const payload = buildStagePayload();
  const now = new Date(2026, 8, 29, 14, 30);
  expect(focusEvents(payload, now)[0].title).toBe('Swimming');
  expect(focusEvents(payload, new Date(2026, 8, 29, 9, 0))[0].live).toBe(true);
  expect(stageLooksAhead('evening', { today_events: [{ title: 'Dinner', starts_at: '2026-09-29T19:00:00', ends_at: '2026-09-29T20:00:00' }] }, new Date(2026, 8, 29, 18, 30))).toBe(false);
  expect(laneLabels([{ left: 10, width: 3 }, { left: 30, width: 20 }]).labels[0]).toMatchObject({ point: true, available: 20 });
  expect(laneLabels([{ left: 10, width: 20 }, { left: 15, width: 4 }]).compact).toBe(true);
});

test('week keeps future context onset once and prioritizes actual appointments while reminders pin only when urgent', () => {
  const { weekEventsForDay, zoneCards, normalizeStageConfig } = require('../../../components/display/stageModel');
  const now = new Date(2026, 11, 30, 7, 12);
  const day = new Date(2026, 11, 31);
  const payload = buildStagePayload({
    due_tasks: [{ due_state: 'today', priority: 'high' }],
    today_school_timetables: [{ name: 'Lena', children: [], lessons: [] }],
  });
  const holiday = { title: 'Holiday', all_day: true, display_as_context: true, starts_at: '2026-12-22T00:00:00', ends_at: '2027-01-11T00:00:00' };
  const future = { title: 'Vacation', all_day: true, display_as_context: true, starts_at: '2026-12-31T00:00:00', ends_at: '2027-01-03T00:00:00' };
  const party = { title: 'Party', all_day: false, starts_at: '2026-12-31T18:00:00', ends_at: '2026-12-31T22:00:00' };
  expect(weekEventsForDay([holiday, future, party], day, now).map((e) => e.title)).toEqual(['Vacation', 'Party']);
  expect(weekEventsForDay(undefined, day, now)).toEqual([]);
  expect(weekEventsForDay([holiday, future], new Date(2027, 0, 1), now)).toEqual([]);
  const config = normalizeStageConfig({ layout_config: { version: 2, zones: { b: { cards: ['reminders', 'school'] } } } });
  expect(zoneCards('b', config, payload, { ahead: false, now })).toEqual(['reminders']);
  expect(zoneCards('b', config, { ...payload, due_tasks: [{ due_state: 'today', priority: 'normal' }] }, { ahead: false, now })).toEqual(['reminders', 'school']);
});
