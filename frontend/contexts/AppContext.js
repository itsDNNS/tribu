import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../lib/api';
import { buildDemoData } from '../lib/demo-data';
import { dropDevicePushSubscription } from '../hooks/usePushSubscription';
import { listLanguages, loadLocale } from '../lib/i18n';
import { useLocaleMessages } from '../hooks/useLocaleMessages';
import { formatHashRoute, parseHashRoute, resolveInitialRoute, validateViewParam } from '../lib/navigationState';
import { eventReminderTarget } from '../lib/reminderMute';
import { notificationLinkView } from '../lib/notificationLinks';
import { useNotificationExpiry } from '../hooks/useNotificationExpiry';
import { getTheme, isKnownTheme, lastThemeFor, listThemes, rememberTheme, themeScheme } from '../lib/themes';

export const DEFAULT_NAV_ORDER = ['dashboard', 'calendar', 'weekly_plan', 'shopping', 'tasks', 'duties', 'activity', 'templates', 'meal_plans', 'school_timetables', 'recipes', 'family', 'rewards', 'gifts', 'contacts', 'notifications', 'settings', 'admin'];

const familyLoading = ({ notifications = 'loading' }) => ({ notifications, members: 'loading', birthdays: 'loading', tasks: 'loading', shoppingLists: 'loading', contacts: 'loading', activity: 'loading', quickCaptureInbox: 'loading' });

const AppContext = createContext(null);

function storedTheme() {
  if (typeof window === 'undefined') return 'system';
  try {
    const stored = window.localStorage.getItem('tribu_theme');
    return isKnownTheme(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

export function useApp() {
  return useContext(AppContext);
}

export function AppProvider({ children }) {
  // Auth state
  const [loggedIn, setLoggedIn] = useState(false);
  const [me, setMe] = useState(null);
  const [profileImage, setProfileImage] = useState('');
  const [needsSetup, setNeedsSetup] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  // Family state
  const [familyId, setFamilyId] = useState('1');
  const activeFamilyRef = useRef(familyId);
  activeFamilyRef.current = familyId;
  const [families, setFamilies] = useState([]);
  const [myFamilyRole, setMyFamilyRole] = useState('member');
  const [myFamilyIsAdult, setMyFamilyIsAdult] = useState(true);
  const [members, setMembers] = useState([]);

  // Data state
  const [summary, setSummary] = useState({ next_events: [], upcoming_birthdays: [] });
  const [events, setEvents] = useState([]);
  const rangeEventsVersionRef = useRef(0);
  const setRangeEvents = useCallback((data) => {
    rangeEventsVersionRef.current += 1;
    setEvents(data);
  }, []);
  const [contacts, setContacts] = useState([]);
  const [birthdays, setBirthdays] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [shoppingLists, setShoppingLists] = useState([]);
  const [mealPlans, setMealPlans] = useState([]);
  const [activity, setActivity] = useState([]);
  const [quickCaptureInbox, setQuickCaptureInbox] = useState([]);
  // How many notes are open; the inbox holds the first 50.
  const [quickCaptureTotal, setQuickCaptureTotal] = useState(0);
  const [loadState, setLoadState] = useState({});
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  useNotificationExpiry(notifications, setNotifications, setUnreadCount);
  const lastEventIdRef = useRef(0);

  // UI state
  // Appearance of this device: one of the themes in design/tokens.json, or
  // system, which follows the device's light or dark mode (Tribu 2.0, X2).
  // Read on the first render, as the pre-paint script in _document does, so no other theme flashes.
  const [theme, setThemeState] = useState(storedTheme);
  // Picking a theme takes its partner along for the other mode; the dark-mode
  // switch passes { family: false } so it only changes the side it moves to.
  const themeFamilyRef = useRef(false);
  const setTheme = useCallback((value, { family = true } = {}) => {
    themeFamilyRef.current = family;
    setThemeState(value);
  }, []);
  const [systemDark, setSystemDark] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches));
  // "system" follows the device within the family last picked (Morning Mist and Dark until one is).
  const resolvedTheme = theme === 'system' ? lastThemeFor(systemDark ? 'dark' : 'light') : theme;
  const [compactDashboard, setCompactDashboard] = useState(false);
  const [showNotificationBadge, setShowNotificationBadge] = useState(true);
  const [lang, setLang] = useState('en');
  // False until the stored language is loaded, so its speakers never see English first.
  const [localeReady, setLocaleReady] = useState(false);
  const [weekStart, setWeekStart] = useState('monday');
  const [route, setRouteRaw] = useState({ view: 'dashboard', param: null });
  const routeRef = useRef(route);
  routeRef.current = route;
  const modalBack = useRef(null);
  const closingDetail = useRef(false);
  const activeView = route.view;
  const viewParam = route.param;
  const [isMobile, setIsMobile] = useState(false);
  const [navOrder, setNavOrder] = useState(DEFAULT_NAV_ORDER);
  const [loading, setLoading] = useState(true);
  const [timeFormat, setTimeFormat] = useState('24h');

  const { messages } = useLocaleMessages(lang);
  const availableThemes = useMemo(() => listThemes(), []);
  const availableLanguages = useMemo(() => listLanguages(), []);

  const isAdmin = myFamilyRole === 'admin' || myFamilyRole === 'owner';
  const isChild = !isAdmin && !myFamilyIsAdult;
  // Optional areas this family does not use (Tribu 2.0, R4).
  const hiddenAreas = useMemo(() => {
    const family = families.find((entry) => String(entry.family_id) === String(familyId));
    return Array.isArray(family?.hidden_areas) ? family.hidden_areas : [];
  }, [families, familyId]);
  const setHiddenAreas = useCallback((areas) => {
    setFamilies((current) => current.map((entry) => (
      String(entry.family_id) === String(familyId) ? { ...entry, hidden_areas: areas } : entry
    )));
  }, [familyId]);
  // Families that do not sort their shopping by category turn it off (#512).
  const shoppingCategories = useMemo(() => {
    const family = families.find((entry) => String(entry.family_id) === String(familyId));
    return family?.shopping_categories !== false;
  }, [families, familyId]);
  const setShoppingCategories = useCallback((enabled) => {
    setFamilies((current) => current.map((entry) => (
      String(entry.family_id) === String(familyId) ? { ...entry, shopping_categories: enabled } : entry
    )));
  }, [familyId]);

  const commitRoute = useCallback((view, param = null) => {
    const next = { view, param: validateViewParam(view, param) };
    routeRef.current = next;
    setRouteRaw(next);
    return next;
  }, []);

  const setActiveView = useCallback((view, param = null) => {
    const next = commitRoute(view, param);
    sessionStorage.setItem('tribu_view', view);
    if (typeof window !== 'undefined') {
      const target = formatHashRoute(next.view, next.param);
      if (window.location.hash === target) return;
      // A menu choice replaces the temporary dialog entry and keeps the previous view.
      if (history.state?.tribuModal) history.replaceState(null, '', target);
      else history.pushState(null, '', target);
    }
  }, [commitRoute]);

  const setViewParam = useCallback((param, { push = false, closeDetail = false } = {}) => {
    const current = routeRef.current;
    if (current.view !== activeView || (!demoMode && String(familyId) !== String(activeFamilyRef.current))) return;
    const nextParam = validateViewParam(current.view, param);
    if (closeDetail && nextParam === null && typeof window !== 'undefined' && history.state?.tribuDetail && history.length > 1) {
      if (closingDetail.current) return;
      closingDetail.current = true;
      history.back();
      return;
    }
    const next = commitRoute(current.view, nextParam);
    if (typeof window !== 'undefined') {
      const target = formatHashRoute(next.view, next.param);
      if (history.state?.tribuModal) {
        if (window.location.hash !== target) history.replaceState(history.state, '', target);
        return;
      }
      if (window.location.hash === target) return;
      if (push && next.param && !current.param) history.pushState({ tribuDetail: true }, '', target);
      else history.replaceState(next.param && history.state?.tribuDetail ? history.state : null, '', target);
    }
  }, [commitRoute, activeView, familyId, demoMode]);

  // Restore view without creating a history entry (for init/popstate)
  const restoreView = useCallback((view, param = null) => {
    const next = commitRoute(view, param);
    sessionStorage.setItem('tribu_view', view);
    if (typeof window !== 'undefined') history.replaceState(null, '', formatHashRoute(next.view, next.param));
  }, [commitRoute]);

  const loadDashboard = useCallback(async (fid) => {
    const { ok, data } = await api.apiGetDashboard(fid);
    if (ok && String(activeFamilyRef.current) === String(fid)) setSummary(data);
  }, []);

  const loadEvents = useCallback(async (fid, expectedRangeVersion = null) => {
    const { ok, data } = await api.apiGetEvents(fid);
    if (
      ok
      && String(activeFamilyRef.current) === String(fid)
      && (expectedRangeVersion === null || rangeEventsVersionRef.current === expectedRangeVersion)
    ) setEvents(data);
  }, []);

  // A failed first load is remembered, so its view offers a retry instead of
  // an empty list. Once something is there, a failed refresh keeps it. Only
  // the newest request for the open family counts.
  const listRequests = useRef({});
  const loadList = useCallback(async (key, fid, request, apply) => {
    const isActive = () => fid == null || String(activeFamilyRef.current) === String(fid);
    if (isActive()) {
      listRequests.current[key] = request;
      setLoadState((current) => (current[key] === 'ready' || current[key] === 'loading' ? current : { ...current, [key]: 'loading' }));
    }
    const { ok, data } = await request.catch(() => ({ ok: false }));
    if (!isActive() || listRequests.current[key] !== request) return;
    if (ok) apply(data);
    setLoadState((current) => ({ ...current, [key]: ok || current[key] === 'ready' ? 'ready' : 'failed' }));
  }, []);

  const loadContacts = useCallback((fid) => (
    loadList('contacts', fid, api.apiGetContacts(fid), setContacts)
  ), [loadList]);

  const loadMembers = useCallback((fid) => (
    loadList('members', fid, api.apiGetMembers(fid), setMembers)
  ), [loadList]);

  const loadBirthdays = useCallback((fid) => (
    loadList('birthdays', fid, api.apiGetBirthdays(fid), setBirthdays)
  ), [loadList]);

  const loadTasks = useCallback((fid) => (
    loadList('tasks', fid, api.apiGetTasks(fid), setTasks)
  ), [loadList]);

  const loadShoppingLists = useCallback((fid) => (
    loadList('shoppingLists', fid, api.apiGetShoppingLists(fid), setShoppingLists)
  ), [loadList]);

  const loadActivity = useCallback((fid) => loadList(
    'activity',
    fid,
    api.apiGetActivity(fid, 10, 0),
    (data) => setActivity(Array.isArray(data?.items) ? data.items : []),
  ), [loadList]);

  const loadQuickCaptureInbox = useCallback((fid) => loadList(
    'quickCaptureInbox',
    fid,
    api.apiGetQuickCaptureInbox(fid, 50, 0),
    (data) => {
      setQuickCaptureInbox(Array.isArray(data?.items) ? data.items : []);
      setQuickCaptureTotal(data?.total || 0);
    },
  ), [loadList]);

  const loadNotifications = useCallback(() => loadList(
    'notifications',
    null,
    api.apiGetNotifications(50, 0),
    (data) => {
      const items = Array.isArray(data) ? data : [];
      setNotifications(items);
      setUnreadCount(items.filter((n) => !n.read).length);
      if (items.length) {
        lastEventIdRef.current = Math.max(lastEventIdRef.current, items[0].id);
      }
    },
  ), [loadList]);

  const resetFamilyData = useCallback(() => {
    setMembers([]);
    setEvents([]);
    setSummary({ next_events: [], upcoming_birthdays: [] });
    setContacts([]);
    setBirthdays([]);
    setTasks([]);
    setShoppingLists([]);
    setMealPlans([]);
    setActivity([]);
    setQuickCaptureInbox([]);
    setQuickCaptureTotal(0);
  }, []);

  const resetData = useCallback(() => {
    listRequests.current = {};
    resetFamilyData();
    setNotifications([]);
    setUnreadCount(0);
  }, [resetFamilyData]);

  // Wrap data loaders to inject familyId default and skip in demo mode
  const loadDashboardWrapped = useCallback(async (fid = familyId) => {
    if (demoMode) return;
    return loadDashboard(fid);
  }, [familyId, demoMode, loadDashboard]);

  const loadEventsWrapped = useCallback(async (fid = familyId) => {
    if (demoMode) return;
    return loadEvents(fid);
  }, [familyId, demoMode, loadEvents]);

  const loadMembersWrapped = useCallback(async (fid = familyId) => {
    if (demoMode) return;
    return loadMembers(fid);
  }, [familyId, demoMode, loadMembers]);

  const loadContactsWrapped = useCallback(async (fid = familyId) => {
    if (demoMode) return;
    return loadContacts(fid);
  }, [familyId, demoMode, loadContacts]);

  const loadBirthdaysWrapped = useCallback(async (fid = familyId) => {
    if (demoMode) return;
    return loadBirthdays(fid);
  }, [familyId, demoMode, loadBirthdays]);

  const loadTasksWrapped = useCallback(async (fid = familyId) => {
    if (demoMode) return;
    return loadTasks(fid);
  }, [familyId, demoMode, loadTasks]);

  const loadShoppingListsWrapped = useCallback(async (fid = familyId) => {
    if (demoMode) return;
    return loadShoppingLists(fid);
  }, [familyId, demoMode, loadShoppingLists]);

  const loadActivityWrapped = useCallback(async (fid = familyId) => {
    if (demoMode) return;
    return loadActivity(fid);
  }, [familyId, demoMode, loadActivity]);

  const loadQuickCaptureInboxWrapped = useCallback(async (fid = familyId) => {
    if (demoMode) return;
    return loadQuickCaptureInbox(fid);
  }, [familyId, demoMode, loadQuickCaptureInbox]);

  const loadNotificationsWrapped = useCallback(async () => {
    if (demoMode) return;
    return loadNotifications();
  }, [demoMode, loadNotifications]);

  const loadNavOrderWrapped = useCallback(async () => {
    if (demoMode) return;
    const { ok, data: navData } = await api.apiGetNavOrder();
    if (ok && navData?.nav_order) {
      const order = navData.nav_order;
      const missing = DEFAULT_NAV_ORDER.filter((k) => !order.includes(k));
      setNavOrder(missing.length ? [...order, ...missing] : order);
    }
  }, [demoMode]);

  const switchFamily = useCallback(async (fid) => {
    setLoading(true);
    setLoadState(familyLoading);
    activeFamilyRef.current = fid;
    setFamilyId(fid);
    resetFamilyData();
    if (routeRef.current.param) restoreView(routeRef.current.view, null);
    const selected = families.find((f) => String(f.family_id) === String(fid));
    if (selected) {
      setMyFamilyRole(selected.role);
      setMyFamilyIsAdult(selected.is_adult);
    }
    try {
      await Promise.all([loadDashboard(fid), loadEvents(fid), loadMembers(fid), loadContacts(fid), loadBirthdays(fid), loadTasks(fid), loadShoppingLists(fid), loadActivity(fid), loadQuickCaptureInbox(fid)]);
    } finally {
      // A failed request must not leave the app loading.
      if (String(activeFamilyRef.current) === String(fid)) setLoading(false);
    }
  }, [families, resetFamilyData, restoreView, loadDashboard, loadEvents, loadMembers, loadContacts, loadBirthdays, loadTasks, loadShoppingLists, loadActivity, loadQuickCaptureInbox]);

  const loadFamilyDataInBackground = useCallback((fid) => {
    setLoadState(familyLoading);
    void Promise.allSettled([
      loadDashboard(fid),
      loadEvents(fid, rangeEventsVersionRef.current),
      loadMembers(fid),
      loadContacts(fid),
      loadBirthdays(fid),
      loadTasks(fid),
      loadShoppingLists(fid),
      loadActivity(fid),
      loadQuickCaptureInbox(fid),
      loadNavOrderWrapped(),
      api.apiGetTimeFormat().then(({ ok, data: tfData }) => {
        if (ok && tfData?.time_format) setTimeFormat(tfData.time_format);
      }),
    ]);
  }, [loadDashboard, loadEvents, loadMembers, loadContacts, loadBirthdays, loadTasks, loadShoppingLists, loadActivity, loadQuickCaptureInbox, loadNavOrderWrapped]);

  const enterDemo = useCallback(() => {
    const demo = buildDemoData(lang);
    listRequests.current = {};
    setDemoMode(true);
    setLoadState({});
    setMe(demo.me);
    setFamilies(demo.families);
    setFamilyId(String(demo.families[0].family_id));
    setMyFamilyRole(demo.families[0].role);
    setMyFamilyIsAdult(true);
    setMembers(demo.members);
    setEvents(demo.events);
    setTasks(demo.tasks);
    setShoppingLists(demo.shoppingLists);
    setMealPlans(demo.mealPlans || []);
    setActivity(demo.activity || []);
    setQuickCaptureInbox(demo.quickCaptureInbox || []);
    setContacts(demo.contacts);
    setBirthdays(demo.birthdays);
    setSummary(demo.summary);
    setNeedsSetup(false);
    setLoggedIn(true);
    setLoading(false);
  }, [lang]);

  // Set by UndoProvider: sends what still waits for its undo window.
  const beforeLogoutRef = useRef(null);
  const logout = useCallback(async (options) => {
    const sessionEnded = options?.sessionEnded === true;
    if (!sessionEnded) await beforeLogoutRef.current?.();
    if (!demoMode) {
      if (sessionEnded) {
        // The server already ended the session; drop the browser subscription without blocking login.
        void dropDevicePushSubscription({ notifyServer: false });
        if (window.scrollY) window.scrollTo(0, 0);
      } else {
        await dropDevicePushSubscription();
        await api.apiLogout();
      }
    }
    setDemoMode(false);
    setLoggedIn(false);
    setMe(null);
    setLoadState({});
    resetData();
    if (routeRef.current.param) restoreView(routeRef.current.view, null);
    setFamilies([]);
    setFamilyId('1');
    setMyFamilyRole('member');
    setMyFamilyIsAdult(true);
    setNavOrder(DEFAULT_NAV_ORDER);
  }, [demoMode, resetData, restoreView]);

  // Init: localStorage, resize, auto-login
  useEffect(() => {
    setCompactDashboard(window.localStorage.getItem('tribu_compact_dashboard') === 'true');
    setShowNotificationBadge(window.localStorage.getItem('tribu_notification_badge') !== 'false');
    const storedWeekStart = window.localStorage.getItem('tribu_week_start');
    setWeekStart(storedWeekStart === 'sunday' || storedWeekStart === 'monday' ? storedWeekStart : 'monday');
    let initialLang = window.localStorage.getItem('tribu_lang');
    if (!initialLang) {
      const supported = ['en', 'de'];
      const browserLangs = (navigator.languages || [navigator.language || ''])
        .map(l => l.split('-')[0].toLowerCase());
      initialLang = browserLangs.find(l => supported.includes(l)) || 'en';
    }
    setLang(initialLang);
    loadLocale(initialLang).then(() => setLocaleReady(true));
    setProfileImage('');
    // Hash takes priority (bookmarkable URLs), then PWA shortcut query URLs, then sessionStorage.
    const VALID_VIEWS = new Set(DEFAULT_NAV_ORDER);
    const savedRoute = resolveInitialRoute({
      hash: window.location.hash,
      search: window.location.search,
      storedView: sessionStorage.getItem('tribu_view'),
      validViews: VALID_VIEWS,
    });
    if (savedRoute) restoreView(savedRoute.view, savedRoute.param);

    // Listen for browser back/forward
    const onPopState = () => {
      closingDetail.current = false;
      const modal = modalBack.current?.();
      if (modal === 'dismiss') return;
      if (modal === 'leaving') {
        if (!routeRef.current.param && history.state?.tribuDetail && history.length > 1) {
          closingDetail.current = true;
          history.back();
          return;
        }
        const target = formatHashRoute(routeRef.current.view, routeRef.current.param);
        if (window.location.hash !== target) {
          history.replaceState(routeRef.current.param ? history.state : null, '', target);
        }
        return;
      }
      if (history.state?.tribuModal) return;
      const parsed = parseHashRoute(window.location.hash, VALID_VIEWS)
        || (window.location.pathname === '/' && !window.location.hash ? { view: 'dashboard', param: null } : null);
      if (parsed) {
        commitRoute(parsed.view, parsed.param);
        sessionStorage.setItem('tribu_view', parsed.view);
        const canonical = formatHashRoute(parsed.view, parsed.param);
        if (window.location.hash && window.location.hash !== canonical) history.replaceState(null, '', canonical);
      }
    };
    window.addEventListener('popstate', onPopState);

    api.apiGetMe().then(async ({ ok, data: meData }) => {
      if (ok && meData) {
        setMe(meData);
        if (meData.profile_image) setProfileImage(meData.profile_image);
        setLoggedIn(true);
      } else {
        const { ok: sOk, data: sData } = await api.apiGetSetupStatus();
        if (sOk && sData?.needs_setup) setNeedsSetup(true);
        setLoading(false);
      }
    });

    return () => {
      window.removeEventListener('popstate', onPopState);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A language someone picks also goes to their account, so the app and the
  // server's reminders use it too (#535).
  const chooseLang = useCallback((value, { save = false } = {}) => {
    setLang(value);
    if ((save || loggedIn) && !demoMode) return api.apiUpdateUiPreferences({ language: value }).catch(() => {});
  }, [loggedIn, demoMode]);

  // Persist theme
  useEffect(() => {
    window.localStorage.setItem('tribu_theme', theme);
    rememberTheme(theme, { family: themeFamilyRef.current });
    themeFamilyRef.current = false;
  }, [theme]);

  useEffect(() => {
    const scheme = themeScheme(resolvedTheme);
    document.documentElement.setAttribute('data-theme', resolvedTheme);
    document.documentElement.setAttribute('data-scheme', scheme);
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme === 'system' ? 'light dark' : scheme);
    // The installed app's status and navigation bars follow the theme too.
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getTheme(resolvedTheme).background);
  }, [theme, resolvedTheme]);

  // Another tab changed the appearance.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key === 'tribu_theme') setTheme(isKnownTheme(event.newValue) ? event.newValue : 'system', { family: false });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    // Same query as the CSS shell: while a foldable folds, iOS can fire the last resize with a stale innerWidth.
    const query = window.matchMedia?.('(max-width: 768px)');
    if (!query) return undefined;
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) return undefined;
    const update = () => setSystemDark(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    window.localStorage.setItem('tribu_compact_dashboard', String(compactDashboard));
    document.documentElement.setAttribute('data-dashboard-density', compactDashboard ? 'compact' : 'comfortable');
  }, [compactDashboard]);

  useEffect(() => {
    window.localStorage.setItem('tribu_notification_badge', String(showNotificationBadge));
  }, [showNotificationBadge]);

  // Persist lang
  useEffect(() => {
    window.localStorage.setItem('tribu_lang', lang);
    document.documentElement.lang = lang;
  }, [lang]);

  // Persist calendar week start
  useEffect(() => {
    window.localStorage.setItem('tribu_week_start', weekStart);
  }, [weekStart]);

  // Bootstrap after login
  useEffect(() => {
    if (!loggedIn || demoMode) return;

    // The router can restore the original fragment during hydration.
    const { view, param } = routeRef.current;
    const target = formatHashRoute(view, param);
    const hash = window.location.hash;
    if (hash === '#auth' || (hash.startsWith(`#${view}/`) && hash !== target)) {
      history.replaceState(null, '', target);
    }

    (async () => {
      setLoading(true);
      try {
        // The startup check already loaded the account; a fresh sign-in has not.
        let account = me;
        if (!account) {
          const { ok, data } = await api.apiGetMe().catch(() => ({ ok: false }));
          if (!ok || !data) return;
          account = data;
          setMe(data);
          if (data.profile_image) setProfileImage(data.profile_image);
        }
        // Required two-step sign-in comes first; the backend refuses everything else until then.
        if (account?.mfa_setup_required) return;

        const { ok: famOk, data: famData } = await api.apiGetMyFamilies();
        if (famOk && famData.length > 0) {
          setFamilies(famData);
          const fid = String(famData[0].family_id);
          activeFamilyRef.current = fid;
          setFamilyId(fid);
          setMyFamilyRole(famData[0].role);
          setMyFamilyIsAdult(famData[0].is_adult);
          loadFamilyDataInBackground(fid);
        }
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedIn]);

  // "Don't remind me" on a reminder of a series opens the event to choose.
  // It waits here until the families are loaded (a tab can get it while
  // starting); AppShell opens it then, switching family if needed.
  const [pendingEventLink, setPendingEventLink] = useState(null);

  // SW navigation messages
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handler = (event) => {
      if (event.data?.type === 'NAVIGATE' && event.data.url) {
        const target = eventReminderTarget(event.data.url);
        if (target?.choose) setPendingEventLink(target);
        else setActiveView(notificationLinkView(event.data.url));
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, [setActiveView]);

  // SSE real-time notifications with polling fallback
  const sessionReady = !!me && !me.mfa_setup_required;
  useEffect(() => {
    if (!loggedIn || demoMode || !sessionReady) return;

    let cancelled = false;
    let es = null;
    let reconnectTimer = null;
    let pollInterval = null;
    let backoff = 1000;

    (async () => {
      const { ok: countOk, data: countData } = await api.apiGetUnreadCount().catch(() => ({ ok: false }));
      if (!cancelled && countOk && countData) setUnreadCount(countData.count);

      const { ok: listOk, data: listData } = await api.apiGetNotifications(1, 0).catch(() => ({ ok: false }));
      if (!cancelled && listOk && listData?.length) {
        lastEventIdRef.current = listData[0].id;
      }

      if (!cancelled) connect();
    })();

    function connect() {
      if (cancelled) return;
      es = api.connectNotificationStream((notif) => {
        if (cancelled) return;
        if (notif.id <= lastEventIdRef.current) return;
        lastEventIdRef.current = notif.id;
        setNotifications(prev => [notif, ...prev]);
        if (!notif.read) setUnreadCount(c => c + 1);
      }, { lastEventId: lastEventIdRef.current });

      es.onopen = () => {
        backoff = 1000;
        if (pollInterval) {
          clearInterval(pollInterval);
          pollInterval = null;
        }
      };

      es.onerror = () => {
        es.close();
        if (!pollInterval && !cancelled) {
          pollInterval = setInterval(async () => {
            const { ok, data: countData } = await api.apiGetUnreadCount().catch(() => ({ ok: false }));
            if (!cancelled && ok && countData) setUnreadCount(countData.count);
            if (!cancelled) await loadNotificationsWrapped();
          }, 30000);
        }
        clearTimeout(reconnectTimer);
        const delay = backoff;
        backoff = Math.min(backoff * 2, 30000);
        reconnectTimer = setTimeout(() => connect(), delay);
      };
    }

    return () => {
      cancelled = true;
      if (es) es.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [loggedIn, demoMode, sessionReady, loadNotificationsWrapped]);

  const value = {
    // Auth
    loggedIn, setLoggedIn: (value) => { if (value !== loggedIn) setLoading(value); setLoggedIn(value); },
    me, setMe,
    profileImage, setProfileImage,
    needsSetup, setNeedsSetup,
    demoMode, setDemoMode,
    logout, beforeLogoutRef,
    // Family
    familyId, setFamilyId,
    families, setFamilies, hiddenAreas, setHiddenAreas,
    shoppingCategories, setShoppingCategories,
    myFamilyRole, setMyFamilyRole,
    myFamilyIsAdult, setMyFamilyIsAdult,
    members, setMembers,
    loadMembers: loadMembersWrapped,
    isAdmin, isChild,
    // Data
    summary, setSummary,
    events, setEvents, setRangeEvents,
    contacts, setContacts,
    birthdays, setBirthdays,
    tasks, setTasks,
    shoppingLists, setShoppingLists,
    mealPlans, setMealPlans,
    activity, setActivity,
    quickCaptureInbox, setQuickCaptureInbox, quickCaptureTotal,
    loadState,
    notifications, setNotifications,
    unreadCount, setUnreadCount,
    lastEventIdRef,
    loadDashboard: loadDashboardWrapped,
    loadEvents: loadEventsWrapped,
    loadContacts: loadContactsWrapped,
    loadBirthdays: loadBirthdaysWrapped,
    loadTasks: loadTasksWrapped,
    loadShoppingLists: loadShoppingListsWrapped,
    loadActivity: loadActivityWrapped,
    loadQuickCaptureInbox: loadQuickCaptureInboxWrapped,
    loadNotifications: loadNotificationsWrapped,
    resetData,
    // UI
    theme, setTheme, resolvedTheme,
    lang, setLang: chooseLang,
    weekStart, setWeekStart,
    messages, localeReady,
    availableThemes,
    availableLanguages,
    activeView, viewParam, setActiveView, setViewParam, restoreView, modalBack,
    pendingEventLink, setPendingEventLink,
    isMobile, setIsMobile,
    navOrder, setNavOrder,
    loading, setLoading,
    timeFormat, setTimeFormat,
    compactDashboard, setCompactDashboard, showNotificationBadge, setShowNotificationBadge,
    loadNavOrder: loadNavOrderWrapped,
    // Cross-domain
    switchFamily,
    enterDemo,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
