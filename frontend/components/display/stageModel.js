// Pure helpers for the shared-home "stage" display. Everything here is
// deterministic so the layout can be unit tested without timers.

export const SIDE_CARDS = ['dinner', 'shopping', 'weather', 'reminders', 'school', 'soon', 'stars', 'birthdays'];
export const WIDE_CARDS = ['people', 'week', 'timetable'];
// Cards that need a large zone ("bottom_large").
export const LARGE_CARDS = ['timetable'];
// How the stage divides the screen (backend/app/core/display_layouts.py).
export const ARRANGEMENTS = ['standard', 'bottom_large', 'right_tall', 'timetable'];
export const ZONES = ['a', 'b', 'c', 'd'];
export const ZONE_CARDS = { a: SIDE_CARDS, b: SIDE_CARDS, c: SIDE_CARDS, d: WIDE_CARDS };

const DEFAULT_LAYOUT = {
  zones: {
    a: { cards: ['dinner', 'shopping', 'weather'], interval_seconds: 60 },
    b: { cards: ['reminders', 'school'], interval_seconds: 60 },
    c: { cards: ['soon', 'stars'], interval_seconds: 60 },
    d: { cards: ['people', 'week'], interval_seconds: 60 },
  },
  stagger: true,
  skip_empty: true,
  pause_on_touch: true,
  day_parts: { morning_start: '05:30', morning_end: '09:00', evening_start: '18:00', night_start: '22:00' },
  eink_format: 'compact',
  language: 'auto',
  theme_mode: 'auto',
  arrangement: 'standard',
  timetable_id: null,
  timetable_pin: { enabled: false, from: '06:30', until: '08:00' },
};

const THEME_MODES = ['auto', 'light', 'dark'];

// Pre-theme_mode configs only had this on/off dimming flag; keep old devices looking the same.
function themeMode(source) {
  if (THEME_MODES.includes(source.theme_mode)) return source.theme_mode;
  if (typeof source.night_dim === 'boolean') return source.night_dim ? 'auto' : 'light';
  return DEFAULT_LAYOUT.theme_mode;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function clamp(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

// Mirrors backend/app/core/display_layouts.py so a stale or partial config never breaks the wall.
export function normalizeStageConfig(config) {
  const mode = config?.display_mode === 'eink' ? 'eink' : 'tablet';
  const source = config?.layout_config?.version === 2 ? config.layout_config : {};
  const zones = {};
  for (const zone of ZONES) {
    const fallback = DEFAULT_LAYOUT.zones[zone];
    const raw = source.zones?.[zone];
    const cards = Array.isArray(raw?.cards)
      ? [...new Set(raw.cards.filter((card) => ZONE_CARDS[zone].includes(card)))].slice(0, 6)
      : [];
    zones[zone] = {
      cards: cards.length ? cards : fallback.cards,
      interval_seconds: clamp(raw?.interval_seconds, 15, 600, fallback.interval_seconds),
    };
  }
  const dayParts = { ...DEFAULT_LAYOUT.day_parts };
  for (const key of Object.keys(dayParts)) {
    if (TIME_RE.test(source.day_parts?.[key] || '')) dayParts[key] = source.day_parts[key];
  }
  const flag = (key) => (typeof source[key] === 'boolean' ? source[key] : DEFAULT_LAYOUT[key]);
  return {
    mode,
    refreshSeconds: clamp(config?.refresh_interval_seconds, mode === 'eink' ? 300 : 30, 86400, mode === 'eink' ? 600 : 60),
    zones,
    stagger: flag('stagger'),
    skipEmpty: flag('skip_empty'),
    pauseOnTouch: flag('pause_on_touch'),
    dayParts,
    einkFormat: source.eink_format === 'large' ? 'large' : 'compact',
    language: typeof source.language === 'string' ? source.language : 'auto',
    themeMode: themeMode(source),
    arrangement: ARRANGEMENTS.includes(source.arrangement)
      ? source.arrangement
      : source.content === 'timetable' ? 'timetable' : 'standard',
    timetablePin: {
      enabled: typeof source.timetable_pin?.enabled === 'boolean' ? source.timetable_pin.enabled : DEFAULT_LAYOUT.timetable_pin.enabled,
      from: TIME_RE.test(source.timetable_pin?.from || '') ? source.timetable_pin.from : DEFAULT_LAYOUT.timetable_pin.from,
      until: TIME_RE.test(source.timetable_pin?.until || '') ? source.timetable_pin.until : DEFAULT_LAYOUT.timetable_pin.until,
    },
    timetableId: Number.isInteger(source.timetable_id) && source.timetable_id > 0 ? source.timetable_id : null,
  };
}

export function resolveLanguage(configured, preferred = [], supported = [], fallback = null) {
  const available = new Set(supported);
  const candidates = configured && configured !== 'auto' ? [configured] : [...preferred, fallback];
  for (const candidate of candidates) {
    const code = String(candidate || '').toLowerCase().split('-')[0];
    if (available.has(code)) return code;
  }
  return 'en';
}

// Backend timestamps are naive local wall-clock strings.
export function parseLocal(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function minutesOf(hhmm) {
  const match = TIME_RE.exec(hhmm || '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
}

export function dayPart(now, dayParts) {
  const minute = now.getHours() * 60 + now.getMinutes();
  const morningStart = minutesOf(dayParts.morning_start);
  const morningEnd = minutesOf(dayParts.morning_end);
  const eveningStart = minutesOf(dayParts.evening_start);
  const nightStart = minutesOf(dayParts.night_start);
  const within = (from, to) => (from <= to ? minute >= from && minute < to : minute >= from || minute < to);
  if (within(nightStart, morningStart)) return 'night';
  if (within(morningStart, morningEnd)) return 'morning';
  if (within(eveningStart, nightStart)) return 'evening';
  return 'day';
}

export const looksAhead = (part) => part === 'evening' || part === 'night';

export function sameDay(a, b) {
  return a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function eventDayLabel(start, now, locale, t) {
  if (sameDay(start, now)) return '';
  if (sameDay(start, addDays(now, 1))) return t('display.stage.tomorrow');
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(start);
}

function eventKey(event) {
  return JSON.stringify([event.title, event.starts_at, event.ends_at, [...(event.member_refs || [])].sort((a, b) => a - b)]);
}

function eventEnd(event, start) {
  return parseLocal(event.ends_at) || new Date(start.getTime() + 60 * 60 * 1000);
}

// The hero shows the first timed event that has not ended yet; "live" when it already started.
export function upcomingEvents(dashboard, now) {
  const seen = new Set();
  const all = [];
  for (const event of [...(dashboard.today_events || []), ...(dashboard.tomorrow_events || []), ...(dashboard.next_events || [])]) {
    if (event.all_day || seen.has(eventKey(event))) continue;
    const start = parseLocal(event.starts_at);
    if (!start) continue;
    seen.add(eventKey(event));
    const end = eventEnd(event, start);
    if (end <= now) continue;
    all.push({ ...event, start, end, live: start <= now });
  }
  all.sort((a, b) => a.start - b.start);
  return all;
}

// A routine that is already running should not monopolize the hero while an
// appointment approaches. Keep the existing chronological list for callers.
export function focusEvents(dashboard, now) {
  const events = upcomingEvents(dashboard, now);
  const future = events.filter((event) => !event.live);
  const running = events.filter((event) => event.live).sort((a, b) => a.end - b.end);
  const imminent = future[0] && future[0].start - now <= 90 * 60 * 1000;
  if (imminent || !running.length) return future;
  return [running[0], ...future];
}

// Preserve tonight's real appointments even after the configured evening switch.
export function stageLooksAhead(part, dashboard, now) {
  return looksAhead(part) && !upcomingEvents(dashboard, now).some((event) => !event.live && sameDay(event.start, now));
}

// Presentation metadata is opt-in. Ordinary all-day appointments remain
// visible as events, not as evergreen context. Use the same model for tablet
// and monochrome image renderers; never infer context from an event title.
export function dayContext(events, day) {
  const contexts = new Map();
  const allDay = new Map();
  for (const event of events || []) {
    if (!event.all_day) continue;
    const refs = [...(event.member_refs || [])].sort((a, b) => a - b);
    const key = JSON.stringify([event.title, refs, event.color, event.icon]);
    const start = parseLocal(event.starts_at);
    const end = parseLocal(event.ends_at);
    // Calendar end dates are exclusive at midnight; an event ending on
    // January 11 occupies January 10 as its last day.
    const lastDay = end && start && end > start ? new Date(end.getTime() - 1) : null;
    const until = lastDay && !sameDay(lastDay, day) && lastDay > day ? lastDay : null;
    const target = event.display_as_context ? contexts : allDay;
    const existing = target.get(key);
    if (!existing || (until && (!existing.until || until > existing.until))) {
      target.set(key, { ...event, key, member_refs: refs, until });
    }
  }
  return { contexts: [...contexts.values()], allDay: [...allDay.values()] };
}


export function weekEventsForDay(events, day, now) {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return (events || []).filter((event) => {
    const start = parseLocal(event.starts_at);
    if (!start) return false;
    const end = parseLocal(event.ends_at) || start;
    if (event.all_day && event.display_as_context) {
      // Current context belongs to the fixed strip, not seven copies in the
      // week. A new future context is still advertised once when it begins.
      if (dayStart <= todayStart || !sameDay(start, day)) return false;
      return !(events || []).some((other) => {
        if (other === event || !other.all_day || !other.display_as_context || other.title !== event.title) return false;
        if (JSON.stringify([...(other.member_refs || [])].sort()) !== JSON.stringify([...(event.member_refs || [])].sort())) return false;
        const previousStart = parseLocal(other.starts_at);
        const previousEnd = parseLocal(other.ends_at);
        return previousStart && previousStart < dayStart && previousEnd && previousEnd >= dayStart;
      });
    }
    return start < addDays(dayStart, 1) && (end > dayStart || sameDay(start, day));
  });
}

export const urgentDisplayTask = (task) => task.due_state === 'overdue' || (task.due_state === 'today' && task.priority === 'high');
export function orderedDisplayTasks(tasks) {
  return [...(tasks || [])].sort((a, b) => Number(urgentDisplayTask(b)) - Number(urgentDisplayTask(a)));
}

// Short blocks can show their start and name in the free space following
// their actual duration. For dense/overlapping rows a time-labelled list is
// more honest than clipped or stacked text over the next appointment.
export function laneLabels(blocks, canFit = () => true) {
  const ordered = [...blocks].sort((a, b) => a.left - b.left);
  const labels = ordered.map((block, index) => {
    const next = ordered[index + 1]?.left ?? 100;
    return { ...block, available: Math.max(0, next - block.left), point: block.width < 12 };
  });
  return { labels, compact: labels.some((block) => block.available < 11 || block.available + 0.1 < block.width || !canFit(block)) };
}

// Lanes (one per member, plus "everyone") for a single day, positioned in percent of the visible hours.
export function timeline(events, now, { day = now, showNow = true } = {}) {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const minutesIntoDay = (date) => Math.min(24 * 60, Math.max(0, (date - dayStart) / 60000));
  const timed = [];
  const allDay = [];
  for (const event of events || []) {
    if (event.all_day) {
      allDay.push(event);
      continue;
    }
    const start = parseLocal(event.starts_at);
    if (start) timed.push({ ...event, start, end: eventEnd(event, start) });
  }
  let startHour = 6;
  let endHour = 22;
  for (const event of timed) {
    startHour = Math.min(startHour, Math.floor(minutesIntoDay(event.start) / 60));
    endHour = Math.max(endHour, Math.ceil(minutesIntoDay(event.end) / 60));
  }
  const span = (endHour - startHour) * 60 || 60;
  const pct = (date) => Math.min(100, Math.max(0, ((minutesIntoDay(date) - startHour * 60) / span) * 100));
  const lanes = new Map();
  for (const event of timed) {
    const refs = event.member_refs?.length ? event.member_refs : [null];
    for (const ref of refs) {
      const key = ref === null ? 'all' : String(ref);
      if (!lanes.has(key)) lanes.set(key, { ref, blocks: [] });
      const left = pct(event.start);
      lanes.get(key).blocks.push({ ...event, left, width: Math.max(1.5, pct(event.end) - left) });
    }
  }
  const ordered = [...lanes.values()].sort((a, b) => (a.ref === null) - (b.ref === null) || (a.ref ?? 0) - (b.ref ?? 0));
  return {
    startHour,
    endHour,
    lanes: ordered,
    allDay,
    nowPct: showNow && sameDay(dayStart, now) ? pct(now) : null,
  };
}

export function mealsFor(dashboard, day) {
  const iso = isoDate(day);
  return (dashboard.meals || []).filter((meal) => meal.plan_date === iso);
}

// Strip only presentation separators, never the source calendar titles.
export function displayLabel(text) {
  return String(text ?? '').replace(/\s*[·•]\s*/g, ' ');
}

export function shoppingItems(lists, limit) {
  const multi = lists.length > 1;
  return lists.flatMap((list, li) =>
    list.items.map((label, ii) => ({ key: `${li}-${ii}-${label}`, label: displayLabel(label), listName: multi ? list.name : '' })),
  ).slice(0, limit);
}

export function isoDate(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function soonItems(dashboard) {
  const items = [
    ...(dashboard.countdowns || []).map((item) => ({ kind: 'event', title: item.title, days: item.days_until, date: item.starts_on })),
    ...(dashboard.upcoming_birthdays || []).map((item) => ({ kind: 'birthday', title: item.person_name, days: item.days_until, date: item.occurs_on })),
  ];
  return items.sort((a, b) => a.days - b.days);
}

// Whether a card has something useful to show; empty cards are skipped in the rotation.
export function cardHasContent(card, dashboard, { ahead = false, now = new Date() } = {}) {
  switch (card) {
    case 'dinner':
      return mealsFor(dashboard, ahead ? addDays(now, 1) : now).length > 0;
    case 'shopping':
      return (dashboard.shopping?.open_count || 0) > 0;
    case 'weather':
      return Boolean(dashboard.weather) || dashboard.weather_configured === true;
    case 'reminders':
      return (dashboard.due_tasks || []).length > 0 || (ahead && (dashboard.routines || []).some((routine) => !routine.done));
    case 'school':
      return ((ahead ? dashboard.tomorrow_school_timetables : dashboard.today_school_timetables) || []).length > 0;
    case 'soon':
      return soonItems(dashboard).length > 0;
    case 'stars':
      return (dashboard.rewards?.members || []).length > 0;
    case 'birthdays':
      return (dashboard.upcoming_birthdays || []).length > 0;
    case 'people':
      return (dashboard.members || []).length > 0;
    case 'week':
      return true;
    case 'timetable':
      return (dashboard.school_weeks || []).length > 0;
    default:
      return false;
  }
}

// The zones an arrangement shows: "right_tall" merges b into a, "timetable"
// shows none (the whole screen is the timetable).
export function activeZones(arrangement) {
  if (arrangement === 'timetable') return [];
  if (arrangement === 'right_tall') return ['a', 'c', 'd'];
  return ZONES;
}

// Whether the large zone keeps the timetable now: a school day of some plan
// within the pinned window.
export function timetablePinned(config, dashboard, now) {
  if (config.arrangement !== 'bottom_large' || !config.timetablePin.enabled) return false;
  const weeks = dashboard.school_weeks || [];
  const weekday = now.getDay() === 0 ? 7 : now.getDay();
  if (!weeks.some((week) => weekday <= 5 || (weekday === 6 && week.include_saturday))) return false;
  const at = now.getHours() * 60 + now.getMinutes();
  return minutesOf(config.timetablePin.from) <= at && at < minutesOf(config.timetablePin.until);
}

// The cards a zone rotates: large cards only in a large zone, the pinned
// timetable alone while it is pinned.
export function zoneCards(zone, config, dashboard, { ahead, now }) {
  if (zone === 'd' && timetablePinned(config, dashboard, now)) return ['timetable'];
  const large = zone === 'd' && config.arrangement === 'bottom_large';
  const cards = config.zones[zone].cards.filter((card) => large || !LARGE_CARDS.includes(card));
  if (cards.includes('reminders') && (dashboard.due_tasks || []).some(urgentDisplayTask)) return ['reminders'];
  return rotatingCards(cards.length ? cards : DEFAULT_LAYOUT.zones[zone].cards, dashboard, { skipEmpty: config.skipEmpty, ahead, now });
}

export function rotatingCards(cards, dashboard, { skipEmpty, ahead, now }) {
  if (!skipEmpty) return cards;
  const filled = cards.filter((card) => cardHasContent(card, dashboard, { ahead, now }));
  // Keep the first card so a zone never disappears; it renders its own calm empty state.
  return filled.length ? filled : cards.slice(0, 1);
}

// WMO weather interpretation codes → icon and label key.
export function weatherKind(code) {
  if (code === 0) return 'clear';
  if (code === 1 || code === 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'cloudy';
}

export function weatherEmptyKey(dashboard) {
  return dashboard?.weather_configured === false ? 'display.stage.weather_empty' : 'display.stage.weather_unavailable';
}

export function formatClock(date, locale, timeFormat) {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: timeFormat === '12h' }).format(date);
}

export function initials(name) {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}
