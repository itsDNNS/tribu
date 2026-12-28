import ResponsiveUI from './responsive/ResponsiveUI';
import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { ChevronLeft, ChevronRight, Users } from 'lucide-react';
import SearchOverlay from './SearchOverlay';
import ModalDialog from './ModalDialog';
import { useApp } from '../contexts/AppContext';
import { useToast } from '../contexts/ToastContext';
import { t } from '../lib/i18n';
import { announce } from '../lib/announce';
import { resolveLaunchAction, resolveSharedText } from '../lib/navigationState';
import { eventReminderTarget, openEventLink } from '../lib/reminderMute';
import { localeForLang } from '../lib/dates';
import { useCurrentMinute } from '../hooks/useCurrentMinute';
import { useCurrentTasks } from '../hooks/useTasks';
import { useCurrentShoppingLists } from '../hooks/useShopping';
import { useKeepFocus } from '../hooks/useKeepFocus';
import { ACCOUNT_NAV_KEYS, isNavItemVisible, NAV_GROUPS, NAV_ITEM_META, navGroupOf, navKeyOf, NO_HIDDEN_AREAS } from '../lib/navigation';
import AppHeader from './shell/AppHeader';
import { useModalStack } from '../contexts/ModalStackContext';
import SubNav from './shell/SubNav';
import { prefetchViewsWhenIdle, views } from './shell/views';
import ListPlaceholder from './ListPlaceholder';
import NotificationCenter from './NotificationCenter';

// While the family loads: the shape of Today, its header, bar and first list.
function TodaySkeleton({ messages }) {
  return (
    <div className="today-page today-skeleton">
      <div className="today-skeleton-head">
        <div className="skeleton skeleton-text lg" />
        <div className="skeleton skeleton-text sm" />
      </div>
      <div className="today-main">
        <div className="skeleton today-skeleton-bar" />
        <ListPlaceholder messages={messages} />
      </div>
    </div>
  );
}

export default function AppShell() {
  const { activeView, setActiveView, restoreView, isMobile, isAdmin, isChild, messages, me, familyId, families, switchFamily, pendingEventLink, setPendingEventLink, lang, demoMode, loading, navOrder, hiddenAreas = NO_HIDDEN_AREAS } = useApp();
  const { error: toastError } = useToast();
  const tasks = useCurrentTasks();
  const shoppingLists = useCurrentShoppingLists();
  const [mobileSheet,setMobileSheet] = useState(null);
  const [createRequest,setCreateRequest] = useState(null);
  const [createKind, setCreateKind] = useState(null);
  const [sharedText, setSharedText] = useState('');
  useEffect(()=>{setMobileSheet(null);setCreateRequest(null);},[familyId]);

  // The sign-in page may have been scrolled; the app starts at its top.
  useEffect(() => { if (window.scrollY) window.scrollTo(0, 0); }, []);

  // Home screen shortcuts (Tribu 2.0, N-3): start shopping or open "+" on
  // a kind, once the family has loaded.
  const launchHandled = useRef(false);
  useEffect(() => {
    if (launchHandled.current || loading || !me) return;
    launchHandled.current = true;
    // Opened from a reminder's "Don't remind me" for a series.
    const eventLink = eventReminderTarget(window.location.search);
    if (eventLink?.choose) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
      setPendingEventLink(eventLink);
      return;
    }
    const action = resolveLaunchAction(window.location.search);
    const shared = resolveSharedText(window.location.search);
    if (!action && !shared) return;
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
    // Shared from another app (Tribu 2.0, N-5): "+" opens with the text.
    if (shared) {
      setSharedText(shared);
      setMobileSheet('new');
      return;
    }
    if (action === 'shopping-trip') {
      try { sessionStorage.setItem('tribu_shopping_trip', '1'); } catch { /* private mode */ }
      setActiveView('shopping');
    } else if (!isChild) {
      setCreateKind(action === 'new-event' ? 'event' : 'shopping');
      setMobileSheet('new');
    }
  }, [loading, me, isChild, setActiveView]);
  // An event link (from the address or the service worker) once the
  // families are known, so it can switch to the event's family.
  useEffect(() => {
    if (!pendingEventLink || loading || !me || !families?.length) return;
    setPendingEventLink(null);
    openEventLink(pendingEventLink, {
      setActiveView, switchFamily, familyId, families,
      onError: () => toastError(t(messages, 'toast.error')),
    });
  }, [pendingEventLink, loading, me, families]);
  useEffect(() => {
    if (mobileSheet === 'new') return;
    setCreateKind(null);
    setSharedText('');
  }, [mobileSheet]);
  const [collapsed, setCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [notifPanelOpen, setNotifPanelOpen] = useState(false);
  const bellBtnRef = useRef(null);

  useKeepFocus();
  const modalOpen = Boolean(useModalStack()?.topModal);
  // Ctrl+K / Cmd+K keyboard shortcut for search
  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        // Never over another dialog: what is entered there comes first.
        if (modalOpen && !searchOpen) return;
        setSearchQuery('');
        setSearchOpen(!searchOpen);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [modalOpen, searchOpen]);

  useEffect(()=>{
    // Tasks open their own dialog from createRequest; shopping focuses its field.
    if(!createRequest || createRequest.kind!=='shopping')return;
    const frame=requestAnimationFrame(()=>{
      document.querySelector('#main-content .shop-add-form input, #main-content .shopping-item-suggest-field .quick-add-input')?.focus();
      setCreateRequest(null);
    });
    return ()=>cancelAnimationFrame(frame);
  },[activeView,createRequest]);
  const adminBlocked = NAV_ITEM_META[activeView]?.adminOnly && !isAdmin;
  const renderedView = hiddenAreas.includes(activeView) || adminBlocked ? 'dashboard' : activeView;
  const ActiveComponent = views[renderedView] || views.dashboard;
  useEffect(() => (loading ? undefined : prefetchViewsWhenIdle()), [loading]);
  // Opens a create form in its area, as the "+" sheet does.
  const openCreateForm = (kind) => {
    const route = { event: 'calendar', task: 'tasks', shopping: 'shopping', meal: 'meal_plans' }[kind];
    navigate(route);
    setCreateRequest({ kind, id: Date.now() });
  };
  const openTaskCount = tasks.filter((tk) => tk.status === 'open').length;
  const totalUnchecked = shoppingLists.reduce((sum, l) => sum + (l.item_count - l.checked_count), 0);


  // Item registry: all possible nav items keyed by their route key
  const itemRegistry = useMemo(() => {
    const registry = {};
    for (const [key, meta] of Object.entries(NAV_ITEM_META)) {
      if (!isNavItemVisible(key, { isAdmin, isChild, demoMode, hiddenAreas })) continue;
      const item = { key, icon: meta.icon, label: t(messages, meta.labelKey) };
      if (key === 'shopping') item.badge = totalUnchecked || null;
      if (key === 'tasks') item.badge = openTaskCount || null;
      registry[key] = item;
    }
    return registry;
  }, [messages, totalUnchecked, openTaskCount, isAdmin, isChild, demoMode, hiddenAreas]);

  // A hidden or admin-only area (a bookmark, another device) opens Today instead,
  // in the same history entry, so Back does not return to it.
  useEffect(() => {
    if (!loading && families?.length && renderedView !== activeView) restoreView(renderedView);
  }, [renderedView, activeView, loading, families, restoreView]);

  const accountItems = useMemo(
    () => ACCOUNT_NAV_KEYS.map((key) => itemRegistry[key]).filter(Boolean),
    [itemRegistry],
  );

  const navIndex = useMemo(() => {
    return new Map(navOrder.map((key, index) => [key, index]));
  }, [navOrder]);

  // Areas within a group follow the saved navigation order.
  const navGroups = useMemo(() => {
    return NAV_GROUPS
      .map((group) => ({
        ...group,
        label: t(messages, group.labelKey, group.fallback),
        items: group.itemKeys
          .filter((key) => key in itemRegistry)
          // A group's own overview stays first; its pages follow the order.
          .sort((a, b) => (b === group.pinned) - (a === group.pinned) || (navIndex.get(a) ?? 999) - (navIndex.get(b) ?? 999))
          .map((key) => itemRegistry[key]),
      }))
      .filter((group) => group.items.length > 0);
  }, [itemRegistry, messages, navIndex]);

  const navigate = useCallback((key) => {
    setActiveView(key);
    const item = itemRegistry[key];
    if (item) announce(item.label);
  }, [setActiveView, itemRegistry]);

  // A group opens the page used last in it.
  const lastInGroup = useRef({});
  useEffect(() => {
    const group = navGroupOf(activeView);
    if (group) lastInGroup.current[group.key] = activeView;
  }, [activeView]);
  const openGroup = useCallback((group) => {
    const last = lastInGroup.current[group.key];
    navigate(group.items.some((item) => item.key === last) ? last : group.items[0].key);
  }, [navigate]);

  function closeNotifPanel() {
    setNotifPanelOpen(false);
    bellBtnRef.current?.focus();
  }

  // Pages opened from another page count as that page.
  const navKey = navKeyOf(renderedView);
  const activeGroup = navGroups.find((group) => group.items.some((item) => item.key === navKey)) || null;
  const now = useCurrentMinute();
  const greetingKey = `module.dashboard.greeting_${now.getHours() < 12 ? 'morning' : now.getHours() < 18 ? 'afternoon' : 'evening'}`;
  const firstName = me?.display_name?.split(' ')[0] || '';
  // Children are greeted as on their Today (Tribu 2.0, F5); for everyone else
  // Today's title is the date, below the greeting.
  const showsDate = renderedView === 'dashboard' && !(isChild && firstName);
  const headerTitle = renderedView === 'dashboard'
    ? showsDate
      ? now.toLocaleDateString(localeForLang(lang), { weekday: 'short', day: 'numeric', month: 'long' })
      : t(messages, 'module.kids.hello').replace('{name}', firstName)
    : activeGroup?.label || itemRegistry[renderedView === 'admin' ? 'settings' : renderedView]?.label || '';
  useEffect(() => {
    if (!collapsed || isMobile) return undefined;
    function dismissHint(event) {
      if (event.key !== 'Escape') return;
      document.querySelectorAll('.sidebar .nav-item:is(:hover, :focus-visible)').forEach((item) => {
        item.dataset.dismissed = 'true';
      });
    }
    document.addEventListener('keydown', dismissHint);
    return () => document.removeEventListener('keydown', dismissHint);
  }, [collapsed, isMobile]);

  const sidebarClass = `sidebar${collapsed && !isMobile ? ' collapsed' : ''}`;

  return (
    <div className="app-shell">
      {/* Sidebar: the same four areas with their pages (R6). */}
      <aside className={sidebarClass} aria-label="Tribu">
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <div className="sidebar-logo">
              <Users size={20} color="white" aria-hidden="true" />
            </div>
            {!collapsed && (
              <div className="sidebar-brand-text">
                <h2>Tribu</h2>
              </div>
            )}
          </div>
          {!isMobile && (
            <button
              className="sidebar-toggle"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? t(messages, 'aria.expand_sidebar') : t(messages, 'aria.collapse_sidebar')}
              aria-expanded={!collapsed}
            >
              {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
          )}
        </div>

        <div className="sidebar-content">
          <nav className="nav-groups" aria-label={t(messages, 'aria.main_navigation')}>
            {navGroups.map((group) => (
              <section className={`nav-section nav-section-${group.key}`} aria-label={group.label} key={group.key}>
                {!collapsed && group.items.length > 1 && <div className="nav-section-label">{group.label}</div>}
                {group.items.map((item) => (
                  <button
                    key={item.key}
                    className={`nav-item${navKey === item.key ? ' active' : ''}`}
                    onClick={() => navigate(item.key)}
                    data-tooltip={item.label}
                    onPointerEnter={(event) => { delete event.currentTarget.dataset.dismissed; }}
                    onFocus={(event) => { delete event.currentTarget.dataset.dismissed; }}
                    aria-current={navKey === item.key ? 'page' : undefined}
                  >
                    <span className="nav-icon" aria-hidden="true"><item.icon size={20} /></span>
                    {/* Collapsed, the label and count stay as the button's accessible name. */}
                    <span className={collapsed ? 'sr-only' : 'nav-label'}>{item.label}</span>
                    {item.badge && <span className={collapsed ? 'sr-only' : 'nav-badge'}>{' '}{item.badge}</span>}
                  </button>
                ))}
              </section>
            ))}

          </nav>
        </div>
      </aside>

      {/* Main */}
      <main id="main-content" className="main-content">
        {!loading && (
          <AppHeader
            title={headerTitle}
            greeting={showsDate ? `${t(messages, greetingKey)}${firstName ? `, ${firstName}` : ''}` : null}
            onSearch={() => setSearchOpen(true)}
            onNotifications={() => setNotifPanelOpen(true)}
            onAccount={() => setMobileSheet('account')}
            onCreate={() => setMobileSheet('new')}
            accountOpen={mobileSheet === 'account'}
            notificationButtonRef={bellBtnRef}
          />
        )}
        {isMobile && !loading && <SubNav group={activeGroup} items={activeGroup?.items || []} activeView={navKey} navigate={navigate} />}

        <div className="view-enter">
          {loading ? <TodaySkeleton messages={messages} /> : (
            <ActiveComponent
              onOpenCapture={() => setMobileSheet('new')}
              onCreateForm={openCreateForm}
              createRequest={createRequest}
              onCreateHandled={()=>setCreateRequest(null)}
            />
          )}
        </div>
      </main>

      <ResponsiveUI
        groups={navGroups}
        openGroup={openGroup}
        accountItems={accountItems}
        navigate={navigate}
        sheet={mobileSheet}
        setSheet={setMobileSheet}
        createKind={createKind}
        sharedText={sharedText}
        onCreate={openCreateForm}
      />

      {/* Notification panel */}
      {notifPanelOpen && (
        <ModalDialog className="ui-modal notif-panel" aria-label={t(messages, 'notifications')} onClose={closeNotifPanel} guardInput={false}>
          <NotificationCenter onClose={closeNotifPanel} />
        </ModalDialog>
      )}

      <SearchOverlay open={searchOpen} areas={[...navGroups.flatMap((group) => group.items), ...accountItems]} initialQuery={searchQuery} onClose={() => { setSearchOpen(false); setSearchQuery(''); }} />
    </div>
  );
}
