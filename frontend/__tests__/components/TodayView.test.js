import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import messages from '../../i18n/en.json';
import TodayView from '../../components/today/TodayView';
import { UndoProvider } from '../../contexts/UndoContext';
import { handOff, peekHandOff } from '../../lib/handoff';
import { apiConvertQuickCapture, apiDismissQuickCapture, apiGetEvents, apiGetSetupChecklist, apiListMealPlans, apiListSchoolTimetables, apiUpdateEvent } from '../../lib/api';
import { peekHandoff, takeHandoff } from '../../lib/viewHandoff';

let mockApp = {};
let mockNow = new Date(2026, 8, 30, 10, 0);
const mockToggleTask = jest.fn();
let mockTasks = [];

jest.mock('../../contexts/AppContext', () => ({ useApp: () => mockApp }));
const mockToastError = jest.fn();
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ toasts: [], success: jest.fn(), error: mockToastError, dismiss: jest.fn() }) }));
jest.mock('../../hooks/useCurrentMinute', () => ({ useCurrentMinute: () => mockNow }));
jest.mock('../../hooks/useTasks', () => ({
  useTasks: () => ({ visibleTasks: mockTasks, toggleTask: mockToggleTask }),
}));
jest.mock('../../lib/api', () => ({
  apiGetEvents: jest.fn(() => Promise.resolve({ ok: true, data: [] })),
  apiUpdateEvent: jest.fn(() => Promise.resolve({ ok: true, data: {} })),
  apiListMealPlans: jest.fn(() => Promise.resolve({ ok: true, data: [] })),
  apiListSchoolTimetables: jest.fn(() => Promise.resolve({ ok: true, data: [] })),
  apiGetSetupChecklist: jest.fn(() => Promise.resolve({ ok: false })),
  apiCompleteSetupChecklistStep: jest.fn(),
  apiDismissSetupChecklist: jest.fn(() => Promise.resolve({ ok: true })),
  apiConvertQuickCapture: jest.fn(() => Promise.resolve({ ok: true })),
  apiDismissQuickCapture: jest.fn(() => Promise.resolve({ ok: true })),
}));
let mockRewards = {};
jest.mock('../../hooks/useRewards', () => ({ useRewards: () => mockRewards }));
jest.mock('../../components/RewardsDashboardWidget', () => function RewardsDashboardWidget() {
  return <div data-testid="rewards-widget" />;
});

const members = [
  { user_id: 1, display_name: 'Max Müller' },
  { user_id: 2, display_name: 'Anna' },
  { user_id: 3, display_name: 'Lena' },
];

const events = [
  { id: 1, title: 'Dentist', starts_at: '2026-09-30T08:00:00', ends_at: '2026-09-30T09:00:00', all_day: false, assigned_to: [1] },
  { id: 2, title: 'Football', starts_at: '2026-09-30T15:00:00', ends_at: '2026-09-30T16:30:00', all_day: false, assigned_to: [3] },
  { id: 3, title: 'Yoga', starts_at: '2026-10-01T18:00:00', ends_at: '2026-10-01T19:00:00', all_day: false, assigned_to: [2] },
];

function baseApp(overrides = {}) {
  return {
    summary: { next_events: [], upcoming_birthdays: [{ person_name: 'Grandpa', occurs_on: '2026-10-02', days_until: 2 }] },
    me: { user_id: 1, display_name: 'Max Müller' },
    members,
    events: [],
    shoppingLists: [],
    mealPlans: [],
    activity: [],
    quickCaptureInbox: [],
    familyId: 7,
    families: [{ family_id: 7, family_name: 'Müller' }],
    setActiveView: jest.fn(),
    messages,
    lang: 'en',
    timeFormat: '24h',
    isChild: false,
    isAdmin: false,
    demoMode: false,
    loadQuickCaptureInbox: jest.fn(),
    loadTasks: jest.fn(),
    loadShoppingLists: jest.fn(),
    ...overrides,
  };
}

async function renderToday(overrides = {}, props = {}) {
  mockApp = baseApp(overrides);
  const view = render(<TodayView {...props} />, { wrapper: UndoProvider });
  await waitFor(() => expect(apiGetEvents).toHaveBeenCalled());
  // Wait for the loaded events to render, not only for the request: every
  // load the first renders started, then a macrotask for their updates.
  await act(async () => {
    await Promise.all(apiGetEvents.mock.results.map((result) => result.value));
    await Promise.all(apiListMealPlans.mock.results.map((result) => result.value));
    await Promise.all(apiListSchoolTimetables.mock.results.map((result) => result.value));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return view;
}

function rowTitles(list) {
  return within(list).queryAllByRole('listitem').map((row) => row.textContent);
}

describe('TodayView', () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); };
  });

  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.clear();
    takeHandoff('tribu_shopping_list');
    mockNow = new Date(2026, 8, 30, 10, 0);
    mockTasks = [
      { id: 11, title: 'Sign the letter', status: 'open', due_date: '2026-09-30T00:00:00', due_is_date: true, assigned_to_user_id: 1 },
      { id: 12, title: 'Buy a present', status: 'open', due_date: '2026-09-30T18:00:00', due_is_date: false, assigned_to_user_id: 2 },
      { id: 14, title: 'Tax return', status: 'open', due_date: '2026-09-27T00:00:00', due_is_date: true, assigned_to_user_id: 1 },
    ];
    apiGetEvents.mockImplementation(() => Promise.resolve({ ok: true, data: events }));
    apiListSchoolTimetables.mockImplementation(() => Promise.resolve({ ok: true, data: [] }));
    apiListMealPlans.mockImplementation(() => Promise.resolve({ ok: true, data: [] }));
  });

  it('shows the day in time order with a now marker', async () => {
    await renderToday();
    const day = screen.getByRole('region', { name: 'Today' });
    const rows = rowTitles(within(day).getByRole('list'));
    expect(rows[0]).toContain('Sign the letter');
    expect(rows[1]).toContain('08:00');
    expect(rows[1]).toContain('Dentist');
    expect(rows[2]).toBe('10:00');
    expect(rows[3]).toContain('Football');
    expect(rows[4]).toContain('Buy a present');
    expect(within(day).getByRole('listitem', { name: 'Now 10:00' })).toBeInTheDocument();
    // The week's range is loaded for the timeline.
    const [familyId, start, end] = apiGetEvents.mock.calls[0];
    expect(familyId).toBe(7);
    expect(new Date(start)).toEqual(new Date(2026, 8, 30));
    expect(new Date(end)).toEqual(new Date(2026, 9, 7));
    expect(apiListSchoolTimetables).not.toHaveBeenCalled();
  });

  const chores = [14, 15, 16, 17].map((id) => ({
    id, title: `Chore ${id}`, status: 'open', due_date: '2026-09-27T07:00:00', priority: 'high', recurrence: 'weekly', assigned_to_user_id: 1,
  }));

  it('puts what is overdue first, with its real due date, priority, repetition and person', async () => {
    mockTasks = [...mockTasks.slice(0, 2), chores[0]];
    await renderToday();
    const overdue = screen.getByRole('region', { name: 'Overdue' });
    expect(overdue).toHaveTextContent('Since Sun, 09/27, 07:00');
    expect(overdue).toHaveTextContent('High');
    expect(overdue).toHaveTextContent('Weekly');
    expect(within(overdue).getByText('MM')).toBeInTheDocument();
    const day = screen.getByRole('region', { name: 'Today' });
    expect(overdue.compareDocumentPosition(day)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getAllByText('Chore 14')).toHaveLength(1);
    fireEvent.click(within(overdue).getByRole('checkbox', { name: /Chore 14/ }));
    expect(mockToggleTask).toHaveBeenCalledWith(expect.objectContaining({ id: 14 }));
  });

  it('folds a long overdue list away', async () => {
    mockTasks = chores;
    await renderToday();
    expect(screen.queryByText('Chore 14')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Overdue 4' }));
    expect(screen.getByText('Chore 14')).toBeInTheDocument();
  });

  it('lists tomorrow in rows and the days after it as the week', async () => {
    await renderToday();
    expect(within(screen.getByRole('region', { name: 'Tomorrow, Thursday 10/1' })).getByText('Yoga')).toBeInTheDocument();
    const week = screen.getByRole('region', { name: 'Upcoming days' });
    expect(within(week).queryByText('Yoga')).not.toBeInTheDocument();
    expect(within(week).getByText("Grandpa's birthday")).toBeInTheDocument();
  });

  it.each([
    ['tasks', { loadState: { tasks: 'failed' } }],
    ['events', {}],
    ['meals', {}],
  ])('says so when the %s could not be loaded, and tries again', async (what, overrides) => {
    mockTasks = [];
    const request = what === 'meals' ? apiListMealPlans : apiGetEvents;
    apiGetEvents.mockResolvedValue({ ok: true, data: [] });
    if (what !== 'tasks') request.mockResolvedValue({ ok: false, status: 500 });
    await renderToday(overrides);
    expect(screen.queryByText('Nothing planned for today.')).not.toBeInTheDocument();
    let answer;
    request.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }));
    if (what !== 'tasks') {
      expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText('Nothing planned for today.')).not.toBeInTheDocument();
    }
    // Only the meals load again, so the rest of the day stays.
    if (what === 'meals') expect(screen.getByTestId('rewards-widget')).toBeInTheDocument();
    await act(async () => { answer({ ok: true, data: what === 'meals' ? [] : events }); });
    expect(screen.getByText(what === 'meals' ? 'Nothing planned for today.' : 'Dentist')).toBeInTheDocument();
    expect(mockApp.loadTasks).toHaveBeenCalledTimes(what === 'tasks' ? 1 : 0);
  });

  it.each([
    ['tasks', 'loading', () => Promise.resolve({ ok: false, status: 500 })],
    ['events', 'failed', () => new Promise(() => {})],
  ])('shows one placeholder while the %s load, whatever failed before', async (_, tasks, answer) => {
    mockApp = baseApp({ loadState: { tasks } });
    apiGetEvents.mockImplementation(answer);
    render(<TodayView />, { wrapper: UndoProvider });
    await act(async () => {});
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Today' })).not.toBeInTheDocument();
  });

  it('filters the agenda without extra count badges and keeps the filter when the panel reopens', async () => {
    await renderToday();
    const day = screen.getByRole('region', { name: 'Today' });
    expect(day.querySelector('.task-group-count')).toBeNull();
    const count = () => day.querySelectorAll('.today-row').length;
    expect(count()).toBe(4);
    const toggle = screen.getByRole('button', { name: 'Upcoming days, Rewards' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('rewards-widget')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Lena/ }));
    expect(count()).toBe(1);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('rewards-widget')).toBeVisible();
    expect(count()).toBe(1);
  });

  it('does not offer an empty side panel when rewards are hidden', async () => {
    await renderToday({ hiddenAreas: ['rewards'], summary: {} });
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(document.querySelector('[aria-controls="today-side"]')).toBeNull();
  });

  it('filters the whole view by person', async () => {
    await renderToday();
    fireEvent.click(screen.getByRole('button', { name: /Lena/ }));
    const day = screen.getByRole('region', { name: 'Today' });
    expect(within(day).getByText('Football')).toBeInTheDocument();
    expect(within(day).queryByText('Dentist')).not.toBeInTheDocument();
    expect(within(day).queryByText('Sign the letter')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Overdue' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Upcoming days' })).toHaveTextContent("Grandpa's birthday");
  });

  it('opens on the person chosen in the family hub', async () => {
    handOff('today_member', 3);
    await renderToday();
    expect(screen.getByRole('button', { name: /Lena/ })).toHaveAttribute('aria-pressed', 'true');
    const day = screen.getByRole('region', { name: 'Today' });
    expect(within(day).queryByText('Dentist')).not.toBeInTheDocument();
    expect(peekHandOff('today_member')).toBeUndefined();
  });

  it('completes tasks through the undoable task flow', async () => {
    await renderToday();
    fireEvent.click(screen.getByRole('checkbox', { name: /Buy a present/ }));
    expect(mockToggleTask).toHaveBeenCalledWith(expect.objectContaining({ id: 12 }));
  });

  it('finishes a task with a swipe to the right', async () => {
    window.PointerEvent = window.PointerEvent || MouseEvent;
    await renderToday();
    const title = screen.getByRole('button', { name: /Buy a present/ });
    fireEvent.pointerDown(title, { clientX: 100, clientY: 10, button: 0 });
    fireEvent.pointerMove(title, { clientX: 150, clientY: 10 });
    fireEvent.pointerMove(title, { clientX: 200, clientY: 10 });
    fireEvent.pointerUp(title, { clientX: 200, clientY: 10 });
    fireEvent.click(title);
    expect(mockToggleTask).toHaveBeenCalledWith(expect.objectContaining({ id: 12 }));
    // The click that ends the swipe does not open the task list.
    expect(mockApp.setActiveView).not.toHaveBeenCalled();
  });

  describe('for children', () => {
    const child = { isChild: true, me: { user_id: 2, display_name: 'Anna' } };
    beforeEach(() => {
      mockRewards = {
        loading: false,
        currency: { name: 'Stars', icon: 'star' },
        myBalance: { balance: 6 },
        catalog: [{ id: 1, name: 'Cinema', cost: 10, is_active: true }, { id: 2, name: 'Ice cream', cost: 4, is_active: true }],
      };
      mockTasks = mockTasks.map((task) => (task.id === 12 ? { ...task, token_reward_amount: 2, token_require_confirmation: false } : task));
    });

    const schoolPlan = (lessons, overrides = {}) => ({
      id: 1,
      family_id: 7,
      assigned_member_user_ids: [2],
      include_saturday: false,
      periods: [
        { position: 1, start_time: '08:00:00', end_time: '08:45:00', kind: 'lesson' },
        { position: 2, start_time: '08:45:00', end_time: '09:00:00', kind: 'break', break_label: 'Recess' },
        { position: 3, start_time: '09:50:00', end_time: '10:35:00', kind: 'lesson' },
      ],
      lessons,
      ...overrides,
    });

    it.each([
      ['loading', 'status', 'Loading…'],
      ['failed', 'alert', undefined],
    ])('say that tasks are %s, on a free day, beside events and on a school day', async (tasks, role, name) => {
      mockTasks = [];
      const school = [schoolPlan([{ weekday: 3, period_position: 3, subject: 'Art' }])];
      for (const [assigned_to, plans] of [[[3], []], [[2], []], [[3], school]]) {
        apiGetEvents.mockResolvedValue({ ok: true, data: [{ ...events[0], assigned_to }] });
        apiListSchoolTimetables.mockResolvedValue({ ok: true, data: plans });
        const { unmount } = await renderToday({ ...child, loadState: { tasks } });
        expect(within(screen.getByRole('region', { name: 'Your day' })).getByRole(role, { name })).toBeInTheDocument();
        expect(document.querySelector('.kids-empty')).toBeNull();
        expect(Boolean(screen.queryByText('Dentist'))).toBe(tasks === 'failed' && assigned_to[0] === 2);
        unmount();
      }
    });

    it('shows only their own day, their stars and the next reward', async () => {
      await renderToday(child);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Hi Anna!');
      const day = screen.getByRole('region', { name: 'Your day' });
      expect(within(day).getByText('Buy a present')).toBeInTheDocument();
      for (const other of ['Sign the letter', 'Dentist', 'Football']) {
        expect(screen.queryByText(other)).not.toBeInTheDocument();
      }
      expect(screen.queryByRole('group', { name: messages['module.today.filter'] })).not.toBeInTheDocument();
      expect(screen.getByText('6')).toBeInTheDocument();
      expect(screen.getByText('4 more for Cinema')).toBeInTheDocument();
      expect(apiListMealPlans).not.toHaveBeenCalled();
      expect(screen.getByRole('progressbar', { name: 'Cinema' })).toHaveAttribute('aria-valuenow', '6');
      expect(screen.queryByRole('region', { name: /School/ })).not.toBeInTheDocument();
    });

    it("shows a missed routine as today's, without calling it overdue", async () => {
      mockTasks = [{ ...chores[0], assigned_to_user_id: 2 }];
      await renderToday(child);
      expect(within(screen.getByRole('region', { name: 'Your day' })).getByText('Chore 14')).toBeInTheDocument();
      expect(screen.queryByText(/Overdue|Since|Still/)).not.toBeInTheDocument();
    });

    function showCompletedTask(rerender) {
      expect(screen.queryByText('Well done!')).not.toBeInTheDocument();
      mockTasks = mockTasks.map((task) => task.id === 12 ? { ...task, status: 'done' } : task);
      rerender(<TodayView />);
    }

    it('cheers when a task is done and names the stars it earns', async () => {
      const { rerender } = await renderToday(child);
      fireEvent.click(screen.getByRole('checkbox', { name: /Buy a present/ }));
      expect(mockToggleTask).toHaveBeenCalledWith(expect.objectContaining({ id: 12 }));
      showCompletedTask(rerender);
      expect(screen.getByText('Well done!')).toBeInTheDocument();
      expect(screen.getByText('+2 Stars')).toBeInTheDocument();
    });

    it('finishes a task with a swipe to the right', async () => {
      window.PointerEvent = window.PointerEvent || MouseEvent;
      const { rerender } = await renderToday(child);
      const title = screen.getByText('Buy a present');
      fireEvent.pointerDown(title, { clientX: 100, clientY: 10, button: 0 });
      fireEvent.pointerMove(title, { clientX: 150, clientY: 10 });
      fireEvent.pointerMove(title, { clientX: 200, clientY: 10 });
      fireEvent.pointerUp(title, { clientX: 200, clientY: 10 });
      expect(mockToggleTask).toHaveBeenCalledWith(expect.objectContaining({ id: 12 }));
      showCompletedTask(rerender);
      expect(screen.getByText('Well done!')).toBeInTheDocument();
    });

    it('offers to suggest something', async () => {
      const onOpenCapture = jest.fn();
      await renderToday(child, { onOpenCapture });
      fireEvent.click(screen.getByRole('button', { name: 'Suggest something' }));
      expect(onOpenCapture).toHaveBeenCalled();
    });

    it('leaves the stars out when the family hides rewards', async () => {
      await renderToday({ ...child, hiddenAreas: ['rewards'] });
      expect(screen.queryByText('4 more for Cinema')).not.toBeInTheDocument();
    });

    it('shows own lessons chronologically, read-only, filtering breaks and foreign plans', async () => {
      mockTasks = [];
      apiGetEvents.mockResolvedValue({ ok: true, data: [] });
      apiListSchoolTimetables.mockResolvedValue({
        ok: true,
        data: [
          schoolPlan([{ weekday: 3, period_position: 1, subject: 'Math' }, { weekday: 3, period_position: 3, subject: 'Art' }]),
          schoolPlan([{ weekday: 3, period_position: 1, subject: 'Flute' }], {
            id: 2,
            periods: [{ position: 1, start_time: '09:00:00', end_time: '09:45:00', kind: 'lesson' }],
          }),
          schoolPlan([{ weekday: 3, period_position: 1, subject: 'Sibling' }], { id: 3, assigned_member_user_ids: [3] }),
          schoolPlan([{ weekday: 3, period_position: 1, subject: 'OtherFamily' }], { id: 4, family_id: 9 }),
        ],
      });
      await renderToday(child);
      expect(screen.queryByRole('region', { name: 'Your day' })).not.toBeInTheDocument();
      const school = screen.getByRole('region', { name: 'School today' });
      expect(screen.getAllByText('Wednesday, September 30')).toHaveLength(1);
      expect(rowTitles(within(school).getByRole('list'))).toEqual(['08:00Math', '09:00Flute', '09:50Art']);
      expect(within(school).getAllByRole('listitem')[2]).toHaveClass('is-now');
      expect(within(school).queryByText(/Recess|Sibling|OtherFamily/)).not.toBeInTheDocument();
      expect(within(school).queryAllByRole('button')).toHaveLength(0);
    });

    it('shows tomorrow after lessons end and hides when the area is hidden', async () => {
      mockNow = new Date(2026, 8, 30, 15, 0);
      apiListSchoolTimetables.mockResolvedValue({
        ok: true,
        data: [schoolPlan([{ weekday: 3, period_position: 1, subject: 'Math' }, { weekday: 4, period_position: 1, subject: 'Music' }])],
      });
      const first = await renderToday(child);
      const school = screen.getByRole('region', { name: 'School tomorrow Thursday, October 1' });
      expect(rowTitles(within(school).getByRole('list'))).toEqual(['08:00Music']);
      first.unmount();

      apiListSchoolTimetables.mockClear();
      await renderToday({ ...child, hiddenAreas: ['school_timetables'] });
      expect(apiListSchoolTimetables).not.toHaveBeenCalled();
      expect(screen.queryByRole('region', { name: /School/ })).not.toBeInTheDocument();
    });

    it('clears stale lessons on account or family switch even with a pending response', async () => {
      let resolvePending;
      apiListSchoolTimetables
        .mockResolvedValueOnce({ ok: true, data: [schoolPlan([{ weekday: 3, period_position: 1, subject: 'Math' }])] })
        .mockImplementationOnce(() => new Promise((resolve) => { resolvePending = resolve; }))
        .mockResolvedValueOnce({ ok: true, data: [schoolPlan([{ weekday: 3, period_position: 1, subject: 'Geo' }], { family_id: 8 })] });

      const { rerender } = await renderToday(child);
      expect(screen.getByRole('region', { name: 'School timetable Wednesday, October 7' })).toHaveTextContent('Math');

      mockApp = baseApp({ ...child, me: { user_id: 3, display_name: 'Lena' } });
      rerender(<TodayView />);
      expect(screen.queryByText('Math')).not.toBeInTheDocument();

      mockApp = baseApp({ ...child, familyId: 8 });
      rerender(<TodayView />);
      await waitFor(() => expect(screen.getByText('Geo')).toBeInTheDocument());

      await act(async () => {
        resolvePending({ ok: true, data: [schoolPlan([{ weekday: 3, period_position: 1, subject: 'Stale' }], { assigned_member_user_ids: [3] })] });
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(screen.queryByText('Stale')).not.toBeInTheDocument();
      expect(screen.getByText('Geo')).toBeInTheDocument();
    });
  });

  it('offers an empty day one action', async () => {
    mockTasks = [];
    apiGetEvents.mockImplementation(() => Promise.resolve({ ok: true, data: [] }));
    const onOpenCapture = jest.fn();
    await renderToday({}, { onOpenCapture });
    expect(screen.getByText('Nothing planned for today.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add something' }));
    expect(onOpenCapture).toHaveBeenCalled();
  });

  it('suggests shopping in the afternoon and starts shopping mode', async () => {
    const shoppingLists = [{ id: 1, item_count: 5, checked_count: 1 }];
    const { unmount } = await renderToday({ shoppingLists });
    expect(screen.queryByRole('button', { name: 'Start shopping' })).not.toBeInTheDocument();
    // The list itself is one tap away at any time.
    sessionStorage.setItem('tribu_shopping_trip', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Shopping 4' }));
    expect(sessionStorage.getItem('tribu_shopping_trip')).toBeNull();
    expect(mockApp.setActiveView).toHaveBeenCalledWith('shopping');
    unmount();

    mockNow = new Date(2026, 8, 30, 16, 0);
    await renderToday({ shoppingLists });
    fireEvent.click(screen.getByRole('button', { name: 'Start shopping' }));
    expect(sessionStorage.getItem('tribu_shopping_trip')).toBe('1');
    expect(mockApp.setActiveView).toHaveBeenCalledWith('shopping');
  });

  it('shows the setup checklist as a hint that opens', async () => {
    apiGetSetupChecklist.mockImplementation(() => Promise.resolve({
      ok: true,
      data: {
        dismissed: false,
        show_on_dashboard: true,
        completed_count: 1,
        total_count: 2,
        steps: [
          { key: 'members', completed: true },
          { key: 'calendar', completed: false, target_view: 'calendar' },
        ],
      },
    }));
    await renderToday({ isAdmin: true });
    const hint = await screen.findByText('Setup: 1 of 2 done');
    fireEvent.click(within(hint.closest('section')).getByRole('button', { name: /Continue/ }));
    fireEvent.click(screen.getByRole('button', { name: messages['module.dashboard.setup_step_calendar_cta'] }));
    expect(mockApp.setActiveView).toHaveBeenCalledWith('calendar');
  });

  it('waits for the answer before it offers the setup', async () => {
    let answer;
    apiGetSetupChecklist.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await renderToday({ isAdmin: true });
    expect(screen.queryByText(/^Setup:/)).toBeNull();
    // An older backend without a checklist: worked out from what is there.
    await act(async () => answer({ ok: false }));
    expect(screen.getByText(/^Setup:/)).toBeInTheDocument();
  });

  it('turns open quick notes into tasks', async () => {
    await renderToday({ quickCaptureInbox: [{ id: 5, text: 'Call the plumber', status: 'open' }] });
    fireEvent.click(screen.getByRole('button', { name: /^Notes/ }));
    fireEvent.click(screen.getByRole('button', { name: messages['module.dashboard.quick_capture_to_task'] }));
    await waitFor(() => expect(apiConvertQuickCapture).toHaveBeenCalledWith(5, { destination: 'task' }));
    await waitFor(() => expect(mockApp.loadQuickCaptureInbox).toHaveBeenCalledWith(7));
  });

  it('moves quick notes in the demo without calling the server', async () => {
    const note = { id: 5, text: 'New shoes', status: 'open' };
    const list = { id: 1, name: 'Shop', items: [], item_count: 0, checked_count: 0 };
    const setters = { setTasks: jest.fn(), setShoppingLists: jest.fn(), setQuickCaptureInbox: jest.fn() };
    mockApp = baseApp({ demoMode: true, quickCaptureInbox: [note], shoppingLists: [list], ...setters });
    render(<TodayView />, { wrapper: UndoProvider });
    fireEvent.click(screen.getByRole('button', { name: 'Notes 1' }));
    for (const name of ['Task', 'Shopping', 'Dismiss']) {
      await act(async () => { fireEvent.click(within(screen.getByRole('region', { name: 'Notes' })).getByRole('button', { name })); });
    }
    // The dismissal waits for its undo window.
    expect(setters.setQuickCaptureInbox).toHaveBeenCalledTimes(2);
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(setters.setTasks.mock.calls[0][0]([])).toEqual([expect.objectContaining({ title: 'New shoes', status: 'open' })]);
    expect(setters.setShoppingLists.mock.calls[0][0]([list])).toEqual([
      expect.objectContaining({ item_count: 1, items: [expect.objectContaining({ name: 'New shoes', checked: false })] }),
    ]);
    // Without a list there is a new one, as on the server.
    expect(setters.setShoppingLists.mock.calls[0][0]([])).toEqual([
      expect.objectContaining({ name: 'Shopping', item_count: 1, items: [expect.objectContaining({ name: 'New shoes' })] }),
    ]);
    expect(setters.setQuickCaptureInbox).toHaveBeenCalledTimes(3);
    expect(setters.setQuickCaptureInbox.mock.calls[2][0]([note])).toEqual([]);
    expect(apiConvertQuickCapture).not.toHaveBeenCalled();
    expect(apiDismissQuickCapture).not.toHaveBeenCalled();
  });

  it('counts every open note, closes with the last and stays closed when new ones come', async () => {
    const note = { id: 5, text: 'Call the plumber', status: 'open' };
    const view = await renderToday({ quickCaptureInbox: [note], quickCaptureTotal: 73 });
    const button = screen.getByRole('button', { name: 'Notes 73' });
    expect(button).not.toHaveAttribute('aria-controls');
    fireEvent.click(button);
    expect(document.getElementById(button.getAttribute('aria-controls'))).toHaveTextContent('Call the plumber');
    mockApp = baseApp();
    view.rerender(<TodayView />);
    expect(button).toBeDisabled();
    expect(button).not.toHaveAttribute('aria-controls');
    mockApp = baseApp({ quickCaptureInbox: [note] });
    view.rerender(<TodayView />);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(screen.getByRole('region', { name: 'Notes' })).toBeInTheDocument();
  });

  it('says on the button that the notes could not be loaded, and tries again', async () => {
    const view = await renderToday({ loadState: { quickCaptureInbox: 'failed' } });
    const button = screen.getByRole('button', { name: 'Notes Something went wrong' });
    fireEvent.click(button);
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    fireEvent.click(within(within(panel).getByRole('alert')).getByRole('button', { name: 'Try again' }));
    expect(mockApp.loadQuickCaptureInbox).toHaveBeenCalledWith(7);
    mockApp = baseApp({ loadState: { quickCaptureInbox: 'loading' } });
    view.rerender(<TodayView />);
    expect(within(panel).getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(panel).not.toBeInTheDocument();
  });

  it('names the people of a row', async () => {
    await renderToday();
    expect(within(screen.getByRole('region', { name: 'Today' })).getByRole('img', { name: 'Lena' })).toBeInTheDocument();
  });

  it('keeps a note and says so when moving it fails', async () => {
    apiConvertQuickCapture.mockResolvedValueOnce({ ok: false, status: 500 });
    await renderToday({ quickCaptureInbox: [{ id: 5, text: 'Call the plumber', status: 'open' }] });
    fireEvent.click(screen.getByRole('button', { name: 'Notes 1' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Task' })); });
    expect(mockToastError).toHaveBeenCalledWith('Not saved: Call the plumber. Everything is as it was before.', null, {});
    expect(mockApp.loadQuickCaptureInbox).not.toHaveBeenCalled();
  });

  it("names the child behind a suggestion", async () => {
    await renderToday({ quickCaptureInbox: [
      { id: 6, text: 'Pizza on Friday', status: 'open', suggested_by_user_id: 3 },
      { id: 5, text: 'Call the plumber', status: 'open', suggested_by_user_id: null },
    ] });
    fireEvent.click(screen.getByRole('button', { name: /^Notes/ }));
    expect(screen.getByText('Suggestion from Lena')).toBeInTheDocument();
    expect(screen.getAllByText(/^Suggestion from/)).toHaveLength(1);
  });

  it('tells who else is out shopping, at any hour', async () => {
    mockNow = new Date(2026, 8, 30, 9, 0);
    await renderToday({
      shoppingLists: [
        { id: 1, name: 'Wochenmarkt', item_count: 1, checked_count: 0 },
        { id: 5, name: 'Supermarkt', item_count: 3, checked_count: 0, shopper: { user_id: 2, display_name: 'Anna', since: '2026-09-30T08:50:00' } },
      ],
    });
    const hint = screen.getByRole('region', { name: messages['module.shopping.name'] });
    expect(hint).toHaveTextContent('Anna is shopping right now · Supermarkt');
    fireEvent.click(within(hint).getByRole('button', { name: 'See the list' }));
    expect(peekHandoff('tribu_shopping_list')).toBe('5');
    expect(sessionStorage.getItem('tribu_shopping_trip')).toBeNull();
    expect(mockApp.setActiveView).toHaveBeenCalledWith('shopping');
  });

  it('refreshes shopping lists on open, tab return and active-shopper minute ticks', async () => {
    mockNow = new Date(2026, 8, 30, 9, 0);
    const loadShoppingLists = jest.fn();
    const { rerender } = await renderToday({ loadShoppingLists, shoppingLists: [{ id: 1, name: 'Wochenmarkt' }] });
    expect(loadShoppingLists).toHaveBeenCalledTimes(1);

    mockNow = new Date(2026, 8, 30, 9, 1);
    rerender(<TodayView />);
    expect(loadShoppingLists).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    try {
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      mockApp = { ...mockApp, shoppingLists: [{ id: 5, name: 'Supermarkt', shopper: { user_id: 2, display_name: 'Anna' } }] };
      mockNow = new Date(2026, 8, 30, 9, 2);
      rerender(<TodayView />);
      expect(loadShoppingLists).toHaveBeenCalledTimes(1);

      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(loadShoppingLists).toHaveBeenCalledTimes(2);

      mockNow = new Date(2026, 8, 30, 9, 3);
      rerender(<TodayView />);
      expect(loadShoppingLists).toHaveBeenCalledTimes(3);
    } finally {
      delete document.visibilityState;
    }

    mockApp = baseApp({ demoMode: true, loadShoppingLists: jest.fn() });
    render(<TodayView />, { wrapper: UndoProvider });
    expect(mockApp.loadShoppingLists).not.toHaveBeenCalled();
  });

  it('names the page and gives the date', async () => {
    await renderToday();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Today$/);
    expect(screen.getByRole('heading', { name: 'Agenda' })).toBeVisible();
    expect(screen.getByText('Wednesday, September 30')).toBeInTheDocument();
  });
  it('opens an event\'s details over Today, then the calendar', async () => {
    await renderToday();
    fireEvent.click(screen.getByRole('button', { name: /^Football/ }));
    const dialog = screen.getByRole('dialog', { name: 'Event' });
    expect(dialog).toHaveTextContent('Football');
    expect(dialog).toHaveTextContent('Lena');
    expect(within(dialog).queryByRole('group', { name: messages['module.calendar.assign_to'] })).not.toBeInTheDocument();
    expect(mockApp.setActiveView).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Show in calendar' }));
    expect(mockApp.setActiveView).toHaveBeenCalledWith('calendar');
    expect(new Date(peekHandoff('tribu_calendar_focus')).getHours()).toBe(15);
  });

  it('lets adults change and clear assignment on a feed event over Today', async () => {
    const feedEvent = {
      id: 4, title: 'School assembly', starts_at: '2026-09-30T11:00:00', ends_at: '2026-09-30T12:00:00',
      all_day: false, assigned_to: [3], source_type: 'subscription', source_name: 'School',
    };
    apiGetEvents.mockImplementation(() => Promise.resolve({ ok: true, data: [feedEvent] }));
    const loadDashboard = jest.fn();
    const setEvents = jest.fn();
    await renderToday({ loadDashboard, setEvents });
    fireEvent.click(screen.getByRole('button', { name: /^School assembly/ }));
    const dialog = within(screen.getByRole('dialog', { name: 'Event' }));
    expect(dialog.getByText(messages['module.calendar.source_readonly_hint'])).toBeVisible();
    const group = dialog.getByRole('group', { name: messages['module.calendar.assign_to'] });
    const save = dialog.getByRole('button', { name: 'Save', exact: true });

    fireEvent.click(within(group).getByRole('button', { name: 'Anna', exact: true }));
    await act(async () => { fireEvent.click(save); });
    expect(apiUpdateEvent).toHaveBeenLastCalledWith(4, { assigned_to: [3, 2] });
    expect(save).toBeDisabled();
    expect(setEvents).toHaveBeenCalled();
    expect(loadDashboard).toHaveBeenCalled();

    fireEvent.click(within(group).getByRole('button', { name: 'Anna', exact: true }));
    fireEvent.click(within(group).getByRole('button', { name: 'Lena', exact: true }));
    await act(async () => { fireEvent.click(save); });
    expect(apiUpdateEvent).toHaveBeenLastCalledWith(4, { assigned_to: [] });
    expect(save).toBeDisabled();
  });

  it('colors event dots with explicit color first, then member color, then default', async () => {
    apiGetEvents.mockImplementation(() => Promise.resolve({
      ok: true,
      data: [
        { ...events[0], color: '#759c5d' },
        events[1],
        { id: 4, title: 'Holiday', starts_at: '2026-09-30T12:00:00', ends_at: '2026-09-30T13:00:00', all_day: false, assigned_to: [] },
      ],
    }));
    await renderToday();
    const dotFor = (name) => screen.getByRole('button', { name }).closest('.today-row').querySelector('.today-row-dot');
    expect(dotFor(/^Dentist/).style.getPropertyValue('--event-color')).toBe('#759c5d');
    expect(dotFor(/^Football/).style.getPropertyValue('--event-color')).toBe('var(--member-8)');
    expect(dotFor(/^Holiday/).style.getPropertyValue('--event-color')).toBe('#79529e');
  });
});
