import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cake, CalendarDays, Check, ChevronDown, CircleAlert, PanelRightClose, PanelRightOpen, Utensils, X } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useUndo, useWithoutDeleted } from '../../contexts/UndoContext';
import { useCurrentShoppingLists, useFinishDeletions } from '../../hooks/useShopping';
import { useTasks } from '../../hooks/useTasks';
import { useCurrentMinute } from '../../hooks/useCurrentMinute';
import { useDayPlan } from '../../hooks/useDayPlan';
import { usePlannerLayout } from '../../hooks/useResponsiveUI';
import { useLoadStatus } from '../../hooks/useLoadStatus';
import { useShoppingListRefresh } from '../../hooks/useShoppingListRefresh';
import { useSwipeActions } from '../../hooks/useSwipeActions';
import { apiConvertQuickCapture, apiDismissQuickCapture, apiListMealPlans, apiListSchoolTimetables } from '../../lib/api';
import { t } from '../../lib/i18n';
import { NO_HIDDEN_AREAS } from '../../lib/navigation';
import { calendarEventStyle } from '../../lib/calendar-colors';
import { buildToday } from '../../lib/today/buildToday';
import { clock, dayLabel, isoDate } from '../../lib/today/todayFormat';
import { peekHandOff, takeHandOff } from '../../lib/handoff';
import { OVERDUE_FOLD_LIMIT } from '../../lib/taskGroups';
import ListPlaceholder from '../ListPlaceholder';
import MemberAvatar from '../MemberAvatar';
import SwipeReveal, { swipeStyle } from '../SwipeReveal';
import PersonFilter from '../PersonFilter';
import RewardsDashboardWidget from '../RewardsDashboardWidget';
import TaskGroup from '../TaskGroup';
import TaskRow, { TaskMeta } from '../TaskRow';
import { SetupChecklist, useSetupChecklist } from './SetupChecklist';
import KidsToday from './KidsToday';
import CalendarDialog from '../calendar/CalendarDialog';
import { requestClose } from '../ModalDialog';
import EventDetails from '../calendar/EventDetails';
import { handOff } from '../../lib/viewHandoff';

const DAYS = 7;

function openShopping(setActiveView, { listId = null, trip = false } = {}) {
  try {
    if (trip) sessionStorage.setItem('tribu_shopping_trip', '1');
    else sessionStorage.removeItem('tribu_shopping_trip');
  } catch { /* private mode */ }
  if (listId != null) handOff('tribu_shopping_list', listId);
  setActiveView('shopping');
}

function openCalendarDay(setActiveView, iso, time) {
  const [year, month, day] = iso.split('-').map(Number);
  const [hour, minute] = (time || '08:00').split(':').map(Number);
  handOff('tribu_calendar_focus', new Date(year, month - 1, day, hour, minute).toISOString());
  setActiveView('calendar');
}

function People({ ids, members, messages }) {
  if (!ids.length) return null;
  if (members.length > 2 && ids.length >= members.length) {
    return <span className="today-people-all">{t(messages, 'module.tasks.all')}</span>;
  }
  const people = ids.map((id) => members.find((member) => Number(member.user_id) === Number(id))).filter(Boolean);
  return (
    <span className="today-people" role="img" aria-label={people.map((member) => member.display_name).join(', ')}>
      {people.slice(0, 3).map((member) => (
        <MemberAvatar key={member.user_id} member={member} index={members.indexOf(member)} size={24} />
      ))}
      {people.length > 3 && <span className="today-people-more">+{people.length - 3}</span>}
    </span>
  );
}

function TodayRow({ item, task, past = false, ctx }) {
  const { messages, locale, timeFormat, members, setActiveView, toggleTask, canComplete, openEvent } = ctx;
  const title = item.kind === 'birthday'
    ? t(messages, 'module.today.birthday').replace('{name}', item.title)
    : item.title;
  const open = () => {
    if (item.kind === 'event') openEvent(item);
    else setActiveView({ task: 'tasks', meal: 'meal_plans', birthday: 'contacts' }[item.kind]);
  };
  // Tribu 2.0 (N-4): swipe right to finish a task, as in the task list.
  const swipeable = Boolean(task) && !item.done && canComplete(task);
  const { offset, handlers } = useSwipeActions({
    enabled: swipeable,
    onSwipeRight: swipeable ? () => toggleTask(task) : undefined,
  });
  const row = (
    <div className={`today-row today-row-${item.kind}${past ? ' past' : ''}${item.done ? ' done' : ''}${swipeable ? ' swipe-slide' : ''}`} style={swipeStyle(offset)} {...(swipeable ? handlers : {})}>
      <span className="today-row-time">
        {item.kind === 'meal' ? t(messages, `module.meal_plans.slot.${item.slot}`) : clock(item.time, locale, timeFormat)}
        {item.endTime && <small>{clock(item.endTime, locale, timeFormat)}</small>}
      </span>
      {item.kind === 'task' ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={item.done}
          className={`task-row-check${item.done ? ' checked' : ''}`}
          aria-label={t(messages, 'aria.mark_task').replace('{title}', item.title)}
          disabled={!task || !canComplete(task)}
          onClick={() => task && toggleTask(task)}
        >
          {item.done && <Check size={14} aria-hidden="true" />}
        </button>
      ) : (
        <span className={`today-row-mark today-row-mark-${item.kind}`} aria-hidden="true">
          {item.kind === 'event' && <span className="today-row-dot" style={calendarEventStyle({ color: item.color, assigned_to: item.people }, members)} />}
          {item.kind === 'meal' && <Utensils size={16} />}
          {item.kind === 'birthday' && <Cake size={16} />}
        </span>
      )}
      <div className="today-row-body">
        <button type="button" className="today-row-main" onClick={open}>
          <span className="today-row-title">{title}</span>
          {item.done && <span className="task-row-meta">{t(messages, 'module.tasks.done')}</span>}
          {task && <TaskMeta task={task} />}
        </button>
        <People ids={item.people} members={members} messages={messages} />
      </div>
    </div>
  );
  if (!swipeable) return <li>{row}</li>;
  return (
    <li className="swipe-shell">
      <SwipeReveal offset={offset} right={{ icon: <Check size={18} />, label: t(messages, 'module.tasks.done'), tone: 'success' }} />
      {row}
    </li>
  );
}

// The open quick notes, each with where it can go.
function NoteList({ items, onMove }) {
  const { members, messages } = useApp();
  const [busyId, setBusyId] = useState(null);
  const run = async (item, destination) => {
    setBusyId(item.id);
    try {
      await onMove(item, destination);
    } finally {
      setBusyId(null);
    }
  };
  // A child's entry is a suggestion (Tribu 2.0, E5).
  const suggestedBy = (item) => {
    if (!item.suggested_by_user_id) return '';
    const member = members.find((m) => Number(m.user_id) === Number(item.suggested_by_user_id));
    return member?.display_name?.split(' ')[0] || '';
  };
  return (
    <section className="today-hint" aria-label={t(messages, 'module.calendar.mockup.notes')}>
      <ul className="today-inbox">
        {items.map((item) => (
          <li key={item.id}>
            <span className="today-inbox-text">
              {item.text}
              {suggestedBy(item) && (
                <small>{t(messages, 'module.today.suggested_by').replace('{name}', suggestedBy(item))}</small>
              )}
            </span>
            <span className="today-inbox-actions">
              <button type="button" disabled={busyId === item.id} onClick={() => run(item, 'task')}>
                {t(messages, 'module.dashboard.quick_capture_to_task')}
              </button>
              <button type="button" disabled={busyId === item.id} onClick={() => run(item, 'shopping')}>
                {t(messages, 'module.dashboard.quick_capture_to_shopping')}
              </button>
              <button type="button" disabled={busyId === item.id} aria-label={t(messages, 'module.dashboard.quick_capture_dismiss')} onClick={() => run(item, null)}>
                <X size={16} aria-hidden="true" />
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function countOpenShopping(lists) {
  return (Array.isArray(lists) ? lists : []).reduce((sum, list) => {
    if (!list) return sum;
    if (typeof list.item_count === 'number' || typeof list.checked_count === 'number') {
      return sum + Math.max(0, Number(list.item_count || 0) - Number(list.checked_count || 0));
    }
    return sum + (Array.isArray(list.items) ? list.items : []).filter((item) => !item?.checked && !item?.is_checked).length;
  }, 0);
}

// Today (Tribu 2.0): what is overdue first, then the day as one timeline,
// tomorrow, and the rest of the week in a line per day.
export default function TodayView({ onOpenCapture } = {}) {
  const {
    summary, me, members = [], events = [], mealPlans = [], quickCaptureInbox, quickCaptureTotal = 0, familyId,
    families, setActiveView, messages, lang, timeFormat, isChild, isAdmin, isMobile, demoMode, loadState = {},
    setTasks, setShoppingLists, setQuickCaptureInbox,
    loadQuickCaptureInbox, loadTasks, loadShoppingLists, hiddenAreas = NO_HIDDEN_AREAS,
  } = useApp();
  const { defer, reportFailure } = useUndo();
  const shoppingLists = useCurrentShoppingLists();
  const finishDeletions = useFinishDeletions();
  const tk = useTasks();
  const now = useCurrentMinute();
  const today = isoDate(now);
  const locale = lang || 'en';
  // The family hub opens someone's day.
  const [memberId, setMemberId] = useState(() => peekHandOff('today_member') ?? null);
  useEffect(() => { takeHandOff('today_member'); }, []);
  const [sideClosed, setSideClosed] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [meals, setMeals] = useState({ key: null, items: [] });
  const [school, setSchool] = useState({ key: null, plans: [] });
  const mealsKey = !demoMode && !isChild && familyId && !hiddenAreas.includes('meal_plans') ? `${familyId}:${today}` : null;
  const mealStatus = useLoadStatus(mealsKey);
  const { events: dayEvents, loading, failed, retry } = useDayPlan(today, DAYS);
  const schoolKey = isChild && !demoMode && familyId && me?.user_id != null && !hiddenAreas.includes('school_timetables')
    ? `${familyId}:${me.user_id}`
    : null;

  const loadMeals = useCallback(async () => {
    if (!mealsKey) return;
    const finish = mealStatus.begin();
    const { ok, data } = await apiListMealPlans(familyId, today, today).catch(() => ({ ok: false }));
    const loaded = finish(ok && Array.isArray(data));
    // Undefined for an outdated answer. A failure keeps the key, so a retry leaves the day in place.
    if (loaded !== undefined) setMeals({ key: mealsKey, items: loaded ? data : [] });
  }, [mealsKey, familyId, today, mealStatus.begin]);

  useEffect(() => { loadMeals(); }, [loadMeals]);

  useEffect(() => {
    if (!schoolKey) return undefined;
    let cancelled = false;
    apiListSchoolTimetables(familyId).then((res) => {
      if (cancelled || !res?.ok || !Array.isArray(res.data)) return;
      const plans = res.data.filter((plan) => (
        Number(plan.family_id) === Number(familyId)
        && Array.isArray(plan.assigned_member_user_ids)
        && plan.assigned_member_user_ids.map(Number).includes(Number(me.user_id))
      ));
      setSchool({ key: schoolKey, plans });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [schoolKey, familyId, me?.user_id]);

  const dayMeals = demoMode ? mealPlans : meals.key === mealsKey ? meals.items : [];
  const schoolPlans = schoolKey && school.key === schoolKey ? school.plans : [];

  const day = useMemo(() => buildToday({
    now,
    events: dayEvents,
    tasks: tk.visibleTasks,
    meals: dayMeals,
    birthdays: summary?.upcoming_birthdays || [],
    members,
    // Children see only their own day (Tribu 2.0, F5).
    memberId: isChild ? me?.user_id ?? null : memberId,
    isChild,
    days: DAYS,
  }), [now, dayEvents, tk.visibleTasks, dayMeals, summary, members, memberId, isChild, me]);

  const setup = useSetupChecklist({
    familyId, demoMode, isChild, isAdmin, members, events, tasks: tk.visibleTasks, shoppingLists, messages, setActiveView,
  });
  const openNotes = useMemo(() => (Array.isArray(quickCaptureInbox) ? quickCaptureInbox : [])
    .filter((item) => item && (!item.status || item.status === 'open')), [quickCaptureInbox]);
  const inboxItems = useWithoutDeleted('note', openNotes);
  const noteCount = Math.max(inboxItems.length, quickCaptureTotal - (openNotes.length - inboxItems.length));
  const notesFailed = loadState.quickCaptureInbox === 'failed';
  const hasNotes = noteCount > 0 || notesFailed;
  const notesShown = notesOpen && (hasNotes || loadState.quickCaptureInbox === 'loading');
  // Closed with the last note, so that a new one does not open the panel again.
  if (notesOpen && !notesShown) setNotesOpen(false);
  const shoppingCount = countOpenShopping(shoppingLists);
  const shoppingTime = now.getHours() >= 15 || now.getDay() === 6;
  // Someone else out shopping right now (Tribu 2.0, L4).
  const shopperList = (Array.isArray(shoppingLists) ? shoppingLists : [])
    .find((list) => list?.shopper && Number(list.shopper.user_id) !== Number(me?.user_id));
  const shopper = shopperList?.shopper || null;
  const hasShopper = Boolean(shopper);
  const showTrip = !isMobile && !hasShopper && shoppingTime && shoppingCount > 0;
  // Leave room for the evening shopping shortcut without splitting the toolbar.
  const { ref: layoutRef, compact } = usePlannerLayout(showTrip ? 960 : 840);
  const refreshLists = !demoMode && !isChild && familyId ? loadShoppingLists : null;
  useShoppingListRefresh(refreshLists);
  const minute = Math.floor(now.getTime() / 60000);
  const lastMinute = useRef(minute);
  useEffect(() => {
    if (lastMinute.current === minute) return;
    lastMinute.current = minute;
    if (hasShopper && refreshLists && document.visibilityState !== 'hidden') refreshLists()?.catch?.(() => {});
  }, [minute, hasShopper, refreshLists]);

  // A note becomes a task or a shopping item, or is dismissed (no destination).
  const removeNote = (note) => setQuickCaptureInbox((current) => current.filter((entry) => entry.id !== note.id));
  const dismissNote = (note) => defer({
    type: 'note',
    id: note.id,
    group: 'notes',
    value: 'deleted',
    name: note.text,
    message: t(messages, 'module.shopping.item_deleted').replace('{name}', () => note.text),
    countKey: 'toast.deleted_count',
    send: async (...options) => (demoMode ? { ok: true } : apiDismissQuickCapture(note.id, ...options)),
    apply: () => removeNote(note),
    reload: () => loadQuickCaptureInbox?.(familyId),
  });
  const moveNote = async (note, destination) => {
    if (!destination) return dismissNote(note);
    if (demoMode) {
      const created = { id: Date.now(), created_at: now.toISOString() };
      if (destination === 'task') setTasks((current) => [{ ...created, title: note.text, status: 'open', priority: 'normal' }, ...current]);
      if (destination === 'shopping') {
        const newList = { id: created.id, name: t(messages, 'module.shopping.name'), items: [], item_count: 0, checked_count: 0 };
        setShoppingLists(([list = newList, ...rest]) => [{
          ...list,
          items: [...list.items, { ...created, list_id: list.id, name: note.text, spec: null, checked: false }],
          item_count: list.item_count + 1,
        }, ...rest]);
      }
      removeNote(note);
      return;
    }
    // The server puts notes on the oldest list of this name.
    const quickList = shoppingLists.find((list) => list.name === 'Quick capture');
    if (destination === 'shopping' && !await finishDeletions(quickList?.id, [note.text])) return;
    const { ok } = await apiConvertQuickCapture(note.id, { destination }).catch(() => ({ ok: false }));
    if (!ok) {
      reportFailure([note.text]);
      return;
    }
    const reload = { task: loadTasks, shopping: loadShoppingLists }[destination];
    await Promise.allSettled([loadQuickCaptureInbox?.(familyId), reload?.(familyId)]);
  };
  const tasksById = new Map(tk.visibleTasks.map((task) => [task.id, task]));
  const canComplete = (task) => !isChild || (me?.user_id != null && String(task.assigned_to_user_id) === String(me.user_id));
  // Tribu 2.0 (K5): an event opens its details over Today.
  const [eventSheet, setEventSheet] = useState(null);
  const openEvent = (item) => {
    const matches = dayEvents.filter((event) => String(event.id) === String(item.id));
    const event = matches.find((entry) => String(entry.starts_at || '').startsWith(item.date)) || matches[0];
    if (event) setEventSheet({ event, item });
    else openCalendarDay(setActiveView, item.date, item.time);
  };
  const ctx = {
    messages, locale, timeFormat, members, setActiveView, toggleTask: tk.toggleTask, canComplete, openEvent,
  };
  const hasTimed = day.today.some((item) => item.time || item.kind === 'meal');
  const heroName = me?.display_name?.split(' ')[0]
    || (Array.isArray(families) ? families.find((family) => String(family.family_id) === String(familyId))?.family_name : null)
    || '';
  const nowLabel = clock(`${now.getHours()}:${now.getMinutes()}`, locale, timeFormat);

  const rows = [];
  day.today.forEach((item, index) => {
    if (hasTimed && index === day.nowIndex) rows.push(<NowMarker key="now" label={nowLabel} messages={messages} />);
    rows.push(
      <TodayRow
        // Stable while the week's events load, so rows are not remounted.
        key={`${item.kind}-${item.id ?? item.title}-${item.time ?? ''}`}
        item={item}
        task={item.kind === 'task' ? tasksById.get(item.id) : null}
        past={index < day.nowIndex && Boolean(item.time || item.kind === 'meal') && !(item.kind === 'task' && !item.done)}
        ctx={ctx}
      />,
    );
  });
  if (hasTimed && day.nowIndex >= day.today.length) rows.push(<NowMarker key="now" label={nowLabel} messages={messages} />);

  const [tomorrow, later] = day.week[0]?.date === isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
    ? [day.week[0], day.week.slice(1)]
    : [null, day.week];

  const sideLabel = [
    later.length > 0 && t(messages, 'module.today.week'),
    !hiddenAreas.includes('rewards') && t(messages, 'module.rewards.name'),
  ].filter(Boolean).join(', ');
  const sideOpen = isMobile || !sideClosed;
  const barLoading = !demoMode && !isChild && (loadState.members === 'loading' || loadState.shoppingLists === 'loading');
  const todayLoading = loading || barLoading || (mealStatus.loading && meals.key !== mealsKey);
  const pending = todayLoading || mealStatus.loading;
  const retryFailed = () => {
    if (failed) retry();
    if (mealStatus.failed) loadMeals();
  };
  const placeholder = (pending || failed || mealStatus.failed) && <ListPlaceholder failed={!pending} onRetry={retryFailed} messages={messages} />;
  if (isChild) {
    return (
      <KidsToday
        day={loading ? { today: [], overdue: [] } : day}
        placeholder={placeholder}
        tasksById={tasksById}
        toggleTask={tk.toggleTask}
        canComplete={canComplete}
        name={heroName}
        now={now}
        locale={locale}
        timeFormat={timeFormat}
        messages={messages}
        showRewards={!hiddenAreas.includes('rewards')}
        schoolPlans={schoolPlans}
        onOpenRewards={() => setActiveView('rewards')}
        onSuggest={onOpenCapture}
      />
    );
  }

  return (
    <div className="today-page" ref={layoutRef}>
      <header className="today-head">
        <div>
          <h1>{t(messages, 'module.today.title')}</h1>
          <p>{now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        </div>
      </header>

      {barLoading ? <div className="skeleton today-skeleton-bar" aria-hidden="true" /> : (
        <div className="today-bar">
          <PersonFilter
            members={members}
            value={memberId}
            onChange={setMemberId}
            label={t(messages, 'module.today.filter')}
            messages={messages}
            compact={isMobile || compact}
            showInitials={false}
          />
          <div className="today-actions">
            <button type="button" className="today-quick" onClick={() => openShopping(setActiveView)}>
              {t(messages, 'module.shopping.name')} {shoppingCount > 0 && <span className="today-count">{shoppingCount}</span>}
            </button>
            {showTrip && (
              <button type="button" className="today-hint-action" onClick={() => openShopping(setActiveView, { trip: true })}>
                {t(messages, 'module.today.shopping_start')}
              </button>
            )}
            <button type="button" className="today-quick" aria-expanded={notesShown} aria-controls={notesShown ? 'today-notes' : undefined} disabled={!hasNotes && !notesShown} onClick={() => setNotesOpen(!notesShown)}>
              {t(messages, 'module.calendar.mockup.notes')} {notesFailed ? <CircleAlert size={18} role="img" aria-label={t(messages, 'toast.error')} /> : noteCount > 0 && <span className="today-count">{noteCount}</span>}
            </button>
            {!isMobile && !todayLoading && sideLabel && (
              <button
                type="button"
                className="today-panel-toggle"
                aria-label={sideLabel}
                title={sideLabel}
                aria-controls="today-side"
                aria-expanded={sideOpen}
                onClick={() => setSideClosed(!sideClosed)}
              >
                {sideOpen ? <PanelRightClose size={18} aria-hidden="true" /> : <PanelRightOpen size={18} aria-hidden="true" />}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="today-main">
        {!todayLoading && (setup.show || notesShown || hasShopper) && (
          <div className="today-hints">
            {notesShown && (
              <div id="today-notes">
                {inboxItems.length > 0
                  ? <NoteList items={inboxItems} onMove={moveNote} />
                  : <ListPlaceholder failed={notesFailed} onRetry={() => loadQuickCaptureInbox(familyId)} messages={messages} />}
              </div>
            )}
            {hasShopper && (
              <section className="today-hint" aria-label={t(messages, 'module.shopping.name')}>
                <div className="today-hint-head">
                  <span className="today-hint-text">
                    {`${t(messages, 'module.shopping.shopper_now').replace('{name}', shopper.display_name?.split(' ')[0] || shopper.display_name)}\u00a0· ${shopperList.name}`}
                  </span>
                  <button type="button" className="today-hint-action" onClick={() => openShopping(setActiveView, { listId: shopperList.id })}>
                    {t(messages, 'module.today.shopping_view')}
                  </button>
                </div>
              </section>
            )}
            {setup.show && (
              <section className="today-hint" aria-label={t(messages, 'module.dashboard.setup_checklist_title')}>
                <div className="today-hint-head">
                  <span className="today-hint-text">
                    {t(messages, 'module.today.setup_hint').replace('{completed}', setup.completed).replace('{total}', setup.total)}
                  </span>
                  <button type="button" className="today-hint-action" aria-expanded={setupOpen} onClick={() => setSetupOpen((value) => !value)}>
                    {t(messages, 'module.today.setup_continue')}
                    <ChevronDown size={14} className={setupOpen ? 'open' : ''} aria-hidden="true" />
                  </button>
                </div>
                {setupOpen && (
                  <SetupChecklist steps={setup.steps} completed={setup.completed} total={setup.total} messages={messages} onDismiss={setup.dismiss} />
                )}
              </section>
            )}
          </div>
        )}

        {placeholder}
        {!todayLoading && (
          <>
            {day.overdue.length > 0 && (
              <TaskGroup
                name="overdue"
                label={t(messages, 'module.tasks.overdue')}
                count={day.overdue.length}
                foldable={day.overdue.length > OVERDUE_FOLD_LIMIT}
              >
                {day.overdue.map((item) => (
                  <TaskRow
                    key={item.id}
                    task={tasksById.get(item.id)}
                    group="overdue"
                    onToggle={tk.toggleTask}
                    onOpen={() => setActiveView('tasks')}
                  />
                ))}
              </TaskGroup>
            )}

            {(!placeholder || day.today.length > 0) && (
              <section className="today-day" aria-label={t(messages, 'module.today.title')}>
                <h2 className="today-section-head">{t(messages, 'module.responsive.agenda')}</h2>
                {day.today.length > 0 ? (
                  <ol className="today-list">{rows}</ol>
                ) : (
                  <div className="today-empty">
                    <span>{t(messages, 'module.today.empty')}</span>
                    {typeof onOpenCapture === 'function' && (
                      <button type="button" className="today-add" onClick={onOpenCapture}>{t(messages, 'module.today.empty_action')}</button>
                    )}
                  </div>
                )}
              </section>
            )}

            {tomorrow && (
              <section className="today-day" aria-labelledby="today-tomorrow-title">
                <h2 id="today-tomorrow-title" className="today-section-head">
                  {t(messages, 'display.stage.tomorrow')}, <span className="today-subdate">{Object.values(dayLabel(tomorrow.date, locale, 'long')).join(' ')}</span>
                </h2>
                <ol className="today-list">
                  {tomorrow.items.map((item) => (
                    <TodayRow
                      key={`${item.kind}-${item.id ?? item.title}-${item.time ?? ''}`}
                      item={{ ...item, endTime: null }}
                      task={item.kind === 'task' ? tasksById.get(item.id) : null}
                      ctx={ctx}
                    />
                  ))}
                </ol>
              </section>
            )}
          </>
        )}
      </div>

      {!todayLoading && sideLabel && (
        <aside id="today-side" className="today-side" hidden={!sideOpen}>
          {later.length > 0 && (
            <section className="today-week" aria-labelledby="today-week-title">
              <h2 id="today-week-title" className="today-section-head">{t(messages, 'module.today.week')}</h2>
              <ul>
                {later.map((entry) => {
                  const label = dayLabel(entry.date, locale, 'short', 'short');
                  return (
                    <li key={entry.date}>
                      <button type="button" className="today-week-day" onClick={() => openCalendarDay(setActiveView, entry.date)}>
                        <time className="today-week-label" dateTime={entry.date}><strong>{label.weekday}</strong>{label.date}</time>
                        <span className="today-week-items">
                          {entry.items.map((item, index) => (
                            <span key={`${item.kind}-${item.id ?? item.title}-${index}`} className={`today-week-item today-week-${item.kind}`}>
                              <span>{item.kind === 'birthday' ? t(messages, 'module.today.birthday').replace('{name}', item.title) : item.title}</span>
                              {item.time && <time dateTime={item.time}>{clock(item.time, locale, timeFormat)}</time>}
                            </span>
                          ))}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {!hiddenAreas.includes('rewards') && <RewardsDashboardWidget />}
        </aside>
      )}
      {eventSheet && (
        <CalendarDialog
          title={t(messages, 'module.dashboard.quick_event')}
          guardInput={false}
          messages={messages}
          onClose={() => setEventSheet(null)}
          actions={(
            <>
              <button type="button" className="tc-btn" onClick={requestClose}>
                {t(messages, 'close')}
              </button>
              <button
                type="button"
                className="tc-btn primary"
                onClick={(event) => requestClose(event, () => openCalendarDay(setActiveView, eventSheet.item.date, eventSheet.item.time))}
              >
                <CalendarDays size={15} />
                {t(messages, 'module.today.show_in_calendar')}
              </button>
            </>
          )}
        >
          <EventDetails
            event={eventSheet.event}
            members={members}
            messages={messages}
            locale={locale}
            timeFormat={timeFormat}
            onAssigned={!isChild ? (assigned_to) => setEventSheet((cur) => (
              cur?.event === eventSheet.event ? { ...cur, event: { ...cur.event, assigned_to } } : cur
            )) : undefined}
          />
        </CalendarDialog>
      )}
    </div>
  );
}

function NowMarker({ label, messages }) {
  return (
    <li className="today-now" aria-label={`${t(messages, 'module.today.now')} ${label}`}>
      <span className="today-row-time">{label}</span>
      <span className="today-now-line" aria-hidden="true" />
    </li>
  );
}
