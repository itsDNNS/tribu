jest.mock('../../contexts/AppContext', () => ({
  useApp: jest.fn(),
}));

jest.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ success: jest.fn(), error: jest.fn() }),
}));

jest.mock('../../lib/api', () => ({
  apiCreateEvent: jest.fn(() => Promise.resolve({ ok: true, data: {} })),
  apiUpdateEvent: jest.fn(() => Promise.resolve({ ok: true, data: {} })),
  apiGetEvents: jest.fn(() => Promise.resolve({ ok: true, data: [] })),
}));

jest.mock('../../lib/i18n', () => ({
  t: (_messages, key) => key === 'module.calendar.duplicating_hint'
    ? 'Duplicating "{title}". Adjust the details and save it as a new event.'
    : key,
}));

jest.mock('../../lib/announce', () => ({
  announce: jest.fn(),
}));

describe('buildBirthdayEvents', () => {
  it('includes family birthdays alongside member birthdays', () => {
    const { buildBirthdayEvents } = require('../../hooks/useCalendar');
    const events = buildBirthdayEvents({
      viewYear: 2026,
      birthdays: [{ person_name: 'Oma Schmidt', month: 4, day: 14 }],
      members: [{ user_id: 7, display_name: 'Max', date_of_birth: '2015-09-03' }],
    });

    expect(events).toHaveLength(2);
    expect(events.map((event) => event.title)).toEqual(expect.arrayContaining(['Oma Schmidt', 'Max (11)']));
    expect(events.every((event) => event._isBirthday)).toBe(true);
  });

  it('deduplicates same-name same-date birthdays', () => {
    const { buildBirthdayEvents } = require('../../hooks/useCalendar');
    const events = buildBirthdayEvents({
      viewYear: 2026,
      birthdays: [{ person_name: 'Max', month: 9, day: 3 }],
      members: [{ user_id: 7, display_name: 'Max', date_of_birth: '2015-09-03' }],
    });

    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('Max (11)');
  });

  it('keeps two contact-synced same-name same-date birthdays separate', () => {
    const { buildBirthdayEvents } = require('../../hooks/useCalendar');
    const events = buildBirthdayEvents({
      viewYear: 2026,
      birthdays: [
        { id: 1, contact_id: 11, person_name: 'Max', month: 9, day: 3 },
        { id: 2, contact_id: 12, person_name: 'Max', month: 9, day: 3 },
      ],
      members: [],
    });

    expect(events).toHaveLength(2);
    expect(events.map((event) => event.title)).toEqual(['Max', 'Max']);
    expect(new Set(events.map((event) => event.id)).size).toBe(2);
  });
});

function setupAppContext(overrides = {}) {
  const { useApp } = require('../../contexts/AppContext');
  const ctx = {
    familyId: '1',
    events: [],
    setEvents: jest.fn(),
    setRangeEvents: jest.fn(),
    setSummary: jest.fn(),
    summary: { next_events: [] },
    messages: {},
    lang: 'en',
    weekStart: 'monday',
    timeFormat: '24h',
    members: [{ user_id: 7, display_name: 'Max' }],
    birthdays: [],
    loadEventsForRange: jest.fn(() => Promise.resolve()),
    loadDashboard: jest.fn(() => Promise.resolve()),
    demoMode: true,
    ...overrides,
  };
  useApp.mockReturnValue(ctx);
  return ctx;
}

function renderCalendar(overrides = {}) {
  const { renderHook } = require('@testing-library/react');
  const ctx = setupAppContext(overrides);
  const { useCalendar } = require('../../hooks/useCalendar');
  const api = require('../../lib/api');
  return { ...renderHook(() => useCalendar()), ctx, api };
}

describe('useCalendar edit flow', () => {
  const { renderHook, act } = require('@testing-library/react');

  beforeEach(() => jest.clearAllMocks());

  it('startEdit now accepts recurring events and prefills all new fields', () => {
    setupAppContext();
    const { useCalendar } = require('../../hooks/useCalendar');
    const { result } = renderHook(() => useCalendar());

    act(() => result.current.startEdit({
      id: 10,
      title: 'Weekly standup',
      starts_at: '2026-04-21T09:00:00',
      ends_at: '2026-04-21T09:30:00',
      description: 'sync',
      location: 'Club house, Field 2',
      all_day: false,
      recurrence: 'weekly',
      recurrence_end: '2026-12-31T00:00:00',
      assigned_to: [7],
      color: '#7c3aed',
      category: 'work',
      icon: 'music',
      is_recurring: true,
    }));

    expect(result.current.editingEvent).toEqual(expect.objectContaining({ id: 10 }));
    expect(result.current.editTitle).toBe('Weekly standup');
    expect(result.current.editLocation).toBe('Club house, Field 2');
    expect(result.current.editRecurrence).toBe('weekly');
    expect(result.current.editRecurrenceEnd).toBe('2026-12-31');
    // AssignChips compares against numeric member.user_id via
    // assignedTo.includes(m.user_id), so prefilled IDs must stay numeric.
    expect(result.current.editAssignedTo).toEqual([7]);
    expect(result.current.editColor).toBe('#7c3aed');
    expect(result.current.editCategory).toBe('work');
    expect(result.current.editIcon).toBe('music');
  });

  it('startEdit preserves an "all" assignment instead of coercing it to an array', () => {
    setupAppContext();
    const { useCalendar } = require('../../hooks/useCalendar');
    const { result } = renderHook(() => useCalendar());

    act(() => result.current.startEdit({
      id: 11, title: 'Family dinner', starts_at: '2026-04-21T18:00:00',
      ends_at: null, description: '', all_day: false, recurrence: '',
      recurrence_end: null, assigned_to: 'all', color: null, category: null,
      is_recurring: false,
    }));

    expect(result.current.editAssignedTo).toEqual(['all']);
  });

  it('startEdit still skips birthday pseudo-events', () => {
    setupAppContext();
    const { useCalendar } = require('../../hooks/useCalendar');
    const { result } = renderHook(() => useCalendar());

    act(() => result.current.startEdit({ id: 99, _isBirthday: true, title: 'Oma' }));

    expect(result.current.editingEvent).toBeNull();
  });

  it('saveEdit payload includes recurrence, assigned_to, color, category, icon, and location', async () => {
    const ctx = setupAppContext({ demoMode: false });
    const { useCalendar } = require('../../hooks/useCalendar');
    const api = require('../../lib/api');
    const { result } = renderHook(() => useCalendar());

    act(() => result.current.startEdit({
      id: 42, title: 'Dentist', starts_at: '2026-05-01T10:00:00', ends_at: null,
      description: '', location: 'Old clinic', all_day: false, recurrence: '', recurrence_end: null,
      assigned_to: null, color: null, category: null, is_recurring: false,
    }));
    act(() => {
      result.current.setEditRecurrence('monthly');
      result.current.setEditAssignedTo(['7']);
      result.current.setEditColor('#22d3ee');
      result.current.setEditCategory('health');
      result.current.setEditIcon('dentist');
      result.current.setEditLocation('Main Street Clinic');
    });

    await act(async () => {
      await result.current.saveEdit({ preventDefault: () => {} });
    });

    expect(api.apiUpdateEvent).toHaveBeenCalledWith(42, expect.objectContaining({
      recurrence: 'monthly',
      assigned_to: [7],
      color: '#22d3ee',
      icon: 'dentist',
      location: 'Main Street Clinic',
    }));
    // all_day and category are intentionally omitted from the PATCH
    // because no edit UI exposes them; backend no-change semantics
    // preserve the prior values.
    expect(api.apiUpdateEvent.mock.calls[0][1]).not.toHaveProperty('all_day');
    expect(api.apiUpdateEvent.mock.calls[0][1]).not.toHaveProperty('category');
    expect(result.current.editingEvent).toBeNull();
    expect(ctx.loadDashboard).toHaveBeenCalled();
  });

  it('createEvent sends an optional location and resets it after save', async () => {
    const { result, api } = renderCalendar({ demoMode: false });

    act(() => {
      result.current.setTitle('Football practice');
      result.current.setStartsAt('2026-05-12T16:00');
      result.current.setLocation('Sports Park, Field 2');
      result.current.setIcon('soccer');
    });

    await act(async () => {
      await result.current.createEvent({ preventDefault: () => {} });
    });

    expect(api.apiCreateEvent).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Football practice',
      location: 'Sports Park, Field 2',
      icon: 'soccer',
    }));
    expect(result.current.location).toBe('');
    expect(result.current.icon).toBe('');
  });

  it('saveEdit does not wipe the dialog if the user switched events mid-save', async () => {
    setupAppContext({ demoMode: false });
    const { useCalendar } = require('../../hooks/useCalendar');
    const api = require('../../lib/api');
    let resolveSave;
    api.apiUpdateEvent.mockImplementationOnce(
      () => new Promise((resolve) => { resolveSave = () => resolve({ ok: true, data: {} }); }),
    );
    const { result } = renderHook(() => useCalendar());

    act(() => result.current.startEdit({
      id: 1, title: 'A', starts_at: '2026-05-01T10:00:00', ends_at: null,
      description: '', all_day: false, recurrence: '', recurrence_end: null,
      assigned_to: null, color: null, category: null, is_recurring: false,
    }));

    let savePromise;
    act(() => {
      savePromise = result.current.saveEdit({ preventDefault: () => {} });
    });

    // User reopens a different event while A's PATCH is still pending.
    act(() => result.current.startEdit({
      id: 2, title: 'B', starts_at: '2026-05-02T10:00:00', ends_at: null,
      description: '', all_day: false, recurrence: '', recurrence_end: null,
      assigned_to: null, color: null, category: null, is_recurring: false,
    }));

    await act(async () => {
      resolveSave();
      await savePromise;
    });

    expect(result.current.editingEvent).toEqual(expect.objectContaining({ id: 2 }));
    expect(result.current.editTitle).toBe('B');
  });

  const weeklyOccurrence = {
    id: 10,
    title: 'Weekly standup',
    location: 'Room A',
    source_type: 'local',
    starts_at: '2026-04-28T09:00:30',
    ends_at: '2026-04-28T09:30:45',
    series_starts_at: '2026-04-21T09:00:30',
    series_ends_at: '2026-04-21T09:30:45',
    recurrence: 'weekly',
    recurrence_end: '2026-12-31T23:59:59',
    is_recurring: true,
  };

  const singleOmitted = [
    'occurrence_start', 'starts_at', 'ends_at',
    'recurrence', 'recurrence_weekdays', 'recurrence_end', 'remind_only_creator',
  ];

  async function runEditCase(ev, scope, mutate, expected) {
    const isSingle = scope === 'occurrence' || Boolean(ev.recurrence_id && !ev.recurrence);
    const { result, api } = renderCalendar({ demoMode: false });
    act(() => result.current.startEdit(ev, scope));
    expect(result.current.editStartsAt).toBe((isSingle ? ev.starts_at : ev.series_starts_at).slice(0, 16));
    expect(result.current.editEndsAt).toBe((isSingle ? ev.ends_at : ev.series_ends_at).slice(0, 16));
    act(() => mutate(result.current));
    await act(async () => {
      await result.current.saveEdit({ preventDefault: () => {} });
    });
    const payload = api.apiUpdateEvent.mock.calls[0][1];
    expect(api.apiUpdateEvent).toHaveBeenCalledWith(ev.id, expect.objectContaining(expected));
    const omitted = isSingle ? singleOmitted : ['starts_at', 'ends_at', 'recurrence_end'];
    for (const key of omitted) {
      if (!(key in expected)) expect(payload).not.toHaveProperty(key);
    }
  }

  it.each([
    [
      'omits unchanged time fields on location edit',
      (cal) => cal.setEditLocation('Room B'),
      { location: 'Room B' },
    ],
    [
      'applies time and duration edits on the series date',
      (cal) => {
        cal.setEditStartsAt(`${cal.editStartsAt.slice(0, 10)}T10:00`);
        cal.setEditEndsAt(`${cal.editEndsAt.slice(0, 10)}T11:15`);
      },
      { starts_at: '2026-04-21T10:00:00', ends_at: '2026-04-21T11:15:00' },
    ],
    [
      'uses a changed date as the new series start',
      (cal) => {
        cal.setEditStartsAt('2026-05-05T09:00');
        cal.setEditEndsAt('2026-05-05T09:30');
      },
      { starts_at: '2026-05-05T09:00:00', ends_at: '2026-05-05T09:30:00' },
    ],
    [
      'clears optional end time',
      (cal) => cal.setEditEndsAt(''),
      { ends_at: null },
    ],
    [
      'clears recurrence_end',
      (cal) => cal.setEditRecurrenceEnd(''),
      { recurrence_end: null },
    ],
  ])('generated occurrence edit %s', async (_label, mutate, expected) => {
    await runEditCase(weeklyOccurrence, 'series', mutate, expected);
  });

  const existingException = {
    id: 77,
    title: 'Standup moved',
    location: 'Hall 2',
    source_type: 'local',
    starts_at: '2026-04-29T10:00:00',
    ends_at: '2026-04-29T11:00:00',
    recurrence: null,
    recurrence_id: '2026-04-28T09:00:30',
    is_recurring: false,
  };

  it.each([
    [
      'location only omits times',
      weeklyOccurrence,
      'occurrence',
      (c) => c.setEditLocation('Hall 2'),
      { occurrence_start: '2026-04-28T09:00:30', location: 'Hall 2' },
    ],
    [
      'start time keeps visible end',
      weeklyOccurrence,
      'occurrence',
      (c) => c.setEditStartsAt('2026-04-28T08:30'),
      { occurrence_start: '2026-04-28T09:00:30', starts_at: '2026-04-28T08:30:00', ends_at: '2026-04-28T09:30:00' },
    ],
    [
      'clears optional end time',
      weeklyOccurrence,
      'occurrence',
      (c) => c.setEditEndsAt(''),
      { occurrence_start: '2026-04-28T09:00:30', ends_at: null },
    ],
    [
      're-editing exception omits occurrence_start',
      existingException,
      'series',
      (c) => c.setEditLocation('Hall 3'),
      { location: 'Hall 3' },
    ],
  ])('single occurrence edit %s', async (_label, ev, scope, mutate, expected) => {
    await runEditCase(ev, scope, mutate, expected);
  });
});

describe('useCalendar demo times', () => {
  const { act } = require('@testing-library/react');
  const { buildDemoData } = require('../../lib/demo-data');

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.useRealTimers());

  async function saveChange(event, change, { scope, ...overrides } = {}) {
    const rendered = renderCalendar(overrides);
    act(() => rendered.result.current.startEdit(event, scope));
    act(() => change(rendered.result.current));
    await act(async () => {
      await rendered.result.current.saveEdit();
    });
    return rendered;
  }

  it.each([['winter', '01'], ['summer', '07']])('keeps the time when only the title changes in %s', async (_, month) => {
    jest.useFakeTimers({ now: new Date(`2026-${month}-14T12:00:00`) });
    const { events } = buildDemoData('de');
    const { ctx, result } = await saveChange(events[0], (cal) => cal.setEditTitle('Kinderarzt'));
    const [saved] = ctx.setEvents.mock.calls[0][0](events);

    expect(saved.title).toBe('Kinderarzt');
    expect(new Date(saved.starts_at)).toEqual(new Date(`2026-${month}-14T10:30:00`));
    expect(new Date(saved.ends_at)).toEqual(new Date(`2026-${month}-14T11:00:00`));
    act(() => result.current.startDuplicate(events[0]));
    expect(result.current.startsAt).toBe(`2026-${month}-14T10:30`);
  });

  // Clocks change on 2026-03-29 in Europe.
  const weekly = (from, until, all_day = false) => ['2026-03-21', '2026-03-28'].map((day) => ({
    id: 10, title: 'Piano', starts_at: day + from, ends_at: until && day + until, all_day,
    is_recurring: true, recurrence: 'weekly', occurrence_date: day,
  }));
  const moveTo = (start, end) => (cal) => {
    cal.setEditStartsAt(start);
    cal.setEditEndsAt(end);
  };

  it.each([
    ['time', weekly('T16:00:00', 'T17:00:00'), moveTo('2026-03-28T18:00', '2026-03-28T19:30'),
      [['2026-03-21T18:00:00', '2026-03-21T19:30:00', '2026-03-21'], ['2026-03-28T18:00:00', '2026-03-28T19:30:00', '2026-03-28']]],
    ['day of an all-day event', weekly('T00:00:00', 'T00:00:00', true), moveTo('2026-03-29T00:00', '2026-03-29T00:00'),
      [['2026-03-22T00:00:00', '2026-03-22T00:00:00', '2026-03-22'], ['2026-03-29T00:00:00', '2026-03-29T00:00:00', '2026-03-29']]],
    ['day of an event without an end', weekly('T23:30:00', null), moveTo('2026-04-01T23:30', ''),
      [['2026-03-25T23:30:00', null, '2026-03-25'], ['2026-04-01T23:30:00', null, '2026-04-01']]],
    ['time and cleared end', weekly('T16:00:00', 'T17:00:00'), moveTo('2026-03-28T17:00', ''),
      [['2026-03-21T17:00:00', null, '2026-03-21'], ['2026-03-28T17:00:00', null, '2026-03-28']]],
  ])('applies a changed %s to every date of a series', async (_, events, change, expected) => {
    const { ctx } = await saveChange(events[1], change);
    const saved = ctx.setEvents.mock.calls[0][0](events);
    expect(saved.map((event) => [event.starts_at, event.ends_at, event.occurrence_date])).toEqual(expected);

    // The server moves the series itself and gets the entered time.
    const { ctx: live, api } = await saveChange(events[1], change, { demoMode: false });
    expect(api.apiUpdateEvent).toHaveBeenCalledWith(10, expect.objectContaining({ starts_at: expected[1][0] }));
    expect(live.setEvents).not.toHaveBeenCalled();
  });

  it('rejects an unreadable date as the API does', async () => {
    const { ctx, result } = await saveChange(weekly('T16:00:00', null)[1], moveTo('2026-03-28T16:00', '20266-03-28T17:00'));
    expect(ctx.setEvents).not.toHaveBeenCalled();
    expect(result.current.editingEvent).not.toBeNull();
  });

  it('takes a single moved date out of the series as the API does', async () => {
    const events = weekly('T16:00:00', 'T17:00:00');
    const { ctx } = await saveChange(events[1], moveTo('2026-03-30T16:00', '2026-03-30T17:00'), { scope: 'occurrence' });
    const [kept, moved] = ctx.setEvents.mock.calls[0][0](events);
    expect(kept).toEqual(events[0]);
    expect(moved).toMatchObject({
      starts_at: '2026-03-30T16:00:00', ends_at: '2026-03-30T17:00:00',
      is_recurring: false, recurrence_id: '2026-03-28T16:00:00', occurrence_date: null,
    });
  });
});

describe('useCalendar duplicate flow', () => {
  const { renderHook, act } = require('@testing-library/react');

  async function submitDuplicate(result) {
    act(() => result.current.startDuplicate(sourceEvent()));
    await act(async () => {
      await result.current.createEvent({ preventDefault: jest.fn() });
    });
  }

  function setupPendingCreate() {
    const rendered = renderCalendar({ demoMode: false });
    let resolve;
    const pending = new Promise((r) => {
      resolve = r;
    });
    rendered.api.apiCreateEvent.mockReturnValueOnce(pending);
    return {
      ...rendered,
      resolveCreate: () => resolve({ ok: true, data: {} }),
    };
  }

  function sourceEvent(overrides = {}) {
    return {
      id: 42,
      family_id: 1,
      title: 'Family dinner',
      description: 'Bring dessert',
      location: 'Club house',
      starts_at: '2026-08-14T18:00:00',
      ends_at: '2026-08-14T20:30:00',
      all_day: true,
      recurrence: 'weekly',
      recurrence_end: '2026-12-31',
      assigned_to: ['7'],
      color: '#7c3aed',
      category: 'family',
      icon: 'meal',
      source_type: 'subscription',
      source_name: 'School calendar',
      ical_uid: 'remote-uid',
      occurrence_date: '2026-08-14',
      is_recurring: true,
      ...overrides,
    };
  }

  beforeEach(() => jest.clearAllMocks());

  it('opens a cloned, prefilled one-off draft without creating anything', () => {
    setupAppContext();
    const { useCalendar } = require('../../hooks/useCalendar');
    const api = require('../../lib/api');
    const { announce } = require('../../lib/announce');
    const { result } = renderHook(() => useCalendar());
    const source = sourceEvent();

    act(() => result.current.startEdit(sourceEvent({ id: 7 })));
    act(() => result.current.startDuplicate(source));

    expect(api.apiCreateEvent).not.toHaveBeenCalled();
    expect(announce).toHaveBeenCalledWith('Duplicating "Family dinner". Adjust the details and save it as a new event.');
    expect(result.current.duplicateSource).not.toBe(source);
    expect(result.current.duplicateSource).toEqual({ title: 'Family dinner' });
    expect(result.current.editingEvent).toBeNull();
    expect(result.current.title).toBe('Family dinner');
    expect(result.current.description).toBe('Bring dessert');
    expect(result.current.location).toBe('Club house');
    expect(result.current.startsAt).toBe('2026-08-14T18:00');
    expect(result.current.endsAt).toBe('2026-08-14T20:30');
    expect(result.current.allDay).toBe(true);
    expect(result.current.assignedTo).toEqual([7]);
    expect(result.current.color).toBe('#7c3aed');
    expect(result.current.category).toBe('family');
    expect(result.current.icon).toBe('meal');
    expect(result.current.recurrence).toBe('');
    expect(result.current.recurrenceEnd).toBe('');
  });

  it('preserves an all-members assignment and ignores birthday pseudo-events', () => {
    setupAppContext();
    const { useCalendar } = require('../../hooks/useCalendar');
    const { result } = renderHook(() => useCalendar());

    act(() => result.current.startDuplicate(sourceEvent({ assigned_to: 'all' })));
    expect(result.current.assignedTo).toEqual(['all']);

    act(() => result.current.cancelDuplicate());
    act(() => result.current.startDuplicate(sourceEvent({ _isBirthday: true })));
    expect(result.current.duplicateSource).toBeNull();
  });

  it('routes a week occurrence to its month and selects its source date at midnight', () => {
    setupAppContext();
    const { useCalendar } = require('../../hooks/useCalendar');
    const { result } = renderHook(() => useCalendar());

    act(() => result.current.setCalendarView('week'));
    act(() => result.current.startDuplicate(sourceEvent({ starts_at: '2027-02-03T10:15:00' })));

    expect(result.current.calendarView).toBe('month');
    expect(result.current.selectedDate).toEqual(new Date(2027, 1, 3));
    expect(result.current.calendarMonth.getFullYear()).toBe(2027);
    expect(result.current.calendarMonth.getMonth()).toBe(1);
  });

  it('keeps the draft when month navigation hides the selected day', () => {
    setupAppContext();
    const { useCalendar } = require('../../hooks/useCalendar');
    const { result } = renderHook(() => useCalendar());

    act(() => result.current.startDuplicate(sourceEvent()));
    act(() => result.current.setSelectedDate(null));

    expect(result.current.selectedDate).toBeNull();
    expect(result.current.duplicateSource).toEqual({ title: 'Family dinner' });
    expect(result.current.title).toBe('Family dinner');
  });

  it('submits only curated create fields once and clears the completed draft', async () => {
    const { result, api } = renderCalendar({ demoMode: false });

    await submitDuplicate(result);

    expect(api.apiCreateEvent).toHaveBeenCalledTimes(1);
    const payload = api.apiCreateEvent.mock.calls[0][0];
    expect(payload).toEqual(expect.objectContaining({
      family_id: 1,
      title: 'Family dinner',
      description: 'Bring dessert',
      location: 'Club house',
      all_day: true,
      assigned_to: [7],
      color: '#7c3aed',
      category: 'family',
      icon: 'meal',
      recurrence: null,
      recurrence_end: null,
    }));
    for (const key of ['id', 'source_type', 'source_name', 'ical_uid', 'occurrence_date', 'is_recurring']) {
      expect(payload).not.toHaveProperty(key);
    }
    expect(result.current.duplicateSource).toBeNull();
    expect(result.current.title).toBe('');
  });

  it('retains the draft and its fields when create fails', async () => {
    const { result, api } = renderCalendar({ demoMode: false });
    api.apiCreateEvent.mockResolvedValueOnce({ ok: false, data: { detail: 'failed' } });

    await submitDuplicate(result);

    expect(result.current.duplicateSource).not.toBeNull();
    expect(result.current.title).toBe('Family dinner');
    expect(result.current.creating).toBe(false);
  });

  it('prevents duplicate create calls while the first request is pending', async () => {
    const { result, api, resolveCreate } = setupPendingCreate();
    act(() => result.current.startDuplicate(sourceEvent()));

    let first;
    let second;
    act(() => {
      first = result.current.createEvent({ preventDefault: jest.fn() });
      second = result.current.createEvent({ preventDefault: jest.fn() });
    });

    expect(api.apiCreateEvent).toHaveBeenCalledTimes(1);
    expect(result.current.creating).toBe(true);
    await act(async () => {
      resolveCreate();
      await Promise.all([first, second]);
    });
    expect(result.current.creating).toBe(false);
  });

  it('does not clear a newer draft made from the same source object', async () => {
    const { result, resolveCreate } = setupPendingCreate();
    const source = sourceEvent();

    act(() => result.current.startDuplicate(source));
    const firstSnapshot = result.current.duplicateSource;
    let save;
    act(() => { save = result.current.createEvent({ preventDefault: jest.fn() }); });
    act(() => result.current.startDuplicate(source));
    const newerSnapshot = result.current.duplicateSource;

    expect(newerSnapshot).not.toBe(firstSnapshot);
    await act(async () => {
      resolveCreate();
      await save;
    });
    expect(result.current.duplicateSource).toBe(newerSnapshot);
    expect(result.current.title).toBe('Family dinner');
  });

  it('cancels to pristine fields and demo save never calls the API', async () => {
    const { result, ctx, api } = renderCalendar();

    act(() => result.current.startDuplicate(sourceEvent()));
    act(() => result.current.cancelDuplicate());
    expect(result.current.duplicateSource).toBeNull();
    expect(result.current.title).toBe('');
    expect(result.current.description).toBe('');
    expect(result.current.location).toBe('');
    expect(result.current.startsAt).toBe('2026-08-14T09:00');
    expect(result.current.endsAt).toBe('');
    expect(result.current.allDay).toBe(false);
    expect(result.current.assignedTo).toEqual([]);

    await submitDuplicate(result);
    expect(api.apiCreateEvent).not.toHaveBeenCalled();
    expect(ctx.setEvents).toHaveBeenCalledTimes(1);
  });

  it('clears an active duplicate draft when the family changes', () => {
    const firstContext = setupAppContext();
    const { useApp } = require('../../contexts/AppContext');
    const { useCalendar } = require('../../hooks/useCalendar');
    const { result, rerender } = renderHook(() => useCalendar());

    act(() => result.current.startDuplicate(sourceEvent()));
    expect(result.current.duplicateSource).not.toBeNull();

    useApp.mockReturnValue({ ...firstContext, familyId: '2' });
    rerender();

    expect(result.current.duplicateSource).toBeNull();
    expect(result.current.title).toBe('');
    expect(result.current.assignedTo).toEqual([]);
  });
});

describe('useCalendar week-start preference', () => {
  const { act } = require('@testing-library/react');

  function renderForWeek(weekStart, events = []) {
    const rendered = renderCalendar({ members: [], weekStart, events });
    act(() => rendered.result.current.setSelectedDate(new Date(2026, 5, 10)));
    act(() => rendered.result.current.setCalendarView('week'));
    return rendered;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    window.sessionStorage.clear();
  });

  it.each([
    ['default Monday', {}, 0, false],
    ['Sunday', { weekStart: 'sunday' }, 1, true],
  ])('aligns a Monday-starting month for %s week start', (_label, overrides, dayIndex, leadingEmpty) => {
    const { result } = renderCalendar({ members: [], ...overrides });

    act(() => result.current.setCalendarMonth(new Date(2026, 5, 1)));

    if (leadingEmpty) expect(result.current.monthCells[0].empty).toBe(true);
    expect(result.current.monthCells[dayIndex]).toEqual(expect.objectContaining({ day: 1 }));
  });

  it.each([
    ['monday', new Date(2026, 5, 8)],
    ['sunday', new Date(2026, 5, 7)],
  ])('builds a seven-day %s week with a stable ISO week number', (weekStart, expectedStart) => {
    const { result } = renderForWeek(weekStart);

    expect(result.current.weekInfo.weekStart).toEqual(expectedStart);
    expect(result.current.weekInfo.days).toHaveLength(7);
    expect(result.current.weekInfo.weekNumber).toBe(24);
  });

  it('includes the leading Sunday event only in the Sunday-start displayed week', () => {
    const sundayEvent = { id: 7, title: 'Sunday event', starts_at: '2026-06-07T12:00:00' };
    const monday = renderForWeek('monday', [sundayEvent]);
    expect(monday.result.current.weekInfo.weekEvents).not.toContainEqual(sundayEvent);
    monday.unmount();

    const sunday = renderForWeek('sunday', [sundayEvent]);
    expect(sunday.result.current.weekInfo.weekEvents).toContainEqual(sundayEvent);
  });
});

describe('calendar range and family isolation', () => {
  const { renderHook, act } = require('@testing-library/react');
  const { useApp } = require('../../contexts/AppContext');
  const { useCalendar } = require('../../hooks/useCalendar');
  const api = require('../../lib/api');
  let ctx;
  beforeEach(() => {
    jest.clearAllMocks();
    ctx = { familyId: '1', events: [], setEvents: jest.fn(), setRangeEvents: jest.fn(), setSummary: jest.fn(), members: [], birthdays: [], messages: {}, lang: 'en', weekStart: 'monday', demoMode: false, loadDashboard: jest.fn() };
    useApp.mockImplementation(() => ctx);
    api.apiGetEvents.mockResolvedValue({ ok: true, data: [] });
  });
  it('ignores an older range response after navigating months', async () => {
    let oldResolve;
    api.apiGetEvents.mockImplementationOnce(() => new Promise(resolve => { oldResolve = resolve; }));
    const { result } = renderHook(() => useCalendar());
    await act(async () => { result.current.setCalendarMonth(new Date(2027, 0, 1)); });
    ctx.setRangeEvents.mockClear();
    await act(async () => { oldResolve({ ok: true, data: [{ id: 99 }] }); });
    expect(ctx.setRangeEvents).not.toHaveBeenCalled();
  });
  it('ignores a response after unmounting for a family switch', async () => {
    let oldResolve;
    api.apiGetEvents.mockImplementationOnce(() => new Promise(resolve => { oldResolve = resolve; }));
    const { unmount } = renderHook(() => useCalendar());
    unmount();
    ctx.setRangeEvents.mockClear();
    await act(async () => { oldResolve({ ok: true, data: [{ family_id: 1 }] }); });
    expect(ctx.setRangeEvents).not.toHaveBeenCalled();
  });
  it('does not let a completed save refresh the old family after unmount', async () => {
    let resolveSave;
    api.apiCreateEvent.mockImplementationOnce(() => new Promise(resolve => { resolveSave = resolve; }));
    const { result, unmount } = renderHook(() => useCalendar());
    await act(async () => { result.current.setTitle('Old family'); });
    let pending;
    act(() => { pending = result.current.createEvent({ preventDefault() {} }); });
    unmount();
    api.apiGetEvents.mockClear();
    await act(async () => { resolveSave({ ok: true }); await pending; });
    expect(api.apiGetEvents).not.toHaveBeenCalled();
    expect(ctx.loadDashboard).not.toHaveBeenCalled();
  });
  it('acknowledges a successful create even if the dashboard refresh fails', async () => {
    api.apiCreateEvent.mockResolvedValueOnce({ ok: true, data: { id: 44 } });
    ctx.loadDashboard.mockRejectedValueOnce(new Error('Connection lost after save'));
    const { result } = renderHook(() => useCalendar());
    await act(async () => { result.current.setTitle('Saved once'); });
    await act(async () => {
      expect(await result.current.createEvent({ preventDefault() {} })).toBe(true);
    });
    expect(result.current.title).toBe('');
    expect(api.apiCreateEvent).toHaveBeenCalledTimes(1);
  });
  it('sends clearing values supported by the PATCH contract', async () => {
    const { result } = renderHook(() => useCalendar());
    await act(async () => { result.current.startEdit({ id: 1, starts_at: '2026-05-04T14:00', color: '#123456', description: 'Notes', assigned_to: [1] }); });
    act(() => { result.current.setEditColor(''); result.current.setEditDescription(''); result.current.setEditAssignedTo([]); });
    await act(async () => { await result.current.saveEdit(); });
    expect(api.apiUpdateEvent).toHaveBeenCalledWith(1, expect.objectContaining({ color: '', description: '', assigned_to: [] }));
  });
});

describe('useCalendar remind only me', () => {
  const { act } = require('@testing-library/react');

  function setup() {
    return renderCalendar({
      members: [{ user_id: 7, display_name: 'Max' }, { user_id: 8, display_name: 'Mia' }],
      demoMode: false,
      me: { user_id: 7, display_name: 'Max' },
    }).result;
  }

  const event = (overrides = {}) => ({
    id: 42, title: 'Dentist', starts_at: '2026-05-01T10:00:00', ends_at: null,
    description: '', location: '', all_day: false, recurrence: '', recurrence_end: null,
    assigned_to: null, color: null, category: null, is_recurring: false,
    created_by_user_id: 7, remind_only_creator: false,
    ...overrides,
  });

  beforeEach(() => jest.clearAllMocks());

  it('sends the choice when creating and starts unchecked again afterwards', async () => {
    const result = setup();
    const api = require('../../lib/api');
    expect(result.current.remindOnlyCreator).toBe(false);

    act(() => {
      result.current.setTitle('Dentist');
      result.current.setStartsAt('2026-05-12T16:00');
      result.current.setRemindOnlyCreator(true);
    });
    await act(async () => {
      await result.current.createEvent({ preventDefault: () => {} });
    });

    expect(api.apiCreateEvent).toHaveBeenCalledWith(expect.objectContaining({ remind_only_creator: true }));
    expect(result.current.remindOnlyCreator).toBe(false);
  });

  it('lets the creator change it when editing', async () => {
    const result = setup();
    const api = require('../../lib/api');

    act(() => result.current.startEdit(event()));
    expect(result.current.ownsEditingEvent).toBe(true);
    expect(result.current.editRemindOnlyCreator).toBe(false);
    act(() => result.current.setEditRemindOnlyCreator(true));
    await act(async () => {
      await result.current.saveEdit({ preventDefault: () => {} });
    });

    expect(api.apiUpdateEvent).toHaveBeenCalledWith(42, expect.objectContaining({ remind_only_creator: true }));
  });

  it.each([
    ['when the creator edits something else', { remind_only_creator: true }, true],
    ['of an edit by anyone else', { created_by_user_id: 8, remind_only_creator: true }, false],
  ])('leaves it out %s', async (_label, overrides, owns) => {
    const result = setup();
    const api = require('../../lib/api');

    act(() => result.current.startEdit(event(overrides)));
    expect(result.current.ownsEditingEvent).toBe(owns);
    expect(result.current.editRemindOnlyCreator).toBe(true);
    act(() => result.current.setEditTitle('Dentist (moved)'));
    await act(async () => {
      await result.current.saveEdit({ preventDefault: () => {} });
    });

    expect(api.apiUpdateEvent.mock.calls[0][1]).toEqual(expect.objectContaining({ title: 'Dentist (moved)' }));
    expect(api.apiUpdateEvent.mock.calls[0][1]).not.toHaveProperty('remind_only_creator');
  });

  it('keeps it on a duplicate only when it already meant the person duplicating', () => {
    const result = setup();

    act(() => result.current.startDuplicate(event({ remind_only_creator: true })));
    expect(result.current.remindOnlyCreator).toBe(true);

    act(() => result.current.startDuplicate(event({ created_by_user_id: 8, remind_only_creator: true })));
    expect(result.current.remindOnlyCreator).toBe(false);
  });
});
