import { useLoadStatus } from '../hooks/useLoadStatus';
import { usePlannerLayout } from '../hooks/useResponsiveUI';
import { useCurrentShoppingLists } from '../hooks/useShopping';
import { useCurrentTasks } from '../hooks/useTasks';
import {
  DayStrip,
  WeekPresentation,
  dateKey,
} from './responsive/PlannerUI';
import { eventOccursOn } from '../lib/calendar-dates';
import { calendarEventStyle } from '../lib/calendar-colors';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListChecks,
  Printer,
  ShoppingCart,
  Utensils,
  Cake,
  BookOpen,
  Plus,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import ListPlaceholder from './ListPlaceholder';
import PersonFilter from './PersonFilter';
import { apiGetEvents, apiListMealPlans, apiListRecipes } from '../lib/api';
import { handOff, handoffDate } from '../lib/viewHandoff';
import { startOfWeek, weekStartIndex } from '../lib/dates';
import { parseDate } from '../lib/helpers';
import { t } from '../lib/i18n';

function toIsoDate(date) {
  const d = parseDate(date);
  if (!d) return '';
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

function normalizeDateOnly(value) {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value))
    return value.slice(0, 10);
  return toIsoDate(value) || null;
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function getWeekRange(anchor = new Date(), weekStart) {
  const start = startOfWeek(anchor, weekStartIndex(weekStart));
  const end = addDays(start, 6);
  end.setHours(23, 59, 59, 999);
  return { start, end, startIso: toIsoDate(start), endIso: toIsoDate(end) };
}

function isWithinWeek(value, range) {
  const iso = normalizeDateOnly(value);
  if (!iso) return false;
  return iso >= range.startIso && iso <= range.endIso;
}

function eventDate(event) {
  return event?.starts_at || event?.start || event?.date;
}

function taskDate(task) {
  return task?.due_date || task?.due_at;
}

function mealDate(meal) {
  return meal?.plan_date || meal?.date || meal?.planned_for || meal?.meal_date;
}

function birthdayDate(birthday, range) {
  const startYear = range.start.getFullYear();
  const endYear = range.end.getFullYear();
  const years = [...new Set([startYear, endYear])];
  let monthDay = null;

  if (birthday?.month && birthday?.day) {
    monthDay = `${String(birthday.month).padStart(2, '0')}-${String(birthday.day).padStart(2, '0')}`;
  } else {
    const raw = birthday?.date || birthday?.birthday || birthday?.next_date;
    const iso = normalizeDateOnly(raw);
    if (iso) monthDay = iso.slice(5, 10);
  }

  if (!monthDay) return null;
  return (
    years
      .map((year) => `${year}-${monthDay}`)
      .find(
        (candidate) => candidate >= range.startIso && candidate <= range.endIso,
      ) || `${startYear}-${monthDay}`
  );
}

function openShoppingCount(list) {
  if (
    typeof list?.item_count === 'number' ||
    typeof list?.checked_count === 'number'
  ) {
    return Math.max(
      0,
      Number(list.item_count || 0) - Number(list.checked_count || 0),
    );
  }
  return (Array.isArray(list?.items) ? list.items : []).filter(
    (item) => !item?.checked && !item?.is_checked,
  ).length;
}

// Meals of a day in the order they are eaten.
const SLOT_ORDER = { morning: 0, noon: 1, evening: 2 };

function compareMeals(a, b) {
  const byDate = String(normalizeDateOnly(mealDate(a)) || '').localeCompare(String(normalizeDateOnly(mealDate(b)) || ''));
  return byDate || (SLOT_ORDER[a?.slot] ?? 9) - (SLOT_ORDER[b?.slot] ?? 9);
}

function compareByDate(getter) {
  return (a, b) =>
    String(normalizeDateOnly(getter(a)) || '').localeCompare(
      String(normalizeDateOnly(getter(b)) || ''),
    );
}

function asStringId(value) {
  return value === null || value === undefined || value === ''
    ? null
    : String(value);
}

function assignedListMatches(assignedTo, selectedMemberId) {
  if (!selectedMemberId) return true;
  if (!assignedTo || assignedTo === 'all') return true;
  if (Array.isArray(assignedTo))
    return assignedTo.map(String).includes(selectedMemberId);
  return String(assignedTo) === selectedMemberId;
}

function assignedUserMatches(value, selectedMemberId) {
  if (!selectedMemberId) return true;
  const assigned = asStringId(value);
  return !assigned || assigned === selectedMemberId;
}

const SECTION_CONFIG = [
  { key: 'events', labelKey: 'module.weekly_plan.events', icon: CalendarDays },
  { key: 'tasks', labelKey: 'module.weekly_plan.tasks', icon: ListChecks },
  { key: 'meals', labelKey: 'module.weekly_plan.meals', icon: Utensils },
  { key: 'birthdays', labelKey: 'module.weekly_plan.birthdays', icon: Cake },
  {
    key: 'shopping',
    labelKey: 'module.weekly_plan.shopping',
    icon: ShoppingCart,
  },
];

export function buildWeeklyPlanSections({
  range,
  events = [],
  tasks = [],
  meals = [],
  birthdays = [],
  shoppingLists = [],
  memberId = '',
}) {
  const selectedMemberId = asStringId(memberId);
  const openShopping = (Array.isArray(shoppingLists) ? shoppingLists : [])
    .map((list) => ({
      id: list.id,
      title: list.name || list.title,
      count: openShoppingCount(list),
    }))
    .filter((item) => item.count > 0);

  return {
    events: (Array.isArray(events) ? events : [])
      .filter(
        (event) =>
          Array.from({ length: 7 }, (_, i) => addDays(range.start, i)).some(
            (date) => eventOccursOn(event, date),
          ) && assignedListMatches(event?.assigned_to, selectedMemberId),
      )
      .sort(compareByDate(eventDate)),
    tasks: (Array.isArray(tasks) ? tasks : [])
      .filter(
        (task) =>
          task?.status === 'open' &&
          isWithinWeek(taskDate(task), range) &&
          assignedUserMatches(task?.assigned_to_user_id, selectedMemberId),
      )
      .sort(compareByDate(taskDate)),
    meals: (Array.isArray(meals) ? meals : [])
      .filter(
        (meal) =>
          isWithinWeek(mealDate(meal), range) &&
          assignedUserMatches(
            meal?.assigned_to_user_id || meal?.member_id || meal?.user_id,
            selectedMemberId,
          ),
      )
      .sort(compareMeals),
    birthdays: (Array.isArray(birthdays) ? birthdays : [])
      .filter((birthday) => {
        const next = birthdayDate(birthday, range);
        return (
          next &&
          isWithinWeek(next, range) &&
          assignedUserMatches(
            birthday?.user_id || birthday?.member_id,
            selectedMemberId,
          )
        );
      })
      .sort((a, b) =>
        String(birthdayDate(a, range)).localeCompare(
          String(birthdayDate(b, range)),
        ),
      ),
    shopping: openShopping,
  };
}

function formatDate(value, locale) {
  const date = parseDate(value);
  if (!date) return '';
  return date.toLocaleDateString(locale, {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  });
}

function formatWeekLabel(range, locale) {
  return `${range.start.toLocaleDateString(locale, { day: '2-digit', month: 'short' })} – ${range.end.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' })}`;
}

function Section({
  title,
  icon: Icon,
  items,
  emptyLabel,
  renderItem,
  sectionKey,
}) {
  return (
    <section
      className={`weekly-plan-section weekly-plan-section-${sectionKey}`}
      role="region"
      aria-label={title}
    >
      <span
        className={`weekly-plan-section-visual weekly-plan-section-visual-${sectionKey}`}
        aria-hidden="true"
      >
        <Icon size={22} />
      </span>
      <div className="weekly-plan-section-header">
        <h2>{title}</h2>
        <span className="weekly-plan-section-count">{items.length}</span>
      </div>
      {items.length ? (
        <ul>{items.map(renderItem)}</ul>
      ) : (
        <p className="weekly-plan-empty">{emptyLabel}</p>
      )}
    </section>
  );
}

// Each entry opens where it comes from (discussion #511).
function WeeklyPlanItem({ meta, title, accent = 'neutral', style, onOpen, extra = null }) {
  return (
    <li className={`weekly-plan-item weekly-plan-item-${accent}`} style={style}>
      {onOpen ? (
        <button type="button" className="weekly-plan-item-open" onClick={onOpen}>
          <span>{meta}</span>
          <strong>{title}</strong>
        </button>
      ) : (
        <>
          <span>{meta}</span>
          <strong>{title}</strong>
        </>
      )}
      {extra}
    </li>
  );
}

// The "+" menu opens in the top layer, away from its day. Anchor positioning is not
// available in every supported browser yet, so place it under its button and on screen.
function placeAddMenu(event) {
  if (event.newState !== 'open') return;
  const menu = event.currentTarget;
  const trigger = menu.previousElementSibling.getBoundingClientRect();
  const gap = 6;
  const edge = 8;
  const fitsBelow = trigger.bottom + gap + menu.offsetHeight <= window.innerHeight - edge;
  menu.style.top = `${fitsBelow ? trigger.bottom + gap : Math.max(edge, trigger.top - gap - menu.offsetHeight)}px`;
  menu.style.left = `${Math.max(edge, Math.min(trigger.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - edge))}px`;
  // Fixed on screen, it would drift away from its day while the page scrolls.
  window.addEventListener('scroll', () => {
    if (menu.isConnected && menu.matches(':popover-open')) menu.hidePopover();
  }, { once: true, capture: true });
}

export default function WeeklyPlanView({
  initialDate,
  initialMeals = null,
  initialEvents = null,
  onCreateForm,
}) {
  const tasks = useCurrentTasks();
  const shoppingLists = useCurrentShoppingLists();
  const {
    events = [],
    mealPlans = [],
    birthdays = [],
    members = [],
    familyId,
    messages,
    lang,
    weekStart,
    timeFormat,
    setActiveView,
    isChild,
    demoMode,
    hiddenAreas = [],
    viewParam,
    setViewParam,
    loadState = {},
    loadMembers,
    loadTasks,
    loadBirthdays,
    loadShoppingLists,
  } = useApp();
  const locale = lang === 'de' ? 'de-DE' : 'en-US';
  const [selectedDay, setSelectedDay] = useState(() => handoffDate(viewParam) || initialDate || new Date());
  const todayIso = toIsoDate(initialDate || new Date());
  const anchor = useMemo(() => {
    if (!setViewParam) return selectedDay;
    const target = handoffDate(viewParam) || handoffDate(todayIso);
    return getWeekRange(selectedDay, weekStart).startIso === getWeekRange(target, weekStart).startIso
      ? selectedDay
      : target;
  }, [setViewParam, viewParam, selectedDay, weekStart, todayIso]);
  const changeWeek = (nextDate, clear = false) => {
    setSelectedDay(nextDate);
    setViewParam?.(clear ? null : getWeekRange(nextDate, weekStart).startIso);
  };
  const { ref: plannerRef, compact } = usePlannerLayout();
  const addMenuId = useId();
  const [presentation, setPresentation] = useState('day');
  const [loadedMeals, setMeals] = useState([]);
  const meals = initialMeals ?? (demoMode ? mealPlans : loadedMeals);
  const [loadedEvents, setWeeklyEvents] = useState(events);
  const weeklyEvents = initialEvents ?? (demoMode ? events : loadedEvents);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [recipes, setRecipes] = useState([]);
  const [visibleSections, setVisibleSections] = useState(
    () => new Set(SECTION_CONFIG.map((section) => section.key)),
  );
  const range = useMemo(() => getWeekRange(anchor, weekStart), [anchor, weekStart]);
  const rangeStartIso = range.start.toISOString();
  const rangeEndIso = new Date(range.end.getTime() + 1).toISOString();
  const needEvents = !demoMode && initialEvents === null && !hiddenAreas.includes('calendar');
  const needMeals = !demoMode && initialMeals === null && !hiddenAreas.includes('meal_plans');
  const weekScope = familyId && (needEvents || needMeals) ? `${familyId}:${range.startIso}:${range.endIso}` : null;
  const weekLoad = useLoadStatus(weekScope);

  const loadWeek = useCallback(async () => {
    if (!weekScope) return;
    const finish = weekLoad.begin();
    const [evRes, mealRes] = await Promise.all([
      needEvents ? apiGetEvents(familyId, rangeStartIso, rangeEndIso).catch(() => ({ ok: false })) : null,
      needMeals ? apiListMealPlans(familyId, range.startIso, range.endIso).catch(() => ({ ok: false })) : null,
    ]);
    const evOk = !needEvents || (evRes.ok !== false && Array.isArray(evRes.data));
    const mealOk = !needMeals || (mealRes.ok !== false && Array.isArray(mealRes.data));
    if (finish(evOk && mealOk)) {
      if (needEvents) setWeeklyEvents(evRes.data);
      if (needMeals) setMeals(mealRes.data);
    }
  }, [weekScope, needEvents, needMeals, familyId, rangeStartIso, rangeEndIso, range.startIso, range.endIso, weekLoad.begin]);

  useEffect(() => {
    loadWeek();
  }, [loadWeek]);

  // Meals named like a family recipe link to it.
  const recipesShown = !hiddenAreas.includes('recipes');
  useEffect(() => {
    let cancelled = false;
    if (!familyId || !recipesShown || demoMode) return undefined;
    apiListRecipes(familyId)
      .then((res) => {
        if (!cancelled && Array.isArray(res?.data)) setRecipes(res.data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [familyId, recipesShown, demoMode]);
  const recipeFor = (meal) => {
    const name = String(meal?.meal_name || meal?.title || '').trim().toLowerCase();
    return name ? recipes.find((recipe) => String(recipe.title || '').trim().toLowerCase() === name) : null;
  };

  const go = (view, key, value) => {
    if (key) handOff(key, value);
    setActiveView(view);
  };
  const openEvent = (event) => {
    const at = parseDate(eventDate(event));
    go('calendar', at ? 'tribu_calendar_focus' : null, at?.toISOString());
  };
  const openMeal = (meal) => go('meal_plans', 'tribu_meal_focus', normalizeDateOnly(mealDate(meal)));
  const openList = (list) => go('shopping', 'tribu_shopping_list', list.id);
  const slotLabel = (slot) => (slot ? t(messages, `module.meal_plans.slot.${slot}`) : '');
  const recipeLink = (meal) => {
    const recipe = recipesShown ? recipeFor(meal) : null;
    return recipe ? (
      <button
        type="button"
        className="weekly-plan-recipe-link no-print"
        onClick={() => go('recipes', 'tribu_recipe_open', recipe.id)}
      >
        <BookOpen size={13} aria-hidden="true" />
        {t(messages, 'module.weekly_plan.recipe')}
      </button>
    ) : null;
  };
  const sections = useMemo(
    () =>
      buildWeeklyPlanSections({
        range,
        events: weeklyEvents,
        tasks,
        meals,
        birthdays,
        shoppingLists,
        memberId: selectedMemberId,
      }),
    [
      range,
      weeklyEvents,
      tasks,
      meals,
      birthdays,
      shoppingLists,
      selectedMemberId,
    ],
  );
  const timeOptions =
    timeFormat === '12h'
      ? { hour: 'numeric', minute: '2-digit' }
      : { hour: '2-digit', minute: '2-digit', hour12: false };
  const toggleSection = (sectionKey) => {
    setVisibleSections((current) => {
      const next = new Set(current);
      if (next.has(sectionKey)) {
        next.delete(sectionKey);
      } else {
        next.add(sectionKey);
      }
      return next.size ? next : current;
    });
  };

  const days = Array.from({ length: 7 }, (_, i) => addDays(range.start, i));
  const todayKey = dateKey(new Date());
  // Everything of one day, in the order people look for it (discussion #511).
  const dayItems = (date) => {
    const key = dateKey(date);
    const items = [];
    if (visibleSections.has('birthdays')) {
      for (const birthday of sections.birthdays) {
        if (birthdayDate(birthday, range) !== key) continue;
        items.push({
          kind: 'birthdays',
          id: `birthday-${birthday.id || birthday.person_name}`,
          title: birthday.person_name || birthday.name,
          meta: '',
          onOpen: () => go('contacts', 'tribu_contacts_tab', 'birthdays'),
        });
      }
    }
    if (visibleSections.has('events')) {
      const events = sections.events
        .filter((event) => eventOccursOn(event, date))
        .sort((a, b) => (a.all_day ? 0 : 1) - (b.all_day ? 0 : 1) || String(eventDate(a)).localeCompare(String(eventDate(b))));
      for (const event of events) {
        items.push({
          kind: 'events',
          id: `event-${event.id || event.title}`,
          title: event.title,
          meta: event.all_day ? '' : parseDate(eventDate(event))?.toLocaleTimeString(locale, timeOptions) || '',
          onOpen: () => openEvent(event),
          style: calendarEventStyle(event, members),
        });
      }
    }
    if (visibleSections.has('meals')) {
      for (const meal of sections.meals) {
        if (normalizeDateOnly(mealDate(meal)) !== key) continue;
        items.push({
          kind: 'meals',
          id: `meal-${meal.id || meal.meal_name}`,
          title: meal.meal_name || meal.title || meal.name,
          meta: slotLabel(meal.slot),
          onOpen: () => openMeal(meal),
          extra: recipeLink(meal),
        });
      }
    }
    if (visibleSections.has('tasks')) {
      for (const task of sections.tasks) {
        if (normalizeDateOnly(taskDate(task)) !== key) continue;
        items.push({
          kind: 'tasks',
          id: `task-${task.id || task.title}`,
          title: task.title,
          meta: '',
          onOpen: () => go('tasks'),
        });
      }
    }
    return items;
  };
  const dayAdders = (date) => {
    if (isChild || !onCreateForm) return [];
    const iso = toIsoDate(date);
    return [
      ['event', CalendarDays, 'module.dashboard.quick_event', () => {
        handOff('tribu_calendar_focus', new Date(`${iso}T14:00`).toISOString());
        onCreateForm('event');
      }],
      ['task', ListChecks, 'module.dashboard.quick_capture_add_task', () => onCreateForm('task')],
      ...(hiddenAreas.includes('meal_plans') ? [] : [['meal', Utensils, 'module.dashboard.quick_meal', () => {
        handOff('tribu_meal_focus', iso);
        onCreateForm('meal');
      }]]),
    ];
  };
  const dayColumn = (date, { wide = false } = {}) => {
    const key = dateKey(date);
    const items = dayItems(date);
    const adders = dayAdders(date);
    const long = date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
    return (
      <section key={key} className={`week-day${key === todayKey ? ' is-today' : ''}${wide ? ' is-wide' : ''}`} aria-label={long}>
        <header className="week-day-head">
          <span className="week-day-name">
            {key === todayKey && !wide ? t(messages, 'nav.group.today') : date.toLocaleDateString(locale, { weekday: wide ? 'long' : 'short' })}
          </span>
          <strong className="week-day-date">{date.toLocaleDateString(locale, { day: 'numeric', month: wide ? 'long' : 'numeric' })}</strong>
          {key === todayKey && wide && <span className="week-day-today">{t(messages, 'nav.group.today')}</span>}
          {adders.length > 0 && (
            <div className="week-day-add">
              <button
                type="button"
                className="week-day-add-trigger"
                popoverTarget={`${addMenuId}-${key}${wide ? '-wide' : ''}`}
                aria-label={t(messages, 'module.weekly_plan.add_to_day').replace('{day}', long)}
                title={t(messages, 'module.weekly_plan.add_to_day').replace('{day}', long)}
              >
                <Plus size={15} aria-hidden="true" />
              </button>
              <div id={`${addMenuId}-${key}${wide ? '-wide' : ''}`} className="week-day-add-menu" popover="auto" onToggle={placeAddMenu}>
                {adders.map(([kind, Icon, labelKey, run]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={(event) => {
                      event.currentTarget.parentElement.hidePopover?.();
                      run();
                    }}
                  >
                    <Icon size={15} aria-hidden="true" /> {t(messages, labelKey)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </header>
        {items.length ? (
          <ul className="week-day-items">
            {items.map((item) => {
              const Icon = SECTION_CONFIG.find((section) => section.key === item.kind).icon;
              return (
                <li key={item.id} className={`week-entry week-entry-${item.kind}`} style={item.style}>
                  <button type="button" className="week-entry-open" onClick={item.onOpen}>
                    <Icon size={14} aria-hidden="true" />
                    <span className="week-entry-text">
                      {item.meta && <span className="week-entry-meta">{item.meta}</span>}
                      <span className="week-entry-title">{item.title}</span>
                    </span>
                  </button>
                  {item.extra}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="week-day-free">{t(messages, 'module.weekly_plan.day_free')}</p>
        )}
      </section>
    );
  };
  const memberChips = (
    <PersonFilter
      members={members}
      value={selectedMemberId}
      onChange={(id) => setSelectedMemberId(id || '')}
      label={t(messages, 'module.weekly_plan.filter_member')}
      allLabel={t(messages, 'module.weekly_plan.filter_all_members')}
      messages={messages}
    />
  );

  const contextKeys = demoMode ? [] : ['members', 'tasks', 'birthdays', 'shopping'].filter((key) => (
    key === 'members' || (visibleSections.has(key) && !hiddenAreas.includes(key === 'birthdays' ? 'contacts' : key))
  )).map((key) => key === 'shopping' ? 'shoppingLists' : key);
  const contextLoading = contextKeys.some((key) => loadState[key] === 'loading');
  const failedKeys = contextKeys.filter((key) => loadState[key] === 'failed');
  const contextFailed = failedKeys.length > 0;
  const loadFailed = !weekLoad.loading && !contextLoading && (weekLoad.failed || contextFailed);
  const loadMissing = weekLoad.missing || contextLoading || contextFailed;
  const retryWeek = () => {
    if (weekLoad.failed) loadWeek();
    if (failedKeys.includes('members')) loadMembers?.();
    if (failedKeys.includes('tasks')) loadTasks?.();
    if (failedKeys.includes('birthdays')) loadBirthdays?.();
    if (failedKeys.includes('shoppingLists')) loadShoppingLists?.();
  };

  return (
    <div
      ref={plannerRef}
      className="weekly-plan-page week-glance print-surface ui-planner"
      data-density={compact ? 'compact' : 'wide'}
    >
      <header className="list-header weekly-plan-header">
        <h1>{t(messages, 'module.weekly_plan.title')}</h1>
        {compact && !loadMissing && (
          <button type="button" className="btn-secondary no-print" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
            {t(messages, 'module.tasks.filters')}
            {selectedMemberId && ` · ${members.find((member) => String(member.user_id) === selectedMemberId)?.display_name || t(messages, 'module.responsive.family_filter')}`}
            {visibleSections.size < SECTION_CONFIG.length && ` · ${visibleSections.size}/${SECTION_CONFIG.length}`}
          </button>
        )}
        <div className="week-glance-nav">
          <div className="weekly-plan-nav no-print">
            <button
              type="button"
              className="btn-secondary weekly-plan-icon-btn"
              onClick={() => changeWeek(addDays(anchor, -7))}
              aria-label={t(messages, 'module.weekly_plan.previous_week')}
            >
              <ChevronLeft size={16} />
            </button>
            <button type="button" className="btn-secondary weekly-plan-today-btn" onClick={() => changeWeek(new Date(), true)}>
              {t(messages, 'module.weekly_plan.this_week')}
            </button>
            <button
              type="button"
              className="btn-secondary weekly-plan-icon-btn"
              onClick={() => changeWeek(addDays(anchor, 7))}
              aria-label={t(messages, 'module.weekly_plan.next_week')}
            >
              <ChevronRight size={16} />
            </button>
          </div>
          <strong className="weekly-plan-week-pill">{formatWeekLabel(range, locale)}</strong>
          <button
            type="button"
            className="btn-secondary weekly-plan-icon-btn weekly-plan-print-btn no-print"
            disabled={loadMissing}
            onClick={() => window.print()}
            aria-label={t(messages, 'module.weekly_plan.print')}
            title={t(messages, 'module.weekly_plan.print')}
          >
            <Printer size={16} />
          </button>
        </div>
      </header>

      {loadMissing && <ListPlaceholder failed={loadFailed} onRetry={retryWeek} messages={messages} />}

      {!loadMissing && (!compact || filtersOpen) && <div className="week-glance-filters no-print">
        {memberChips}
        <div className="week-glance-kinds" role="group" aria-label={t(messages, 'module.weekly_plan.filter_sections')}>
          {SECTION_CONFIG.map((section) => {
            const Icon = section.icon;
            return (
              <button
                type="button"
                key={section.key}
                className={`week-kind-chip week-kind-chip-${section.key}${visibleSections.has(section.key) ? ' active' : ''}`}
                onClick={() => toggleSection(section.key)}
                aria-pressed={visibleSections.has(section.key)}
              >
                <Icon size={15} aria-hidden="true" />
                {t(messages, section.labelKey)}
                <strong>{sections[section.key]?.length || 0}</strong>
              </button>
            );
          })}
        </div>
      </div>}

      {!loadMissing && (compact ? (
        <div className="ui-weekly-compact no-print">
          <DayStrip days={days} selected={anchor} onSelect={setSelectedDay} locale={locale} messages={messages} />
          <WeekPresentation value={presentation} onChange={setPresentation} messages={messages} />
          <div className="week-glance-days">
            {(presentation === 'all' ? days : [anchor]).map((date) => dayColumn(date, { wide: true }))}
          </div>
        </div>
      ) : (
        <div className="week-board no-print">{days.map((date) => dayColumn(date))}</div>
      ))}

      {!loadMissing && visibleSections.has('shopping') && sections.shopping.length > 0 && (
        <section className="week-glance-shopping no-print" aria-label={t(messages, 'module.weekly_plan.shopping')}>
          <span className="week-glance-shopping-label">
            <ShoppingCart size={15} aria-hidden="true" /> {t(messages, 'module.weekly_plan.shopping')}
          </span>
          {sections.shopping.map((list) => (
            <button key={list.id} type="button" className="week-list-chip" onClick={() => openList(list)}>
              {list.title}
              <span>{t(messages, 'module.weekly_plan.shopping_open').replace('{count}', list.count)}</span>
            </button>
          ))}
        </section>
      )}

      {/* Printing keeps the whole week per section. */}
      {!loadMissing && <div className="weekly-plan-grid ui-print-only">
        {visibleSections.has('events') && (
          <Section
            sectionKey="events"
            title={t(messages, 'module.weekly_plan.events')}
            icon={CalendarDays}
            items={sections.events}
            emptyLabel={t(messages, 'module.weekly_plan.empty_section')}
            renderItem={(event) => (
              <WeeklyPlanItem
                key={`event-${event.id || event.title}`}
                onOpen={() => openEvent(event)}
                accent="events"
                style={calendarEventStyle(event, members)}
                meta={`${formatDate(eventDate(event), locale)}${event.all_day ? '' : ` ${parseDate(eventDate(event))?.toLocaleTimeString(locale, timeOptions) || ''}`}`}
                title={event.title}
              />
            )}
          />
        )}
        {visibleSections.has('tasks') && (
          <Section
            sectionKey="tasks"
            title={t(messages, 'module.weekly_plan.tasks')}
            icon={ListChecks}
            items={sections.tasks}
            emptyLabel={t(messages, 'module.weekly_plan.empty_section')}
            renderItem={(task) => (
              <WeeklyPlanItem
                key={`task-${task.id || task.title}`}
                onOpen={() => go('tasks')}
                accent="tasks"
                meta={
                  formatDate(taskDate(task), locale) ||
                  t(messages, 'module.weekly_plan.no_due_date')
                }
                title={task.title}
              />
            )}
          />
        )}
        {visibleSections.has('meals') && (
          <Section
            sectionKey="meals"
            title={t(messages, 'module.weekly_plan.meals')}
            icon={Utensils}
            items={sections.meals}
            emptyLabel={t(messages, 'module.weekly_plan.empty_section')}
            renderItem={(meal) => (
              <WeeklyPlanItem
                key={`meal-${meal.id || meal.meal_name}`}
                accent="meals"
                meta={`${formatDate(mealDate(meal), locale)} ${slotLabel(meal.slot)}`}
                title={meal.meal_name || meal.title || meal.name}
                onOpen={() => openMeal(meal)}
                extra={recipeLink(meal)}
              />
            )}
          />
        )}
        {visibleSections.has('birthdays') && (
          <Section
            sectionKey="birthdays"
            title={t(messages, 'module.weekly_plan.birthdays')}
            icon={Cake}
            items={sections.birthdays}
            emptyLabel={t(messages, 'module.weekly_plan.empty_section')}
            renderItem={(birthday) => (
              <WeeklyPlanItem
                key={`birthday-${birthday.id || birthday.person_name || birthday.name}`}
                onOpen={() => go('contacts', 'tribu_contacts_tab', 'birthdays')}
                accent="birthdays"
                meta={formatDate(birthdayDate(birthday, range), locale)}
                title={birthday.person_name || birthday.name}
              />
            )}
          />
        )}
        {visibleSections.has('shopping') && (
          <Section
            sectionKey="shopping"
            title={t(messages, 'module.weekly_plan.shopping')}
            icon={ShoppingCart}
            items={sections.shopping}
            emptyLabel={t(messages, 'module.weekly_plan.empty_section')}
            renderItem={(item) => (
              <WeeklyPlanItem
                key={`shopping-${item.id || item.title}`}
                accent="shopping"
                meta={t(messages, 'module.weekly_plan.shopping_open').replace('{count}', item.count)}
                title={item.title}
                onOpen={() => openList(item)}
              />
            )}
          />
        )}
      </div>}
    </div>
  );
}
