import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import NotificationCenter from '../../components/NotificationCenter';
import AppHeader from '../../components/shell/AppHeader';
import { AppProvider, useApp } from '../../contexts/AppContext';
import { ToastProvider } from '../../contexts/ToastContext';
import { useCalendar } from '../../hooks/useCalendar';
import * as api from '../../lib/api';
import { useUndo } from '../../contexts/UndoContext';
import { ActionProviders } from '../test-utils';

jest.mock('../../lib/api');

function Probe() {
  const { events, members, contacts, birthdays, tasks, shoppingLists, summary, activity, quickCaptureInbox, loading, loggedIn, familyId, isMobile, isAdmin, isChild, theme, setTheme, weekStart, setWeekStart, switchFamily } = useApp();
  return (
    <div>
      <output data-testid="household-data">{JSON.stringify({ events, members, contacts, birthdays, tasks, shoppingLists, summary, activity, quickCaptureInbox })}</output>
      <span data-testid="loading">{loading ? 'loading' : 'ready'}</span>
      <span data-testid="logged-in">{loggedIn ? 'yes' : 'no'}</span>
      <span data-testid="family-id">{familyId}</span>
      <span data-testid="is-mobile">{isMobile ? 'mobile' : 'desktop'}</span>
      <span data-testid="family-role">{isAdmin ? 'admin' : isChild ? 'child' : 'member'}</span>
      <span data-testid="theme">{theme}</span>
      <span data-testid="week-start">{weekStart}</span>
      <button type="button" onClick={() => setTheme('dark')}>Switch dark theme</button>
      <button type="button" onClick={() => setWeekStart('sunday')}>Start weeks on Sunday</button>
      <button type="button" onClick={() => switchFamily('8')}>Switch family</button>
    </div>
  );
}

function NotifProbe() {
  const { notifications, unreadCount, loadNotifications, loading } = useApp();
  return (
    <div>
      <span data-testid="loading">{loading ? 'loading' : 'ready'}</span>
      <span data-testid="notif-ids">{notifications.map((n) => n.id).join(',')}</span>
      <span data-testid="unread">{unreadCount}</span>
      <button type="button" onClick={() => loadNotifications()}>Reload notifications</button>
    </div>
  );
}

function CalendarLoader() {
  useCalendar();
  return null;
}

describe('AppProvider bootstrap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');

    api.apiGetMe.mockResolvedValue({
      ok: true,
      data: {
        id: 1,
        email: 'tester@example.com',
        display_name: 'Tester',
        profile_image: '',
        has_completed_onboarding: true,
        must_change_password: false,
      },
    });
    api.apiGetMyFamilies.mockResolvedValue({
      ok: true,
      data: [
        { family_id: 7, family_name: 'Test Family', role: 'admin', is_adult: true },
        { family_id: 8, family_name: 'Child Family', role: 'member', is_adult: false },
      ],
    });
    api.apiGetDashboard.mockResolvedValue({ ok: true, data: { next_events: [], upcoming_birthdays: [] } });
    api.apiGetEvents.mockResolvedValue({ ok: true, data: [] });
    api.apiGetMembers.mockResolvedValue({ ok: true, data: [] });
    api.apiGetContacts.mockResolvedValue({ ok: true, data: [] });
    api.apiGetBirthdays.mockResolvedValue({ ok: true, data: [] });
    api.apiGetTasks.mockResolvedValue({ ok: true, data: [] });
    api.apiGetShoppingLists.mockResolvedValue({ ok: true, data: [] });
    api.apiGetActivity.mockResolvedValue({ ok: true, data: { items: [] } });
    api.apiGetQuickCaptureInbox.mockResolvedValue({ ok: true, data: { items: [] } });
    api.apiGetNavOrder.mockResolvedValue({ ok: true, data: { nav_order: ['dashboard'] } });
    api.apiGetTimeFormat.mockResolvedValue({ ok: true, data: { time_format: '24h' } });
    api.apiGetUnreadCount.mockResolvedValue({ ok: true, data: { count: 0 } });
    api.apiGetNotifications.mockResolvedValue({ ok: true, data: [] });
    api.connectNotificationStream.mockReturnValue({ close: jest.fn() });
  });

  test('follows the 768px CSS breakpoint even when innerWidth is stale after folding', async () => {
    const listeners = [];
    const mobileQuery = { matches: true, addEventListener: (_type, fn) => listeners.push(fn), removeEventListener: jest.fn() };
    const original = window.matchMedia;
    window.matchMedia = jest.fn((media) => (media === '(max-width: 768px)' ? mobileQuery : { matches: false }));
    // Unfolding an iPhone Duo: the shell CSS is already wide while innerWidth still reports the cover display.
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 382 });
    try {
      render(<AppProvider><Probe /></AppProvider>);
      await waitFor(() => expect(screen.getByTestId('is-mobile')).toHaveTextContent('mobile'));
      mobileQuery.matches = false;
      act(() => listeners.forEach((fn) => fn()));
      await waitFor(() => expect(screen.getByTestId('is-mobile')).toHaveTextContent('desktop'));
    } finally {
      window.matchMedia = original;
    }
  });

  test('tells apart lists that are loading, failed or empty, and recovers on a retry', async () => {
    function LoadProbe() {
      const { loadState, loadTasks } = useApp();
      return <button type="button" onClick={() => loadTasks()}>{JSON.stringify(loadState)}</button>;
    }
    let answerLists;
    api.apiGetShoppingLists.mockReturnValue(new Promise((resolve) => { answerLists = resolve; }));
    api.apiGetTasks.mockResolvedValue({ ok: false, status: 500, data: null });
    api.apiGetQuickCaptureInbox.mockRejectedValue(new TypeError('Failed to fetch'));
    api.apiGetContacts.mockResolvedValue({ ok: false, status: 500 });
    render(<AppProvider><LoadProbe /></AppProvider>);
    const probe = await screen.findByRole('button', { name: /"tasks":"failed"/ });
    await waitFor(() => expect(JSON.parse(probe.textContent)).toEqual({ notifications: 'loading', members: 'ready', birthdays: 'ready', tasks: 'failed', shoppingLists: 'loading', quickCaptureInbox: 'failed', contacts: 'failed', activity: 'ready' }));

    await act(async () => { answerLists({ ok: true, data: [] }); });
    let answerTasks;
    api.apiGetTasks.mockReturnValue(new Promise((resolve) => { answerTasks = resolve; }));
    fireEvent.click(probe);
    await waitFor(() => expect(JSON.parse(probe.textContent)).toMatchObject({ tasks: 'loading', shoppingLists: 'ready' }));
    await act(async () => { answerTasks({ ok: true, data: [] }); });
    expect(JSON.parse(probe.textContent)).toMatchObject({ tasks: 'ready', shoppingLists: 'ready' });

    // A later failure keeps what is there instead of hiding it.
    api.apiGetTasks.mockResolvedValue({ ok: false, status: 500, data: null });
    await act(async () => { fireEvent.click(probe); });
    expect(JSON.parse(probe.textContent)).toMatchObject({ tasks: 'ready' });
  });

  test('applies dark theme through data-theme without exposing a generated ui object', async () => {
    render(
      <AppProvider>
        <Probe />
      </AppProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('theme')).toHaveTextContent('system'));
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');

    fireEvent.click(screen.getByRole('button', { name: 'Switch dark theme' }));

    await waitFor(() => expect(screen.getByTestId('theme')).toHaveTextContent('dark'));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(document.documentElement).toHaveAttribute('data-scheme', 'dark');
    expect(window.localStorage.getItem('tribu_theme')).toBe('dark');
  });

  test('picking a theme sets its family, and Match device follows that family', async () => {
    const query = { matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() };
    const original = window.matchMedia;
    window.matchMedia = jest.fn(() => query);
    function Picker() {
      const { setTheme } = useApp();
      return (
        <>
          <button type="button" onClick={() => setTheme('garden')}>Pick Garden</button>
          <button type="button" onClick={() => setTheme('system')}>Match device</button>
        </>
      );
    }
    try {
      render(<AppProvider><Probe /><Picker /></AppProvider>);
      fireEvent.click(screen.getByRole('button', { name: 'Pick Garden' }));
      await waitFor(() => expect(document.documentElement).toHaveAttribute('data-theme', 'garden'));
      expect(window.localStorage.getItem('tribu_theme_dark')).toBe('garden-night');
      fireEvent.click(screen.getByRole('button', { name: 'Match device' }));
      await waitFor(() => expect(document.documentElement).toHaveAttribute('data-theme', 'garden-night'));
      expect(document.documentElement).toHaveAttribute('data-scheme', 'dark');
    } finally {
      window.matchMedia = original;
    }
  });

  test('marks every theme as a light or dark scheme, and forgets themes that no longer exist', async () => {
    window.localStorage.setItem('tribu_theme', 'hearth');
    const { unmount } = render(<AppProvider><Probe /></AppProvider>);
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-theme', 'hearth'));
    expect(document.documentElement).toHaveAttribute('data-scheme', 'dark');
    unmount();

    window.localStorage.setItem('tribu_theme', 'garden');
    render(<AppProvider><Probe /></AppProvider>);
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-theme', 'garden'));
    expect(document.documentElement).toHaveAttribute('data-scheme', 'light');

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'tribu_theme', newValue: 'retired-theme' }));
    });
    await waitFor(() => expect(screen.getByTestId('theme')).toHaveTextContent('system'));
  });

  test('starts with the stored appearance and follows changes from other tabs', async () => {
    window.localStorage.setItem('tribu_theme', 'dark');
    const states = [];
    function ThemeSpy() {
      states.push(useApp().theme);
      return null;
    }
    render(<AppProvider><ThemeSpy /><Probe /></AppProvider>);
    // No first render with another theme, so nothing repaints after the pre-paint script.
    expect(states[0]).toBe('dark');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'tribu_theme', newValue: 'light' }));
    });
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-theme', 'light'));
    expect(screen.getByTestId('theme')).toHaveTextContent('light');
  });

  test('follows the device when the appearance is system', async () => {
    const listeners = [];
    const query = { matches: true, addEventListener: (_type, fn) => listeners.push(fn), removeEventListener: jest.fn() };
    const original = window.matchMedia;
    window.matchMedia = jest.fn(() => query);
    try {
      render(<AppProvider><Probe /></AppProvider>);
      await waitFor(() => expect(document.documentElement).toHaveAttribute('data-theme', 'dark'));
      expect(screen.getByTestId('theme')).toHaveTextContent('system');
      query.matches = false;
      act(() => listeners.forEach((fn) => fn()));
      await waitFor(() => expect(document.documentElement).toHaveAttribute('data-theme', 'light'));
    } finally {
      window.matchMedia = original;
    }
  });

  test('keeps a chosen language with the account for the app and reminders', async () => {
    api.apiUpdateUiPreferences.mockResolvedValue({ ok: true, data: {} });
    function LanguageProbe() {
      const { setLang, loggedIn } = useApp();
      return <button type="button" disabled={!loggedIn} onClick={() => setLang('de')}>German</button>;
    }
    render(<AppProvider><LanguageProbe /></AppProvider>);
    await waitFor(() => expect(screen.getByRole('button', { name: 'German' })).toBeEnabled());
    expect(api.apiUpdateUiPreferences).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'German' }));
    expect(api.apiUpdateUiPreferences).toHaveBeenCalledWith({ language: 'de' });
    await waitFor(() => expect(window.localStorage.getItem('tribu_lang')).toBe('de'));
  });

  test('asks for the signed-in account only once at startup', async () => {
    render(<AppProvider><Probe /></AppProvider>);

    await waitFor(() => expect(screen.getByTestId('family-id')).toHaveTextContent('7'));
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('ready'));
    expect(api.apiGetMe).toHaveBeenCalledTimes(1);
  });

  test('loads the account after a fresh sign-in', async () => {
    api.apiGetMe.mockResolvedValueOnce({ ok: false, status: 401, data: null });
    api.apiGetSetupStatus.mockResolvedValue({ ok: true, data: { needs_setup: false } });
    function SignInProbe() {
      const { setLoggedIn, me } = useApp();
      return (
        <>
          <button type="button" onClick={() => setLoggedIn(true)}>Sign in</button>
          <span data-testid="me">{me?.display_name || ''}</span>
        </>
      );
    }
    render(<AppProvider><SignInProbe /></AppProvider>);
    await waitFor(() => expect(api.apiGetSetupStatus).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(screen.getByTestId('me')).toHaveTextContent('Tester'));
    expect(api.apiGetMe).toHaveBeenCalledTimes(2);
  });

  test('shows the stored language from the first ready render', async () => {
    window.localStorage.setItem('tribu_lang', 'de');
    const seen = [];
    function LanguageProbe() {
      const { localeReady, messages } = useApp();
      seen.push({ localeReady, title: messages['module.today.title'] });
      return <span data-testid="locale-ready">{localeReady ? 'yes' : 'no'}</span>;
    }
    render(<AppProvider><LanguageProbe /></AppProvider>);

    await waitFor(() => expect(screen.getByTestId('locale-ready')).toHaveTextContent('yes'));
    expect(seen[0].localeReady).toBe(false);
    expect(seen.filter((entry) => entry.localeReady).map((entry) => entry.title)).not.toContain('Today');
    expect(seen[seen.length - 1].title).toBe('Heute');
  });

  test('restores a valid Sunday week-start preference', async () => {
    window.localStorage.setItem('tribu_week_start', 'sunday');

    render(<AppProvider><Probe /></AppProvider>);

    await waitFor(() => expect(screen.getByTestId('week-start')).toHaveTextContent('sunday'));
  });

  test('falls back to Monday for an invalid stored week-start preference', async () => {
    window.localStorage.setItem('tribu_week_start', 'locale');

    render(<AppProvider><Probe /></AppProvider>);

    await waitFor(() => expect(screen.getByTestId('week-start')).toHaveTextContent('monday'));
    expect(window.localStorage.getItem('tribu_week_start')).toBe('monday');
  });

  test('persists week-start changes', async () => {
    render(<AppProvider><Probe /></AppProvider>);

    fireEvent.click(screen.getByRole('button', { name: 'Start weeks on Sunday' }));

    await waitFor(() => expect(window.localStorage.getItem('tribu_week_start')).toBe('sunday'));
  });

  test('does not keep the app shell blocked by slow secondary data loaders', async () => {
    api.apiGetTasks.mockReturnValue(new Promise(() => {}));

    render(
      <AppProvider>
        <Probe />
      </AppProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('logged-in')).toHaveTextContent('yes'));
    await waitFor(() => expect(screen.getByTestId('family-id')).toHaveTextContent('7'));
    await waitFor(() => expect(screen.getByTestId('family-role')).toHaveTextContent('admin'));
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('ready'));
    expect(api.apiGetTasks).toHaveBeenCalledWith('7');
    expect(api.apiGetActivity).toHaveBeenCalledWith('7', 10, 0);
    expect(api.apiGetQuickCaptureInbox).toHaveBeenCalledWith('7', 50, 0);
  });

  test('switches the selected family and refreshes app-wide data from the flattened context', async () => {
    render(
      <AppProvider>
        <Probe />
      </AppProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('family-id')).toHaveTextContent('7'));
    await waitFor(() => expect(screen.getByTestId('family-role')).toHaveTextContent('admin'));

    fireEvent.click(screen.getByRole('button', { name: 'Switch family' }));

    await waitFor(() => expect(screen.getByTestId('family-id')).toHaveTextContent('8'));
    await waitFor(() => expect(screen.getByTestId('family-role')).toHaveTextContent('child'));
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('ready'));

    expect(api.apiGetDashboard).toHaveBeenCalledWith('8');
    expect(api.apiGetEvents).toHaveBeenCalledWith('8');
    expect(api.apiGetMembers).toHaveBeenCalledWith('8');
    expect(api.apiGetContacts).toHaveBeenCalledWith('8');
    expect(api.apiGetBirthdays).toHaveBeenCalledWith('8');
    expect(api.apiGetTasks).toHaveBeenCalledWith('8');
    expect(api.apiGetShoppingLists).toHaveBeenCalledWith('8');
    expect(api.apiGetActivity).toHaveBeenCalledWith('8', 10, 0);
    expect(api.apiGetQuickCaptureInbox).toHaveBeenCalledWith('8', 50, 0);
  });
  test('ignores delayed household data from the previous household', async () => {
    const finish = [];
    for (const method of ['apiGetTasks', 'apiGetDashboard', 'apiGetActivity', 'apiGetEvents', 'apiGetMembers', 'apiGetBirthdays', 'apiGetShoppingLists', 'apiGetContacts', 'apiGetQuickCaptureInbox']) {
      api[method].mockImplementationOnce(() => new Promise((resolve) => finish.push(resolve)));
    }
    render(<AppProvider><Probe /></AppProvider>);
    await waitFor(() => expect(screen.getByTestId('family-id')).toHaveTextContent('7'));
    fireEvent.click(screen.getByRole('button', { name: 'Switch family' }));
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('ready'));
    await act(async () => {
      for (const resolve of finish) resolve({ ok: true, data: { items: [{ title: 'Old household' }], title: 'Old household' } });
    });
    expect(screen.getByTestId('household-data')).not.toHaveTextContent('Old household');
  });

  test('keeps notifications waiting for "delete all" out of the list and the badge when the list reloads', async () => {
    const row = (id, title) => ({ id, title, type: 'system', read: false, created_at: `2026-11-17T0${id}:00:00` });
    const old = [row(5, 'Dentist'), row(4, 'Swimming')];
    api.apiGetNotifications.mockResolvedValue({ ok: true, data: old });
    api.apiGetUnreadCount.mockResolvedValue({ ok: true, data: { count: 2 } });
    render(<AppProvider><ActionProviders><NotifProbe /><AppHeader /><NotificationCenter /></ActionProviders></AppProvider>);
    const bell = await screen.findByRole('button', { name: 'Notifications' });
    await screen.findByText('Swimming');
    await waitFor(() => expect(bell).toHaveTextContent(/^2$/));
    fireEvent.click(screen.getByRole('button', { name: 'Delete all' }));
    expect(bell).toHaveTextContent(/^$/);

    api.apiGetNotifications.mockResolvedValue({ ok: true, data: [row(6, 'Parents evening'), ...old] });
    fireEvent.click(screen.getByRole('button', { name: 'Reload notifications' }));
    expect(await screen.findByText('Parents evening')).toBeVisible();
    expect(screen.queryByText(/Dentist|Swimming/)).toBeNull();
    expect(bell).toHaveTextContent(/^1$/);
    expect(api.apiDeleteAllNotifications).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('Swimming')).toBeVisible();
    expect(bell).toHaveTextContent(/^3$/);
  });

  test('drops a reminder from the list and the badge when it expires', async () => {
    const soon = new Date(Date.now() + 400).toISOString().replace('Z', '');
    api.apiGetNotifications.mockResolvedValue({
      ok: true,
      data: [
        { id: 2, title: 'Starts now', read: false, created_at: '2026-11-17T08:00:00', expires_at: soon },
        { id: 1, title: 'Stays', read: false, created_at: '2026-11-17T07:00:00', expires_at: null },
      ],
    });
    render(<AppProvider><NotifProbe /></AppProvider>);
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('ready'));
    fireEvent.click(screen.getByRole('button', { name: 'Reload notifications' }));
    await waitFor(() => expect(screen.getByTestId('notif-ids')).toHaveTextContent('2,1'));
    expect(screen.getByTestId('unread')).toHaveTextContent('2');

    await waitFor(() => expect(screen.getByTestId('notif-ids')).toHaveTextContent(/^1$/), { timeout: 2000 });
    expect(screen.getByTestId('unread')).toHaveTextContent('1');
  });

  describe.each([
    ['before', 0],
    ['after', 100],
  ])('leaving %s the delayed announcement was written', (_when, wait) => {
    test.each([
      { label: 'a sign-out sends what waits first', button: 'Sign out', calls: ['delete', 'logout'], signedOut: true },
      { label: 'a server-ended session drops what waits and says so', button: 'End session', calls: [], signedOut: true, notice: true },
      { label: 'another account drops what waits and says so', button: 'Sign in 2', calls: [], notice: true },
      { label: 'another family sends what waits', button: 'Switch family', calls: ['delete'] },
    ])('$label, and nothing of it stays in the page', async ({ button, calls: expected, signedOut, notice }) => {
      const calls = [];
      const lost = 'A change from before the switch was not saved.';
      const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
      const pass = (ms) => act(async () => { jest.advanceTimersByTime(ms); });
      api.apiLogout.mockImplementation(async () => { calls.push('logout'); return { ok: true }; });
      function ScopeProbe() {
        const { loading, loggedIn, me, setMe, logout, switchFamily } = useApp();
        const { defer } = useUndo();
        const remove = (name) => defer({
          type: 'note', id: name, group: 'notes', value: 'deleted', name, message: `${name} deleted`,
          send: async () => { calls.push('delete'); return { ok: true }; },
        });
        return (
          <div>
            <span data-testid="state">{loading ? 'loading' : `${loggedIn ? 'in' : 'out'} ${me?.id ?? '-'}`}</span>
            <button type="button" onClick={() => remove('Secret')}>Delete</button>
            <button type="button" onClick={() => remove('Bread')}>Delete later</button>
            <button type="button" onClick={() => logout()}>Sign out</button>
            <button type="button" onClick={() => logout({ sessionEnded: true })}>End session</button>
            <button type="button" onClick={() => setMe({ id: 2 })}>Sign in 2</button>
            <button type="button" onClick={() => switchFamily('8')}>Switch family</button>
          </div>
        );
      }
      jest.useFakeTimers();
      try {
        render(<AppProvider><ActionProviders><ScopeProbe /></ActionProviders></AppProvider>);
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('in 1'));
        await press('Delete');
        await pass(wait);
        const announcer = document.getElementById('a11y-announcer');
        expect(announcer).toHaveTextContent(wait ? /^Secret deleted/ : /^$/);

        await press(button);
        expect(document.body).not.toHaveTextContent('Secret');
        await pass(100);
        expect(document.body).not.toHaveTextContent('Secret');
        expect(announcer).toHaveTextContent(notice ? lost : /^$/);
        expect(calls).toEqual(expected);
        if (signedOut) {
          expect(screen.getByTestId('state')).toHaveTextContent('out -');
          await press('Sign in 2');
        }

        // The account or family that is open now is heard and undone as usual.
        await press('Delete later');
        await pass(100);
        expect(announcer).toHaveTextContent(/^Bread deleted/);
        await pass(20000);
        expect(document.body).not.toHaveTextContent('Secret');
        expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
        expect(calls).toEqual([...expected, 'delete']);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  test('clears loading when a request of a family switch fails', async () => {
    function SwitchProbe() {
      const { loading, familyId, switchFamily } = useApp();
      return (
        <div>
          <span data-testid="loading">{loading ? 'loading' : 'ready'}</span>
          <span data-testid="family-id">{familyId}</span>
          <button type="button" onClick={() => switchFamily('8').catch(() => {})}>Switch family</button>
        </div>
      );
    }
    render(<AppProvider><SwitchProbe /></AppProvider>);
    await waitFor(() => expect(screen.getByTestId('family-id')).toHaveTextContent('7'));
    api.apiGetDashboard.mockRejectedValueOnce(new Error('offline'));

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Switch family' })); });

    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('ready'));
  });

  test('shows nothing of the last family when the next one cannot be loaded', async () => {
    const lists = [api.apiGetTasks, api.apiGetShoppingLists, api.apiGetActivity, api.apiGetContacts, api.apiGetQuickCaptureInbox];
    api.apiGetTasks.mockResolvedValue({ ok: true, data: [{ id: 1 }] });
    api.apiGetShoppingLists.mockResolvedValue({ ok: true, data: [{ id: 2 }] });
    api.apiGetContacts.mockResolvedValue({ ok: true, data: [{ id: 3 }] });
    api.apiGetActivity.mockResolvedValue({ ok: true, data: { items: [{ id: 4 }] } });
    api.apiGetQuickCaptureInbox.mockResolvedValue({ ok: true, data: { items: [{ id: 5 }], total: 73 } });
    api.apiGetDashboard.mockResolvedValue({ ok: true, data: { next_events: [], upcoming_birthdays: [{ person_name: 'Grandpa' }] } });
    function StateProbe() {
      const { loadState, quickCaptureTotal } = useApp();
      return <output data-testid="state">{JSON.stringify({ ...loadState, quickCaptureTotal })}</output>;
    }
    render(<AppProvider><Probe /><StateProbe /></AppProvider>);
    const data = () => JSON.parse(screen.getByTestId('household-data').textContent);
    const state = () => JSON.parse(screen.getByTestId('state').textContent);
    await waitFor(() => expect(data()).toMatchObject({
      tasks: [{ id: 1 }], shoppingLists: [{ id: 2 }], contacts: [{ id: 3 }], activity: [{ id: 4 }], quickCaptureInbox: [{ id: 5 }], summary: { upcoming_birthdays: [{ person_name: 'Grandpa' }] },
    }));
    expect(state()).toEqual({ notifications: 'loading', members: 'ready', birthdays: 'ready', tasks: 'ready', shoppingLists: 'ready', contacts: 'ready', activity: 'ready', quickCaptureInbox: 'ready', quickCaptureTotal: 73 });

    for (const request of [...lists, api.apiGetDashboard]) request.mockResolvedValue({ ok: false, status: 500, data: null });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Switch family' })); });
    expect(data()).toMatchObject({
      tasks: [], shoppingLists: [], contacts: [], activity: [], quickCaptureInbox: [], summary: { upcoming_birthdays: [] },
    });
    expect(state()).toEqual({ notifications: 'loading', members: 'ready', birthdays: 'ready', tasks: 'failed', shoppingLists: 'failed', contacts: 'failed', activity: 'failed', quickCaptureInbox: 'failed', quickCaptureTotal: 0 });
  });

  test('keeps the newest answer for a list, also after a request for the last family', async () => {
    const answers = [];
    api.apiGetTasks.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    function ReloadProbe() {
      const { loadTasks } = useApp();
      return ['8', '7'].map((id) => <button key={id} type="button" onClick={() => loadTasks(id)}>Reload {id}</button>);
    }
    render(<AppProvider><Probe /><ReloadProbe /></AppProvider>);
    await waitFor(() => expect(answers).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Switch family' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload 8' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload 7' }));
    expect(answers).toHaveLength(4);
    const tasks = () => JSON.parse(screen.getByTestId('household-data').textContent).tasks;
    for (const [index, seen] of [[2, 2], [1, 2], [3, 2], [0, 2]]) {
      await act(async () => { answers[index]({ ok: true, data: [{ id: index }] }); });
      expect(tasks()).toEqual([{ id: seen }]);
    }
  });

  test('keeps a "Don\'t remind me" push link that arrives while starting', async () => {
    const listeners = [];
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: { addEventListener: (type, fn) => listeners.push(fn), removeEventListener: jest.fn() },
    });
    let loadFamilies;
    api.apiGetMyFamilies.mockReturnValue(new Promise((resolve) => { loadFamilies = resolve; }));
    function LinkProbe() {
      const { loading, pendingEventLink } = useApp();
      return (
        <div>
          <span data-testid="loading">{loading ? 'loading' : 'ready'}</span>
          <output data-testid="pending">{JSON.stringify(pendingEventLink)}</output>
        </div>
      );
    }
    const { unmount } = render(<AppProvider><LinkProbe /></AppProvider>);
    try {
      await waitFor(() => expect(listeners.length).toBeGreaterThan(0));
      act(() => {
        listeners.forEach((fn) => fn({ data: { type: 'NAVIGATE', url: '/calendar?event=4&family=8&at=2026-12-01T09:00:00&repeats=1&mute=choose' } }));
      });
      await act(async () => {
        loadFamilies({ ok: true, data: [{ family_id: 7, role: 'admin', is_adult: true }, { family_id: 8, role: 'member', is_adult: true }] });
      });
      await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('ready'));

      // Waiting for AppShell, which switches to family 8 and opens it.
      expect(JSON.parse(screen.getByTestId('pending').textContent)).toEqual({
        eventId: 4, familyId: 8, at: '2026-12-01T09:00:00', repeats: true, choose: true,
      });
    } finally {
      unmount();
      delete window.navigator.serviceWorker;
    }
  });

  const seriesEvent = { id: 10, family_id: 7, title: 'Weekly choir', starts_at: '2026-12-16T10:00:00', recurrence: 'weekly', is_recurring: true };
  const secondOccurrence = { ...seriesEvent, starts_at: '2026-12-23T10:00:00', occurrence_date: '2026-12-23' };
  const readEvents = () => JSON.parse(screen.getByTestId('household-data').textContent).events;

  async function openCalendarDuringInitialLoad() {
    const initial = Promise.withResolvers();
    const range = Promise.withResolvers();
    api.apiGetEvents.mockImplementation((_fid, start, end) => (start && end ? range.promise : initial.promise));
    const tree = (showCalendar) => (
      <AppProvider><ToastProvider><Probe />{showCalendar && <CalendarLoader />}</ToastProvider></AppProvider>
    );
    const { rerender } = render(tree(false));
    await waitFor(() => expect(screen.getByTestId('family-id')).toHaveTextContent('7'));
    expect(api.apiGetEvents).toHaveBeenCalledWith('7');
    rerender(tree(true));
    await waitFor(() => expect(api.apiGetEvents).toHaveBeenCalledWith('7', expect.any(String), expect.any(String)));
    return { initial, range, leaveCalendar: () => rerender(tree(false)) };
  }

  test.each([
    ['both recurring occurrences', [seriesEvent, secondOccurrence]],
    ['an empty loaded range', []],
  ])('keeps %s when the initial background events load resolves late', async (_label, rangeEvents) => {
    const { initial, range } = await openCalendarDuringInitialLoad();

    await act(async () => { range.resolve({ ok: true, data: rangeEvents }); await range.promise; });
    expect(readEvents()).toEqual(rangeEvents);

    await act(async () => { initial.resolve({ ok: true, data: [seriesEvent] }); await initial.promise; });
    expect(readEvents()).toEqual(rangeEvents);
  });

  test('applies the initial events load if the calendar unmounts while its range request is pending', async () => {
    const { initial, range, leaveCalendar } = await openCalendarDuringInitialLoad();

    leaveCalendar();
    await act(async () => { range.resolve({ ok: true, data: [] }); await range.promise; });
    await act(async () => { initial.resolve({ ok: true, data: [seriesEvent] }); await initial.promise; });
    expect(readEvents()).toEqual([seriesEvent]);
  });
});

