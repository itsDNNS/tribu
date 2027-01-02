import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import StageDisplay from '../../../components/display/StageDisplay';
import { StageImage } from '../../../components/display/StageImage';
import { getMemberColor, getMemberInk } from '../../../lib/member-colors';
import { buildStagePayload, t } from '../../test-utils/stageFixture';

function renderAt(isoLocal, payload = buildStagePayload()) {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(isoLocal));
  let utils;
  act(() => {
    utils = render(<StageDisplay me={{ name: 'Kitchen' }} dashboard={payload} t={t} locale="en-GB" />);
  });
  return utils;
}

// jsdom has no PointerEvent; swipes need real coordinates.
beforeAll(() => {
  if (!window.PointerEvent) {
    window.PointerEvent = class PointerEvent extends MouseEvent {
      constructor(type, params = {}) {
        super(type, params);
        this.pointerId = params.pointerId ?? 1;
      }
    };
  }
});

afterEach(() => {
  jest.useRealTimers();
});

// Advance in small steps so timers re-armed by React renders fire as in a browser.
function advance(ms) {
  for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
    act(() => { jest.advanceTimersByTime(Math.min(1000, ms - elapsed)); });
  }
}

test('morning stage shows clock, greeting, next event and today lanes without identifiers', () => {
  const { container } = renderAt('2026-09-29T07:12:00');
  const stage = screen.getByTestId('display-dashboard');
  expect(stage).toHaveAttribute('data-layout-preset', 'stage');
  expect(stage).toHaveAttribute('data-day-part', 'morning');
  expect(stage).not.toHaveClass('stage--dark');
  expect(screen.getByTestId('display-time')).toHaveTextContent('07:12');
  expect(screen.getByTestId('display-family-name')).toHaveTextContent('display.stage.greeting_morning, Familie Berger');

  const hero = screen.getByTestId('display-focus');
  expect(within(hero).getByRole('heading', { level: 1 })).toHaveTextContent('School');
  expect(hero).toHaveTextContent('Park School');
  expect(within(hero).getByTestId('display-event-participants')).toHaveAttribute('aria-label', 'display.stage.participants');

  const lanes = screen.getByTestId('display-events');
  expect(lanes).toHaveTextContent('display.stage.timeline_today');
  expect(lanes).toHaveTextContent('Swimming');
  expect(container.textContent).not.toMatch(/@|user_id/);
});

test('evening looks ahead at tomorrow in the dark palette', () => {
  renderAt('2026-09-29T19:40:00');
  const stage = screen.getByTestId('display-dashboard');
  expect(stage).toHaveAttribute('data-day-part', 'evening');
  expect(stage).toHaveClass('stage--dark');
  expect(within(screen.getByTestId('display-focus')).getByRole('heading', { level: 1 })).toHaveTextContent('Zoo trip');
  expect(screen.getByTestId('display-focus')).toHaveTextContent('display.stage.tomorrow 07:15');
  expect(screen.getByTestId('display-events')).toHaveTextContent('display.stage.timeline_tomorrow');
  expect(screen.getByTestId('display-events')).toHaveTextContent('Zoo trip');
});

test('appointments a week apart are dated in the focus card and subsequent rows', () => {
  const events = [
    { title: 'First Thursday', starts_at: '2027-01-07T16:35:00', ends_at: '2027-01-07T17:00:00' },
    { title: 'Second Thursday', starts_at: '2027-01-14T16:35:00', ends_at: '2027-01-14T17:00:00' },
  ];
  const payload = buildStagePayload({ today_events: [], tomorrow_events: [], next_events: events });
  const now = new Date('2027-01-01T10:00:00');
  const view = renderAt(now.toISOString(), payload);
  const hero = screen.getByTestId('display-focus');
  expect(hero).toHaveTextContent('7 Jan 16:35');
  expect(hero).toHaveTextContent('14 Jan 16:35');
  view.unmount();
  const image = render(<StageImage dashboard={payload} t={t} locale="en-GB" now={now} epochMs={0} format="compact" />);
  expect(image.container).toHaveTextContent('7 Jan');
});

test('zones rotate on their own staggered rhythm and skip empty cards', () => {
  renderAt('2026-09-29T07:12:00');
  const zoneA = screen.getByTestId('display-zone-a');
  // Weather is empty in this payload, so zone A alternates dinner and shopping only.
  const seen = new Set([zoneA.dataset.card]);
  const zoneB = screen.getByTestId('display-zone-b');
  const startB = zoneB.dataset.card;
  advance(61 * 1000);
  seen.add(screen.getByTestId('display-zone-a').dataset.card);
  expect(seen).toEqual(new Set(['dinner', 'shopping']));
  expect(screen.getByTestId('display-zone-b').dataset.card).toBe(startB); // reminders only: school is empty
  expect(screen.getByTestId('display-zone-a').querySelectorAll('.stage-dots i')).toHaveLength(2);
});

test('touching a zone holds its card for a minute', () => {
  renderAt('2026-09-29T07:12:00');
  const zone = screen.getByTestId('display-zone-d');
  const held = zone.dataset.card;
  fireEvent.pointerDown(zone, { clientX: 10, clientY: 10 });
  fireEvent.pointerUp(zone, { clientX: 12, clientY: 10 });
  expect(screen.getByTestId('display-zone-d')).toHaveAttribute('data-paused', 'true');
  advance(45 * 1000);
  expect(screen.getByTestId('display-zone-d').dataset.card).toBe(held);
  advance(30 * 1000);
  expect(screen.getByTestId('display-zone-d')).not.toHaveAttribute('data-paused');
});

test('swiping moves a zone in the selected direction', () => {
  const cards = ['dinner', 'shopping', 'birthdays'];
  renderAt('2026-09-29T07:12:00', buildStagePayload({
    config: { layout_config: { version: 2, zones: { a: { cards } } } },
  }));
  const zone = screen.getByTestId('display-zone-a');
  const before = cards.indexOf(zone.dataset.card);
  fireEvent.pointerDown(zone, { clientX: 300, clientY: 10 });
  fireEvent.pointerUp(zone, { clientX: 100, clientY: 14 });
  expect(zone.dataset.card).toBe(cards[(before + 1) % cards.length]);
  fireEvent.pointerDown(zone, { clientX: 100, clientY: 10 });
  fireEvent.pointerUp(zone, { clientX: 300, clientY: 14 });
  expect(zone.dataset.card).toBe(cards[before]);
});

test('e-ink renders monochrome without progress bars and shows the update time', () => {
  const payload = buildStagePayload({
    config: { display_mode: 'eink', refresh_interval_seconds: 600, layout_preset: 'stage', layout_config: { version: 2, eink_format: 'large' } },
  });
  const { container } = renderAt('2026-09-29T07:12:00', payload);
  const stage = screen.getByTestId('display-dashboard');
  expect(stage).toHaveAttribute('data-display-mode', 'eink');
  expect(stage).toHaveAttribute('data-eink-format', 'large');
  expect(container.querySelector('.stage-progress')).toBeNull();
  expect(screen.getByText('display.stage.updated')).toBeInTheDocument();
});

test('night dims the display in time-based theme mode', () => {
  const { container } = renderAt('2026-09-29T23:10:00');
  expect(screen.getByTestId('display-dashboard')).toHaveAttribute('data-day-part', 'night');
  expect(container.querySelector('.stage-night-veil')).not.toBeNull();
});

test('a fixed theme_mode never shows the extra night veil', () => {
  const lightPayload = buildStagePayload({
    config: { display_mode: 'tablet', refresh_interval_seconds: 60, layout_preset: 'stage', layout_config: { version: 2, theme_mode: 'light' } },
  });
  const { container: lightContainer } = renderAt('2026-09-29T23:10:00', lightPayload);
  expect(lightContainer.querySelector('.stage-night-veil')).toBeNull();

  const darkPayload = buildStagePayload({
    config: { display_mode: 'tablet', refresh_interval_seconds: 60, layout_preset: 'stage', layout_config: { version: 2, theme_mode: 'dark' } },
  });
  const { container: darkContainer } = renderAt('2026-09-29T23:10:00', darkPayload);
  expect(darkContainer.querySelector('.stage-night-veil')).toBeNull();
});

test('theme_mode "dark" forces the dark palette during the day', () => {
  const payload = buildStagePayload({
    config: { display_mode: 'tablet', refresh_interval_seconds: 60, layout_preset: 'stage', layout_config: { version: 2, theme_mode: 'dark' } },
  });
  renderAt('2026-09-29T07:12:00', payload);
  expect(screen.getByTestId('display-dashboard')).toHaveClass('stage--dark');
});

test('theme_mode "light" keeps the light palette in the evening', () => {
  const payload = buildStagePayload({
    config: { display_mode: 'tablet', refresh_interval_seconds: 60, layout_preset: 'stage', layout_config: { version: 2, theme_mode: 'light' } },
  });
  renderAt('2026-09-29T19:40:00', payload);
  expect(screen.getByTestId('display-dashboard')).not.toHaveClass('stage--dark');
});

describe('arrangements', () => {
  const week = {
    id: 1,
    name: 'Lena',
    class_label: '4b',
    include_saturday: false,
    periods: [{ position: 1, kind: 'lesson', label: '1', start_time: '08:00', end_time: '08:45' }],
    lessons: [{ weekday: 2, period_position: 1, subject: 'Maths' }],
  };
  const payloadWith = (layout) =>
    buildStagePayload({
      school_weeks: [week],
      config: { display_mode: 'tablet', refresh_interval_seconds: 60, layout_preset: 'stage', layout_config: { version: 2, ...layout } },
    });

  test('the people card uses the same fallback color when a member moves', () => {
    const member = { display_name: 'Emma' };
    const payload = payloadWith({ zones: { d: { cards: ['people'] } } });
    payload.members = [{ display_name: 'Anna', color: '#06b6d4' }, member];
    const { rerender } = renderAt('2026-09-29T07:12:00', payload);
    const avatars = screen.getByTestId('display-zone-d').querySelectorAll('.stage-avatar');
    expect(avatars[0]).toHaveStyle({ background: '#06b6d4' });
    expect(avatars[1].style.background).toBe(getMemberColor(member, 0));
    expect(avatars[1]).toHaveStyle({ color: getMemberInk(member, 0) });
    rerender(<StageDisplay me={{ name: 'Kitchen' }} dashboard={{ ...payload, members: [...payload.members].reverse() }} t={t} locale="en-GB" />);
    const moved = screen.getByTestId('display-zone-d').querySelectorAll('.stage-avatar');
    expect(moved[0].style.background).toBe(getMemberColor(member, 0));
    expect(moved[0]).toHaveStyle({ color: getMemberInk(member, 0) });
  });

  test('large bottom gives the timeline room to the week timetable', () => {
    renderAt('2026-09-29T07:12:00', payloadWith({ arrangement: 'bottom_large', zones: { d: { cards: ['timetable'] } } }));
    expect(screen.queryByTestId('display-events')).not.toBeInTheDocument();
    const zone = screen.getByTestId('display-zone-d');
    expect(zone).toHaveTextContent('Lena 4b');
    expect(within(zone).getByRole('grid', { name: 'Lena' })).toHaveTextContent('Maths');
  });

  test('the pinned timetable stays in the large zone on school mornings', () => {
    renderAt('2026-09-29T07:58:50', payloadWith({
      arrangement: 'bottom_large',
      zones: { d: { cards: ['people', 'week'] } },
      timetable_pin: { enabled: true, from: '06:30', until: '08:00' },
    }));
    expect(screen.getByTestId('display-zone-d')).toHaveTextContent('Lena 4b');
    advance(61000);
    expect(screen.getByTestId('display-zone-d')).toHaveAttribute('data-card', 'timetable');
    advance(10000);
    expect(screen.getByTestId('display-zone-d')).not.toHaveAttribute('data-card', 'timetable');
  });

  test('tall right leaves out the middle zone and keeps the timeline', () => {
    renderAt('2026-09-29T07:12:00', payloadWith({ arrangement: 'right_tall' }));
    expect(screen.getByTestId('display-events')).toBeInTheDocument();
    expect(screen.queryByTestId('display-zone-b')).not.toBeInTheDocument();
    expect(screen.getByTestId('display-zone-a')).toBeInTheDocument();
  });
});

test('people card shows an empty evening plan when optional data is missing', () => {
  renderAt('2026-09-29T19:40:00', buildStagePayload({
    tomorrow_events: undefined, routines: undefined, due_tasks: undefined,
    config: { layout_config: { version: 2, zones: { d: { cards: ['people'] } } } },
  }));
  const people = within(screen.getByTestId('display-zone-d'));
  for (const name of ['Anna', 'Leo', 'Mia']) expect(people.getByText(name)).toBeInTheDocument();
  expect(people.getAllByText('display.stage.nothing_planned')).toHaveLength(3);
  expect(people.queryByText(/display.stage.tasks_due|display.stage.routines_progress/)).not.toBeInTheDocument();
});

test('shopping card distinguishes same-named items across lists in StageCards and StageImage', () => {
  const payload = buildStagePayload({
    shopping: {
      open_count: 9,
      lists: [
        { name: 'Supermarkt', open_count: 5, items: ['Milch · 2 l', 'Brot', 'Käse', 'Butter', 'Äpfel'] },
        { name: 'Drogerie', open_count: 4, items: ['Milch · 1 l', 'Seife', 'Shampoo', 'Zahnpasta'] },
      ],
    },
    config: { display_mode: 'tablet', refresh_interval_seconds: 60, layout_preset: 'stage', layout_config: { version: 2, zones: { a: { cards: ['shopping'] } } } },
  });
  renderAt('2026-09-29T07:12:00', payload);
  const rows = within(screen.getByTestId('display-zone-a')).getAllByRole('listitem');
  expect(rows).toHaveLength(9);
  expect(rows[0]).toHaveTextContent('Milch 2 lSupermarkt');
  expect(rows[5]).toHaveTextContent('Milch 1 lDrogerie');
  expect(rows[8]).toHaveTextContent('display.stage.more');

  const { container } = render(<StageImage dashboard={payload} t={t} locale="en-GB" now={new Date('2026-09-29T07:12:00')} epochMs={0} format="compact" />);
  expect(container).toHaveTextContent('Milch 2 lSupermarkt');
  expect(container).toHaveTextContent('Milch 1 lDrogerie');
  expect(container).not.toHaveTextContent('Seife');
  expect(container).toHaveTextContent('display.stage.more');
});

test('fixed day context renders on both tablet and monochrome image without hiding ordinary all-day appointments', () => {
  const base = buildStagePayload();
  const payload = { ...base, today_events: [
    ...base.today_events,
    { title: 'School break', all_day: true, display_as_context: true, starts_at: '2026-09-22T00:00:00', ends_at: '2026-10-11T00:00:00', member_refs: [1, 2] },
    { title: 'Birthday', all_day: true, starts_at: '2026-09-29T00:00:00', ends_at: '2026-09-30T00:00:00', member_refs: [0] },
  ] };
  const view = renderAt('2026-09-29T07:12:00', payload);
  const context = screen.getByTestId('display-day-context');
  expect(context).toHaveTextContent('School break');
  expect(context).toHaveTextContent('Birthday');
  expect(context.querySelectorAll('.stage-context-person .stage-avatar')).toHaveLength(3);
  expect(screen.getByTestId('display-events')).not.toHaveTextContent('School break');
  view.unmount();
  const image = render(<StageImage dashboard={payload} t={t} locale="en-GB" now={new Date('2026-09-29T07:12:00')} epochMs={0} format="compact" />);
  expect(image.container).toHaveTextContent('School break');
  expect(image.container).toHaveTextContent('Birthday');
});


test('avatars identify participants without duplicate visible names or decorative separators', () => {
  const base = buildStagePayload();
  const payload = { ...base, today_events: [
    ...base.today_events,
    { title: 'Vacation', all_day: true, display_as_context: true, starts_at: '2026-09-29T00:00:00', ends_at: '2026-10-03T00:00:00', member_refs: [0] },
  ] };
  const { container } = renderAt('2026-09-29T07:12:00', payload);
  const hero = screen.getByTestId('display-focus');
  expect(hero).not.toHaveTextContent('Mia');
  expect(within(within(hero).getByTestId('display-event-participants')).getByRole('img', { name: 'Mia' })).toBeVisible();
  expect(hero).toHaveTextContent('07:45');
  const context = screen.getByTestId('display-day-context');
  expect(context).not.toHaveTextContent('Anna');
  expect(within(context).getByRole('group', { name: 'Anna' })).toBeVisible();
  expect(screen.getByTestId('display-events')).toHaveTextContent('Anna');
  expect(container.textContent).not.toMatch(/[·•]/);
});
