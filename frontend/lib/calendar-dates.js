import { parseDate } from './helpers';

// End instants are exclusive: an event ending at midnight does not also
// occupy the following day. Events without a duration occupy their start day.
export function eventOccursOn(event, date) {
  const start = parseDate(event.starts_at);
  if (!start || Number.isNaN(start.getTime())) return false;
  const dayStart = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );
  const nextDay = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + 1,
  );
  const end = parseDate(event.ends_at);
  return start < nextDay && (end > start ? end > dayStart : start >= dayStart);
}

function lasts(event) {
  return !event.all_day && !event._isBirthday && parseDate(event.ends_at) > parseDate(event.starts_at);
}

// An event for nobody in particular or for everyone concerns each member.
function sharePeople(a, b) {
  const [left, right] = [a, b].map((event) => (
    Array.isArray(event.assigned_to) && event.assigned_to.length ? event.assigned_to.map(String) : null
  ));
  return !left || !right || left.some((id) => right.includes(id));
}

// Until when an event runs at the same time as earlier ones for the same
// people, or null. Expects `earlier` to start no later than the event.
export function overlapEnd(event, earlier) {
  if (!lasts(event)) return null;
  const ends = earlier
    .filter((other) => lasts(other) && sharePeople(other, event))
    .map((other) => parseDate(other.ends_at))
    .filter((end) => end > parseDate(event.starts_at));
  return ends.length ? new Date(Math.min(parseDate(event.ends_at), Math.max(...ends))) : null;
}
