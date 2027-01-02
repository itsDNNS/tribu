import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import FamilyHub from '../../components/family/FamilyHub';
import { ActionProviders } from '../test-utils';
import { buildMessages } from '../../lib/i18n';
import { takeHandOff } from '../../lib/handoff';
import { apiGetEvents, apiGetGifts } from '../../lib/api';

let mockApp = {};
let mockRewards = {};
const mockNow = new Date(2026, 8, 28, 14, 30);
const mockEvents = [
  { id: 1, title: 'Schwimmen', starts_at: '2026-09-28T16:00:00', ends_at: '2026-09-28T17:00:00', all_day: false, assigned_to: [3] },
];
const mockGifts = [{ id: 5, status: 'idea', for_user_id: null, for_person_name: 'Opa Karl' }];

jest.mock('../../contexts/AppContext', () => ({ useApp: () => mockApp }));
jest.mock('../../hooks/useCurrentMinute', () => ({ useCurrentMinute: () => mockNow }));
jest.mock('../../hooks/useRewards', () => ({ useRewards: () => mockRewards }));
jest.mock('../../lib/api', () => ({
  apiGetEvents: jest.fn(() => Promise.resolve({ ok: true, data: mockEvents })),
  apiGetGifts: jest.fn(() => Promise.resolve({ ok: true, data: { items: mockGifts } })),
}));

const members = [
  { user_id: 1, display_name: 'Dennis', is_adult: true, color: '#7c5cc4' },
  { user_id: 3, display_name: 'Lena', is_adult: false, color: '#d24d7c' },
];

async function renderHub(overrides = {}, rewards = {}) {
  const setActiveView = jest.fn();
  mockApp = {
    members,
    tasks: [{ id: 9, title: 'Zimmer', status: 'open', assigned_to_user_id: 3, due_date: '2026-09-28T18:00:00' }],
    birthdays: [{ person_name: 'Opa Karl', month: 10, day: 6 }, { person_name: 'Tante Eva', month: 10, day: 1 }],
    activity: [],
    familyId: 7,
    messages: buildMessages('de'),
    lang: 'de',
    timeFormat: '24h',
    isChild: false,
    demoMode: false,
    events: [],
    loadTasks: jest.fn(),
    loadMembers: jest.fn(),
    loadBirthdays: jest.fn(),
    setActiveView,
    ...overrides,
  };
  mockRewards = {
    currency: { name: 'Sterne', icon: 'star' },
    balances: [{ user_id: 3, balance: 6 }, { user_id: 1, balance: 0 }],
    catalog: [{ name: 'Kinoabend', cost: 10, is_active: true }],
    ...rewards,
  };
  const { rerender } = render(<FamilyHub />, { wrapper: ActionProviders });
  await act(async () => {});
  return Object.assign(setActiveView, { rerender });
}

const day = (name) => screen.getByRole('button', { name: `Tag von ${name} ansehen` });
const birthdayList = () => within(screen.getByRole('region', { name: 'Geburtstage' }));
const NOTHING = 'Nichts mehr geplant';

beforeEach(() => {
  takeHandOff('today_member');
  takeHandOff('gifts_focus');
  apiGetEvents.mockImplementation(() => Promise.resolve({ ok: true, data: mockEvents }));
  apiGetGifts.mockImplementation(() => Promise.resolve({ ok: true, data: { items: mockGifts } }));
});

describe('FamilyHub', () => {
  it('shows each person\'s day and opens it filtered in Today', async () => {
    const setActiveView = await renderHub();
    const lena = day('Lena');
    // What the row shows is also what a screen reader says after its name.
    for (const text of ['16:00', 'Schwimmen', 'Heute fällig', 'Zimmer', '6 Sterne', 'Noch 4 bis Kinoabend']) {
      expect(lena).toHaveTextContent(text);
      expect(lena).toHaveAccessibleDescription(expect.stringContaining(text));
    }
    // Points are the children's thing until a grown-up has some.
    expect(day('Dennis')).not.toHaveTextContent('Sterne');
    expect(day('Dennis')).toHaveTextContent(NOTHING);

    fireEvent.click(lena);
    expect(takeHandOff('today_member')).toBe(3);
    expect(setActiveView).toHaveBeenCalledWith('dashboard');
  });

  it.each([
    ['overdue', '2026-09-27T00:00:00', 'Überfällig'],
    ['due today, even once its time has passed', '2026-09-28T09:00:00', 'Heute fällig'],
    ['due later', '2026-09-29T00:00:00', null],
    ['without a date', null, null],
  ])('names a task that is %s only if it concerns today', async (_, due_date, label) => {
    const task = { status: 'open', assigned_to_user_id: 1, due_date };
    await renderHub({ tasks: [{ ...task, id: 1, title: 'Reifen' }, { ...task, id: 2, title: 'Steuer' }] });
    const dennis = day('Dennis');
    if (label) {
      expect(dennis).toHaveTextContent(`${label}Reifenund 1 weitere`);
      expect(dennis).not.toHaveTextContent(NOTHING);
    } else {
      expect(dennis).not.toHaveTextContent(/Reifen|Aufgabe/);
      expect(dennis).toHaveTextContent(NOTHING);
    }
  });

  it('leads to all tasks, also those for later', async () => {
    const setActiveView = await renderHub();
    fireEvent.click(screen.getByRole('button', { name: 'Alle Aufgaben' }));
    expect(setActiveView).toHaveBeenCalledWith('tasks');
  });

  it.each([
    ['events', {}],
    ['tasks', { loadState: { tasks: 'loading' } }],
    ['members', { members: [], loadState: { members: 'loading' } }],
    ['birthdays', { birthdays: [], loadState: { birthdays: 'loading' } }],
    ['rewards', {}, { loading: true, currency: null }],
  ])('shows one placeholder while the %s load', async (what, app, rewards = {}) => {
    if (what === 'events') apiGetEvents.mockReturnValue(new Promise(() => {}));
    await renderHub(app, rewards);
    expect(screen.getAllByRole('status', { name: 'Wird geladen…' })).toHaveLength(1);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText(/Nichts mehr|Keine Geburtstage/)).not.toBeInTheDocument();
  });

  it('stays in place while the rewards load again', async () => {
    const { rerender } = await renderHub();
    mockRewards = { ...mockRewards, loading: true };
    rerender(<FamilyHub />);
    expect(day('Lena')).toHaveTextContent('6 Sterne');
  });

  it.each([
    ['events', {}],
    ['tasks', { loadState: { tasks: 'failed' } }],
    ['members', { members: [], loadState: { members: 'failed' } }],
  ])('claims nothing about the day when the %s failed, and tries again', async (what, app) => {
    if (what === 'events') apiGetEvents.mockResolvedValue({ ok: false, status: 500 });
    await renderHub({ tasks: [], ...app });
    expect(screen.queryByText(NOTHING)).not.toBeInTheDocument();
    if (what !== 'members') expect(day('Dennis')).toBeInTheDocument();
    apiGetEvents.mockResolvedValue({ ok: true, data: mockEvents });
    const today = screen.getByRole('region', { name: 'Heute' });
    await act(async () => { fireEvent.click(within(within(today).getByRole('alert')).getByRole('button')); });
    expect(mockApp.loadTasks).toHaveBeenCalledTimes(what === 'tasks' ? 1 : 0);
    expect(mockApp.loadMembers).toHaveBeenCalledTimes(what === 'members' ? 1 : 0);
    if (what === 'events') expect(day('Lena')).toHaveTextContent('Schwimmen');
  });

  it('does not call the birthdays empty when they failed', async () => {
    await renderHub({ birthdays: [], loadState: { birthdays: 'failed' } });
    expect(screen.queryByText(/Keine Geburtstage/)).not.toBeInTheDocument();
    fireEvent.click(within(birthdayList().getByRole('alert')).getByRole('button'));
    expect(mockApp.loadBirthdays).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['are loading', () => new Promise(() => {}), 0],
    ['failed', () => Promise.reject(new TypeError('Failed to fetch')), 1],
  ])('opens the gifts without guessing their number while they %s', async (_, answer, alerts) => {
    apiGetGifts.mockImplementation(answer);
    await renderHub();
    expect(birthdayList().queryAllByRole('alert')).toHaveLength(alerts);
    fireEvent.click(birthdayList().getByRole('button', { name: /Opa Karl.*Geschenke$/ }));
    expect(takeHandOff('gifts_focus')).toMatchObject({ name: 'Opa Karl', add: false });
    if (!alerts) return;
    apiGetGifts.mockResolvedValue({ ok: true, data: { items: mockGifts } });
    await act(async () => { fireEvent.click(within(birthdayList().getByRole('alert')).getByRole('button')); });
    expect(birthdayList().getByRole('button', { name: /1 Geschenkidee/ })).toBeInTheDocument();
    expect(birthdayList().queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says which part failed, not that the page did', async () => {
    apiGetGifts.mockResolvedValue({ ok: false });
    await renderHub();
    expect(birthdayList().getByRole('alert')).toHaveTextContent('Dieser Bereich konnte nicht vollständig geladen werden.');
    expect(birthdayList().getByText('Opa Karl')).toBeInTheDocument();
  });

  it('never counts gifts of the family before', async () => {
    const { rerender } = await renderHub();
    apiGetGifts.mockReturnValue(new Promise(() => {}));
    mockApp = { ...mockApp, familyId: 8 };
    await act(async () => rerender(<FamilyHub />));
    expect(birthdayList().getByRole('button', { name: /Opa Karl.*Geschenke$/ })).toBeInTheDocument();
  });

  it('links birthdays to their gift ideas', async () => {
    const setActiveView = await renderHub();
    // The whole row is the button; its name tells the rows apart.
    fireEvent.click(birthdayList().getByText('Opa Karl'));
    expect(takeHandOff('gifts_focus')).toMatchObject({ name: 'Opa Karl', add: false });
    expect(setActiveView).toHaveBeenCalledWith('gifts');
    expect(birthdayList().getByRole('button', { name: /^Opa Karl.*6\. Okt\..*in 8 Tagen.*1 Geschenkidee$/ })).toBeInTheDocument();

    fireEvent.click(birthdayList().getByRole('button', { name: /^Tante Eva.*Idee notieren$/ }));
    expect(takeHandOff('gifts_focus')).toMatchObject({ name: 'Tante Eva', date: '2026-10-01', add: true });
  });

  it('takes children to the gifts too, where they see wishes', async () => {
    const setActiveView = await renderHub({ isChild: true });
    fireEvent.click(birthdayList().getByRole('button', { name: /^Opa Karl/ }));
    expect(setActiveView).toHaveBeenCalledWith('gifts');
    expect(takeHandOff('gifts_focus')).toMatchObject({ name: 'Opa Karl', add: false });
  });

  it('leaves the gifts out when the family hides them', async () => {
    await renderHub({ hiddenAreas: ['gifts'] });
    expect(birthdayList().getByText('6. Okt.')).toBeInTheDocument();
    expect(birthdayList().queryByRole('button')).not.toBeInTheDocument();
  });
});
