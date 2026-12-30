import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { useToast } from '../contexts/ToastContext';
import { errorText, toIsoOrNull, parseDate } from '../lib/helpers';
import { t } from '../lib/i18n';
import { announce } from '../lib/announce';
import { weekStartIndex, localeForLang } from '../lib/dates';
import { eventOccursOn } from '../lib/calendar-dates';
import { weekdaysPayload } from '../lib/calendar-recurrence';
import * as api from '../lib/api';
import { useHandoff } from '../lib/viewHandoff';
import { CALENDAR_FOCUS_HANDOFF, REMINDER_MUTE_CHANGED, isSeriesEvent, occurrenceStartOf, reminderMuteToastKey, setReminderMute } from '../lib/reminderMute';

function formatLocalDateTimeInput(date, hour = date.getHours(), minute = date.getMinutes()) {
  const local = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute);
  const offset = local.getTimezoneOffset();
  return new Date(local.getTime() - offset * 60000).toISOString().slice(0, 16);
}

// Stored datetimes are naive local ("YYYY-MM-DDTHH:mm:ss"); slice to the
// first 16 chars for <input type="datetime-local">.
const toInputDateTime = (value) => (value ? String(value).slice(0, 16) : '');
const isOccurrenceEdit = (ev, scope) =>
  scope === 'occurrence' || Boolean(ev?.recurrence_id && !ev?.recurrence);
const editBaseTimes = (ev, occurrenceOnly = false) => ({
  startsAt: toInputDateTime(occurrenceOnly ? ev.starts_at : (ev.series_starts_at ?? ev.starts_at)),
  endsAt: toInputDateTime(occurrenceOnly ? ev.ends_at : (ev.series_starts_at ? ev.series_ends_at : ev.ends_at)),
  recurrenceEnd: occurrenceOnly ? '' : (ev.recurrence_end?.slice(0, 10) || ''),
});

export function useCalendar() {
  const { events, setEvents, setRangeEvents, familyId, loadDashboard, demoMode, setSummary, lang, messages, members, birthdays, weekStart, me } = useApp();
  const { success: toastSuccess, error: toastError } = useToast();
  const startIdx = weekStartIndex(weekStart);
  const mounted = useRef(true);
  const activeFamily = useRef(familyId);
  activeFamily.current = familyId;
  const rangeRequest = useRef(0);
  const [rangeLoading, setRangeLoading] = useState(false);
  const [rangeError, setRangeError] = useState(false);
  const [loadedForDate, setLoadedForDate] = useState(null);
  const isCurrentFamily = () => mounted.current && String(activeFamily.current) === String(familyId);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; rangeRequest.current += 1; };
  }, []);

  const [calendarView, setCalendarViewRaw] = useState('month');
  const [agendaDays, setAgendaDays] = useState(14);

  // The day to open on, left by Today or the weekly plan.
  const focusValue = useHandoff(CALENDAR_FOCUS_HANDOFF);
  const _initialFocus = (() => {
    if (!focusValue) return null;
    const d = new Date(focusValue);
    return isNaN(d.getTime()) ? null : d;
  })();

  const defaultFocusDate = _initialFocus ?? new Date();
  const [calendarMonth, setCalendarMonth] = useState(() => defaultFocusDate);
  const [selectedDate, setSelectedDate] = useState(() => defaultFocusDate);
  const [weekAnchor, setWeekAnchor] = useState(() => defaultFocusDate);

  useEffect(() => setAgendaDays(14), [selectedDate, familyId]);

  // Event form
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [startsAt, setStartsAt] = useState(() => formatLocalDateTimeInput(defaultFocusDate, 9, 0));
  const [endsAt, setEndsAt] = useState('');
  const [allDay, setAllDay] = useState(false);
  const [displayAsContext, setDisplayAsContext] = useState(false);
  const [recurrence, setRecurrence] = useState('');
  const [recurrenceEnd, setRecurrenceEnd] = useState('');
  const [recurrenceWeekdays, setRecurrenceWeekdays] = useState([]);

  // Assigned members
  const [assignedTo, setAssignedTo] = useState([]);

  // Color and category
  const [color, setColor] = useState('');
  const [category, setCategory] = useState('');
  const [icon, setIcon] = useState('');
  // Whether only the person creating the event gets its reminder.
  const [remindOnlyCreator, setRemindOnlyCreator] = useState(false);

  // Duplicate drafts reuse the create form but retain a source snapshot so
  // the UI remains stable across event refetches.
  const [duplicateSource, setDuplicateSource] = useState(null);
  const duplicateSourceRef = useRef(null);
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const previousFamilyIdRef = useRef(familyId);

  // Edit state
  const [editingEvent, setEditingEvent] = useState(null);
  const [editScope, setEditScope] = useState('series');
  const [editTitle, setEditTitle] = useState('');
  const [editStartsAt, setEditStartsAt] = useState('');
  const [editEndsAt, setEditEndsAt] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editAllDay, setEditAllDay] = useState(false);
  const [editDisplayAsContext, setEditDisplayAsContext] = useState(false);
  const [editRecurrence, setEditRecurrence] = useState('');
  const [editRecurrenceEnd, setEditRecurrenceEnd] = useState('');
  const [editRecurrenceWeekdays, setEditRecurrenceWeekdays] = useState([]);
  const [editAssignedTo, setEditAssignedTo] = useState([]);
  const [editColor, setEditColor] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editIcon, setEditIcon] = useState('');
  const [editRemindOnlyCreator, setEditRemindOnlyCreator] = useState(false);
  // Only the creator can choose who gets the event's reminder.
  const isOwnEvent = (ev) => ev?.created_by_user_id != null && me?.user_id != null
    && String(ev.created_by_user_id) === String(me.user_id);
  const ownsEditingEvent = isOwnEvent(editingEvent);
  const editingOccurrence = isOccurrenceEdit(editingEvent, editScope);

  // Delete confirmation for recurring events
  const [deleteConfirm, setDeleteConfirm] = useState(null);

  // Birthday form
  const [birthdayName, setBirthdayName] = useState('');
  const [birthdayMonth, setBirthdayMonth] = useState('');
  const [birthdayDay, setBirthdayDay] = useState('');

  const locale = localeForLang(lang);

  const setCalendarView = useCallback((view) => {
    if (view === 'week') {
      setWeekAnchor(selectedDate ? new Date(selectedDate) : new Date());
    }
    setCalendarViewRaw(view);
  }, [selectedDate]);

  const monthLabel = useMemo(
    () => calendarMonth.toLocaleDateString(locale, { month: 'long', year: 'numeric' }),
    [calendarMonth, locale],
  );

  // Range-based event loading when month changes (non-demo)
  const loadEventsForRange = useCallback(async () => {
    if (demoMode || !familyId || !mounted.current || String(activeFamily.current) !== String(familyId)) return;
    const request = ++rangeRequest.current;
    setRangeLoading(true);
    setRangeError(false);
    const y = calendarMonth.getFullYear();
    const m = calendarMonth.getMonth();
    const current = () => mounted.current && request === rangeRequest.current && String(activeFamily.current) === String(familyId);
    try {
      // The agenda starts at the selected day; its week strip needs the days
      // before it in the same week as well.
      const weekBack = (selectedDate.getDay() - startIdx + 7) % 7;
      const start = calendarView === 'agenda' ? new Date(selectedDate.getFullYear(),selectedDate.getMonth(),selectedDate.getDate()-weekBack) : new Date(y,m,-7);
      const end = calendarView === 'agenda' ? new Date(selectedDate.getFullYear(),selectedDate.getMonth(),selectedDate.getDate()+agendaDays) : new Date(y,m+1,15);
      const { ok, data } = await api.apiGetEvents(familyId,start.toISOString(),end.toISOString());
      if (!current()) return;
      if (ok) setRangeEvents(data);
      else setRangeError(true);
    } catch {
      if (current()) setRangeError(true);
    } finally {
      if (current()) {
        setLoadedForDate(selectedDate);
        setRangeLoading(false);
      }
    }
  }, [calendarMonth, familyId, demoMode, setRangeEvents, calendarView, selectedDate, agendaDays, startIdx]);

  useEffect(() => {
    if (!familyId || demoMode) return;
    loadEventsForRange();
  }, [calendarMonth, familyId, demoMode, loadEventsForRange]);

  // A reminder muted here or in the notification panel: show it at once;
  // a series changes in every occurrence, so load the range again.
  const applyReminderMute = useCallback(({ eventId, at, state, repeats }) => {
    setEvents((prev) => prev.map((ev) => (
      String(ev.id) === String(eventId) && (state === 'series' || occurrenceStartOf(ev) === at)
        ? { ...ev, reminder_muted: state }
        : ev
    )));
    if (repeats) loadEventsForRange();
  }, [loadEventsForRange, setEvents]);
  useEffect(() => {
    const changed = (e) => applyReminderMute(e.detail);
    window.addEventListener(REMINDER_MUTE_CHANGED, changed);
    return () => window.removeEventListener(REMINDER_MUTE_CHANGED, changed);
  }, [applyReminderMute]);

  // Sync calendarMonth when weekAnchor crosses month boundary (to load events)
  useEffect(() => {
    if (calendarView !== 'week') return;
    setCalendarMonth((prev) => {
      const y = weekAnchor.getFullYear();
      const m = weekAnchor.getMonth();
      if (prev.getFullYear() !== y || prev.getMonth() !== m) {
        return new Date(y, m, 1);
      }
      return prev;
    });
  }, [weekAnchor, calendarView]);

  // Merge real events with synthetic birthdays from both the birthday
  // registry and member date-of-birth fields so imported contact
  // birthdays show up in the calendar as well.
  const allEvents = useMemo(() => {
    const birthdayEvents = [-1, 0, 1].flatMap(offset => buildBirthdayEvents({
      birthdays,
      members,
      viewYear: calendarMonth.getFullYear() + offset,
    }));
    return [...events.filter(event => event.family_id == null || String(event.family_id) === String(familyId)), ...birthdayEvents];
  }, [events, birthdays, members, calendarMonth, familyId]);

  const selectedDayEvents = useMemo(() => {
    if (!selectedDate) return [];
    return allEvents.filter(event => eventOccursOn(event, selectedDate));
  }, [allEvents, selectedDate]);

  const monthCells = useMemo(() => {
    const y = calendarMonth.getFullYear();
    const m = calendarMonth.getMonth();
    const first = new Date(y, m, 1);
    const lastDay = new Date(y, m + 1, 0).getDate();
    const startOffset = (first.getDay() - startIdx + 7) % 7;

    const dayEvents = {};
    for (const ev of allEvents) {
      const d = parseDate(ev.starts_at);
      if (d.getFullYear() === y && d.getMonth() === m) {
        const day = d.getDate();
        if (!dayEvents[day]) dayEvents[day] = [];
        dayEvents[day].push(ev);
      }
    }

    const cells = [];
    for (let i = 0; i < startOffset; i += 1) cells.push({ empty: true });
    for (let d = 1; d <= lastDay; d += 1) cells.push({ day: d, count: (dayEvents[d] || []).length, events: dayEvents[d] || [] });
    while (cells.length % 7 !== 0) cells.push({ empty: true });
    return cells;
  }, [calendarMonth, allEvents, weekStart]);

  const weekInfo = useMemo(() => {
    const ref = weekAnchor;
    const current = new Date(ref);
    const day = (current.getDay() - startIdx + 7) % 7;
    const weekStart = new Date(current);
    weekStart.setDate(current.getDate() - day);
    weekStart.setHours(0, 0, 0, 0);

    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);

    const thursday = new Date(weekStart);
    thursday.setDate(weekStart.getDate() + ((4 - weekStart.getDay() + 7) % 7));

    const firstThursday = new Date(thursday.getFullYear(), 0, 4);
    const firstThursdayDay = (firstThursday.getDay() + 6) % 7;
    const firstWeekStart = new Date(firstThursday);
    firstWeekStart.setDate(firstThursday.getDate() - firstThursdayDay);
    firstWeekStart.setHours(0, 0, 0, 0);

    const displayedIsoWeekStart = new Date(thursday);
    displayedIsoWeekStart.setDate(thursday.getDate() - ((thursday.getDay() + 6) % 7));
    displayedIsoWeekStart.setHours(0, 0, 0, 0);

    const displayedUtc = Date.UTC(displayedIsoWeekStart.getFullYear(), displayedIsoWeekStart.getMonth(), displayedIsoWeekStart.getDate());
    const firstUtc = Date.UTC(firstWeekStart.getFullYear(), firstWeekStart.getMonth(), firstWeekStart.getDate());
    const diffMs = displayedUtc - firstUtc;
    const weekNumber = Math.floor(diffMs / (7 * 24 * 60 * 60 * 1000)) + 1;

    const weekEvents = allEvents.filter((ev) => {
      const dt = parseDate(ev.starts_at);
      return dt >= weekStart && dt < weekEnd;
    });

    const days = [];
    for (let i = 0; i < 7; i++) {
      const date = new Date(weekStart);
      date.setDate(weekStart.getDate() + i);
      const dayEvents = allEvents.filter((ev) => {
        return eventOccursOn(ev, date);
      }).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
      days.push({ date, dayEvents });
    }

    return { weekStart, weekEnd, weekNumber, weekEvents, days };
  }, [allEvents, weekAnchor, weekStart]);

  const prevWeek = useCallback(() => {
    setWeekAnchor((prev) => {
      const d = new Date(prev);
      d.setDate(d.getDate() - 7);
      return d;
    });
  }, []);

  const nextWeek = useCallback(() => {
    setWeekAnchor((prev) => {
      const d = new Date(prev);
      d.setDate(d.getDate() + 7);
      return d;
    });
  }, []);

  const goToCurrentWeek = useCallback(() => {
    setWeekAnchor(new Date());
  }, []);

  function resetCreateFields(nextStartsAt = '') {
    setTitle(''); setDescription(''); setLocation(''); setStartsAt(nextStartsAt); setEndsAt(''); setAllDay(false);
    setRecurrence(''); setRecurrenceEnd(''); setRecurrenceWeekdays([]); setAssignedTo([]); setColor(''); setCategory(''); setIcon('');
    setRemindOnlyCreator(false); setDisplayAsContext(false);
  }

  function startDuplicate(ev) {
    if (ev._isBirthday) return;

    const snapshot = { title: ev.title || '' };
    duplicateSourceRef.current = snapshot;
    setDuplicateSource(snapshot);
    setEditingEvent(null);
    setTitle(ev.title || '');
    setDescription(ev.description || '');
    setLocation(ev.location || '');
    setStartsAt(toInputDateTime(ev.starts_at));
    setEndsAt(toInputDateTime(ev.ends_at));
    setAllDay(ev.all_day || false);
    setDisplayAsContext(Boolean(ev.all_day && ev.display_as_context));
    setRecurrence('');
    setRecurrenceEnd('');
    setRecurrenceWeekdays([]);
    const assigned = ev.assigned_to;
    if (assigned === 'all') setAssignedTo(['all']);
    else if (Array.isArray(assigned)) setAssignedTo(assigned.map(Number));
    else setAssignedTo([]);
    setColor(ev.color || '');
    setCategory(ev.category || '');
    setIcon(ev.icon || '');
    // The copy is the duplicating person's own event, so "only me" carries
    // over only when it already meant them.
    setRemindOnlyCreator(isOwnEvent(ev) && Boolean(ev.remind_only_creator));

    const sourceDate = parseDate(ev.starts_at);
    if (!isNaN(sourceDate.getTime())) {
      const sourceDay = new Date(sourceDate.getFullYear(), sourceDate.getMonth(), sourceDate.getDate());
      setSelectedDate(sourceDay);
      setCalendarMonth((prev) => (
        prev.getFullYear() === sourceDay.getFullYear() && prev.getMonth() === sourceDay.getMonth()
          ? prev
          : new Date(sourceDay.getFullYear(), sourceDay.getMonth(), 1)
      ));
    }
    setCalendarViewRaw('month');
    announce(t(messages, 'module.calendar.duplicating_hint').replace('{title}', ev.title || ''));
  }

  function cancelDuplicate() {
    duplicateSourceRef.current = null;
    setDuplicateSource(null);
    resetCreateFields(formatLocalDateTimeInput(selectedDate ?? new Date(), 9, 0));
  }

  useEffect(() => {
    if (previousFamilyIdRef.current === familyId) return;
    previousFamilyIdRef.current = familyId;
    cancelDuplicate();
    cancelEdit();
  }, [familyId]);

  function reportSaveResult({ ok, data }) {
    if (!ok) toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
    return ok;
  }

  async function createEvent(e) {
    e.preventDefault();
    if (creatingRef.current || !isCurrentFamily()) return;
    creatingRef.current = true;
    setCreating(true);
    const snapshotAtSubmit = duplicateSourceRef.current;

    try {
      const assignedPayload = assignedTo.includes('all') ? 'all' : assignedTo.length > 0 ? assignedTo.map(Number) : null;
      const payload = {
        family_id: Number(familyId), title, description: description || null,
        location: location || null,
        starts_at: toIsoOrNull(startsAt), ends_at: toIsoOrNull(endsAt), all_day: allDay,
        ...(allDay && displayAsContext ? { display_as_context: true } : {}),
        recurrence: recurrence || null,
        recurrence_end: recurrenceEnd ? `${recurrenceEnd}T00:00:00` : null,
        recurrence_weekdays: weekdaysPayload(recurrence, recurrenceWeekdays),
        assigned_to: assignedPayload,
        color: color || null,
        category: category || null,
        icon: icon || null,
        remind_only_creator: remindOnlyCreator,
      };
      if (demoMode) {
        const newEvent = { id: Date.now(), ...payload, is_recurring: !!recurrence, occurrence_date: null };
        setEvents((prev) => [...prev, newEvent]);
        setSummary((prev) => ({
          ...prev,
          next_events: [...(prev.next_events || []), newEvent]
            .filter((ev) => parseDate(ev.starts_at) >= new Date())
            .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at))
            .slice(0, 5),
        }));
      } else {
        if (!reportSaveResult(await api.apiCreateEvent(payload))) return;
        if (!isCurrentFamily()) return true;
        await Promise.allSettled([loadEventsForRange(), loadDashboard()]);
      }
      if (duplicateSourceRef.current === snapshotAtSubmit) {
        duplicateSourceRef.current = null;
        setDuplicateSource((current) => (current === snapshotAtSubmit ? null : current));
        resetCreateFields();
      }
      const msg = t(messages, 'toast.event_created');
      toastSuccess(msg);
      return true;
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  function startEdit(ev, scope = 'series') {
    if (ev._isBirthday) return;
    const nextScope = scope === 'occurrence' && ev.is_recurring && !ev.recurrence_id ? 'occurrence' : 'series';
    const occurrenceOnly = isOccurrenceEdit(ev, nextScope);
    const baseTimes = editBaseTimes(ev, occurrenceOnly);
    setEditScope(nextScope);
    setEditingEvent(ev);
    setEditTitle(ev.title || '');
    setEditStartsAt(baseTimes.startsAt);
    setEditEndsAt(baseTimes.endsAt);
    setEditDescription(ev.description || '');
    setEditLocation(ev.location || '');
    setEditAllDay(ev.all_day || false);
    setEditDisplayAsContext(Boolean(ev.all_day && ev.display_as_context));
    setEditRecurrence(occurrenceOnly ? '' : ev.recurrence || '');
    setEditRecurrenceEnd(baseTimes.recurrenceEnd);
    setEditRecurrenceWeekdays(Array.isArray(ev.recurrence_weekdays) ? ev.recurrence_weekdays : []);
    const assigned = ev.assigned_to;
    if (assigned === 'all') setEditAssignedTo(['all']);
    else if (Array.isArray(assigned)) setEditAssignedTo(assigned.map(Number));
    else setEditAssignedTo([]);
    setEditColor(ev.color || '');
    setEditCategory(ev.category || '');
    setEditIcon(ev.icon || '');
    setEditRemindOnlyCreator(Boolean(ev.remind_only_creator));
  }

  function cancelEdit() {
    setEditingEvent(null);
    setEditScope('series');
  }

  async function saveEdit(e) {
    if (e) e.preventDefault();
    if (!editingEvent || !isCurrentFamily()) return;
    const eventId = editingEvent.id;
    const assignedPayload = editAssignedTo.includes('all')
      ? 'all'
      : editAssignedTo.length > 0
        ? editAssignedTo.map(Number)
        : null;
    // all_day and category are not exposed in the edit UI. Omitting them
    // from the PATCH keeps the backend's
    // no-change semantics instead of writing stale state back.
    const payload = {
      title: editTitle,
      description: editDescription,
      location: editLocation || null,
      assigned_to: assignedPayload ?? [],
      color: editColor,
      icon: editIcon || null,
    };
    if (editAllDay && editDisplayAsContext !== Boolean(editingEvent.display_as_context)) {
      payload.display_as_context = editDisplayAsContext;
    }
    const baseTimes = editBaseTimes(editingEvent, editingOccurrence);
    const series = isSeriesEvent(editingEvent);
    const startsChanged = editStartsAt !== baseTimes.startsAt;
    const endsChanged = editEndsAt !== baseTimes.endsAt;
    if (!series || startsChanged) payload.starts_at = toIsoOrNull(editStartsAt);
    if (!series || endsChanged || (editingOccurrence && startsChanged && editEndsAt)) {
      payload.ends_at = toIsoOrNull(editEndsAt);
    }
    if (editingOccurrence) {
      if (editScope === 'occurrence' && editingEvent.is_recurring) {
        payload.occurrence_start = occurrenceStartOf(editingEvent);
      }
    } else {
      payload.recurrence = editRecurrence || '';
      payload.recurrence_weekdays = weekdaysPayload(editRecurrence, editRecurrenceWeekdays);
      const nextRecurrenceEnd = editRecurrence ? editRecurrenceEnd : '';
      if (!series || nextRecurrenceEnd !== baseTimes.recurrenceEnd) {
        payload.recurrence_end = nextRecurrenceEnd ? `${nextRecurrenceEnd}T00:00:00` : null;
      }
      // Sent only when the (series') creator changed it: anyone else leaves
      // it alone, and an unchanged value is never written back.
      if (ownsEditingEvent && editRemindOnlyCreator !== Boolean(editingEvent.remind_only_creator)) {
        payload.remind_only_creator = editRemindOnlyCreator;
      }
    }
    if (demoMode) {
      const { occurrence_start, ...patch } = payload;
      const wallMs = (value) => Date.parse(`${value.slice(0, 19)}Z`);
      const times = ['starts_at', 'ends_at'].filter((key) => patch[key]);
      if (times.some((key) => Number.isNaN(wallMs(patch[key])))) return reportSaveResult({ ok: false });
      // Every date of a series keeps its distance to the edited one; counting in UTC avoids clock changes.
      const edited = (ev) => {
        const next = {
          ...ev,
          ...patch,
          ...Object.fromEntries(times.map((key) => [
            key, new Date(wallMs(patch[key]) + wallMs(ev.starts_at) - wallMs(editingEvent.starts_at)).toISOString().slice(0, 19),
          ])),
          ...(occurrence_start ? { id: Date.now(), is_recurring: false, recurrence: null, recurrence_id: editingEvent.starts_at } : {}),
        };
        return { ...next, occurrence_date: next.is_recurring ? next.starts_at.slice(0, 10) : null };
      };
      setEvents(prev => prev.map(ev => (
        ev.id === eventId && (!occurrence_start || ev.starts_at === editingEvent.starts_at) ? edited(ev) : ev
      )));
    } else {
      if (!reportSaveResult(await api.apiUpdateEvent(eventId, payload))) return;
      if (!isCurrentFamily()) return true;
      await Promise.allSettled([loadEventsForRange(), loadDashboard()]);
    }
    // Same in-flight guard as useTasks: only close if the user has not
    // switched to editing another event while the save was running.
    setEditingEvent((current) => (
      current && current.id === eventId && current.starts_at === editingEvent.starts_at ? null : current
    ));
    toastSuccess(t(messages, 'toast.event_updated'));
    return true;
  }

  async function deleteEvent(ev) {
    if (ev._isBirthday) return;
    if (ev.is_recurring) {
      setDeleteConfirm(ev);
      return;
    }
    await performDelete(ev.id, null);
  }

  async function performDelete(eventId, occurrenceDate) {
    if (!isCurrentFamily()) return;
    if (demoMode) {
      if (occurrenceDate) {
        setEvents((prev) => prev.filter((ev) => !(ev.id === eventId && ev.occurrence_date === occurrenceDate)));
      } else {
        setEvents((prev) => prev.filter((ev) => ev.id !== eventId));
      }
      setSummary((prev) => ({
        ...prev,
        next_events: (prev.next_events || []).filter((ev) => {
          if (occurrenceDate) return !(ev.id === eventId && ev.occurrence_date === occurrenceDate);
          return ev.id !== eventId;
        }),
      }));
    } else {
      const { ok, data } = await api.apiDeleteEvent(eventId, occurrenceDate);
      if (!ok) return toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
      if (!isCurrentFamily()) return true;
      await Promise.allSettled([loadEventsForRange(), loadDashboard()]);
    }
    setDeleteConfirm(null);
    const msg = t(messages, 'toast.event_deleted');
    toastSuccess(msg);
    return true;
  }

  // Taking oneself off an event's reminder or back on: state null,
  // 'occurrence' or 'series'. Only reminders; who takes part stays.
  // Resolves to the new state, or undefined when it failed.
  async function changeReminderMute(event, state) {
    const target = { eventId: event.id, at: occurrenceStartOf(event), repeats: isSeriesEvent(event) };
    let next;
    try {
      next = demoMode ? (state && !target.repeats ? 'series' : state) : await setReminderMute(target, state);
    } catch {
      toastError(t(messages, 'toast.error'));
      return undefined;
    }
    if (demoMode) applyReminderMute({ ...target, state: next });
    if (!isCurrentFamily()) return next;
    toastSuccess(t(messages, reminderMuteToastKey(next, target.repeats)));
    return next;
  }

  async function addBirthday(e) {
    e.preventDefault();
    if (demoMode) {
      const bMonth = Number(birthdayMonth);
      const bDay = Number(birthdayDay);
      const now = new Date();
      let bDate = new Date(now.getFullYear(), bMonth - 1, bDay);
      if (bDate < now) bDate = new Date(now.getFullYear() + 1, bMonth - 1, bDay);
      const daysUntil = Math.round((bDate - now) / (1000 * 60 * 60 * 24));
      setSummary((prev) => ({
        ...prev,
        upcoming_birthdays: [...(prev.upcoming_birthdays || []), {
          person_name: birthdayName,
          occurs_on: bDate.toLocaleDateString(locale, { day: 'numeric', month: 'long' }),
          days_until: daysUntil,
          month: bMonth,
          day: bDay,
        }].sort((a, b) => a.days_until - b.days_until),
      }));
    } else {
      const { ok, data } = await api.apiAddBirthday({
        family_id: Number(familyId), person_name: birthdayName,
        month: Number(birthdayMonth), day: Number(birthdayDay),
      });
      if (!ok) return toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
      await loadDashboard();
    }
    setBirthdayName(''); setBirthdayMonth(''); setBirthdayDay('');
  }

  return {
    changeReminderMute,
    rangeLoading, rangeError, loadedForDate,
    calendarView, setCalendarView, agendaDays, setAgendaDays,
    calendarMonth, setCalendarMonth,
    selectedDate, setSelectedDate, setWeekAnchor,
    title, setTitle,
    description, setDescription,
    location, setLocation,
    startsAt, setStartsAt,
    endsAt, setEndsAt,
    allDay, setAllDay, displayAsContext, setDisplayAsContext,
    recurrence, setRecurrence,
    recurrenceEnd, setRecurrenceEnd,
    recurrenceWeekdays, setRecurrenceWeekdays,
    assignedTo, setAssignedTo,
    color, setColor,
    category, setCategory,
    icon, setIcon,
    remindOnlyCreator, setRemindOnlyCreator,
    duplicateSource, startDuplicate, cancelDuplicate,
    creating,
    deleteConfirm, setDeleteConfirm,
    birthdayName, setBirthdayName,
    birthdayMonth, setBirthdayMonth,
    birthdayDay, setBirthdayDay,
    monthLabel, selectedDayEvents, monthCells, weekInfo, allEvents,
    prevWeek, nextWeek, goToCurrentWeek,
    createEvent, deleteEvent, performDelete, addBirthday, loadEventsForRange,
    editingEvent, editingOccurrence, startEdit, cancelEdit, saveEdit,
    editTitle, setEditTitle, editStartsAt, setEditStartsAt,
    editEndsAt, setEditEndsAt, editDescription, setEditDescription,
    editLocation, setEditLocation,
    editAllDay, setEditAllDay, editDisplayAsContext, setEditDisplayAsContext,
    editRecurrence, setEditRecurrence,
    editRecurrenceEnd, setEditRecurrenceEnd,
    editRecurrenceWeekdays, setEditRecurrenceWeekdays,
    editAssignedTo, setEditAssignedTo,
    editColor, setEditColor,
    editCategory, setEditCategory,
    editIcon, setEditIcon,
    editRemindOnlyCreator, setEditRemindOnlyCreator,
    ownsEditingEvent,
  };
}

export function buildBirthdayEvents({ birthdays = [], members = [], viewYear }) {
  // Contact-synced birthdays (contact_id != null) are keyed by their
  // stable contact id so two contacts that happen to share a name and
  // date still show up as distinct calendar entries. Manual birthdays
  // (contact_id == null) still collapse with a member's own
  // date_of_birth when the name and date match, since that historically
  // covers admins who manually added a row for their own family member.
  const deduped = new Map();

  for (const birthday of birthdays) {
    if (!birthday?.person_name || !birthday?.month || !birthday?.day) continue;
    const startsAt = new Date(viewYear, birthday.month - 1, birthday.day, 0, 0, 0).toISOString();
    const key = birthday.contact_id != null
      ? `contact-${birthday.contact_id}`
      : `${birthday.person_name.toLowerCase()}|${birthday.month}|${birthday.day}`;
    const stableIdPart = birthday.id ?? `${birthday.person_name}-${birthday.month}-${birthday.day}`;
    deduped.set(key, {
      id: `birthday-${stableIdPart}-${viewYear}`,
      title: birthday.person_name,
      starts_at: startsAt,
      ends_at: null,
      all_day: true,
      color: '#f43f5e',
      is_recurring: false,
      _isBirthday: true,
    });
  }

  for (const member of members) {
    if (!member?.date_of_birth) continue;
    const [year, month, day] = member.date_of_birth.split('-').map(Number);
    if (!month || !day) continue;
    const age = viewYear - year;
    const startsAt = new Date(viewYear, month - 1, day, 0, 0, 0).toISOString();
    const key = `${(member.display_name || '').toLowerCase()}|${month}|${day}`;
    deduped.set(key, {
      id: `birthday-member-${member.user_id}-${viewYear}`,
      title: member.display_name + (age > 0 ? ` (${age})` : ''),
      starts_at: startsAt,
      ends_at: null,
      all_day: true,
      color: '#f43f5e',
      is_recurring: false,
      _isBirthday: true,
    });
  }

  return Array.from(deduped.values());
}
