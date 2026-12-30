import { useState } from "react";
import { CalendarDays, MapPin, Users } from "lucide-react";
import { useApp } from "../../contexts/AppContext";
import { apiUpdateEvent } from "../../lib/api";
import { t } from "../../lib/i18n";
import { errorText, parseDate } from "../../lib/helpers";
import MemberAvatar from "../MemberAvatar";
import { AssignChips, eventSourceMeta, isExternalEvent, mapsLinksForLocation } from "./CalendarHelpers";
import EventReminderControl from "./EventReminderControl";
import { showsReminderControl } from "../../lib/reminderMute";

export const calendarDateKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

export const isReadonlyEvent = (event) =>
  event._isBirthday || isExternalEvent(event);

const dateKey = calendarDateKey;

const toSelection = (value) =>
  value === "all" ? ["all"] : Array.isArray(value) ? value.map(Number) : [];

function FeedAssignEditor({ event, members, messages, onAssigned, onContextChange }) {
  const { demoMode, setEvents, loadDashboard } = useApp();
  const saved = toSelection(event.assigned_to);
  const [draft, setDraft] = useState(saved);
  const [context, setContext] = useState(Boolean(event.display_as_context));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const assignmentDirty = draft.length !== saved.length || draft.some((v) => !saved.includes(v));
  const contextDirty = Boolean(event.all_day && onContextChange && context !== Boolean(event.display_as_context));
  const dirty = assignmentDirty || contextDirty;
  const save = async () => {
    if (busy || !dirty) return;
    const next = draft.includes("all") ? "all" : draft;
    const patch = { ...(assignmentDirty ? { assigned_to: next } : {}), ...(contextDirty ? { display_as_context: context } : {}) };
    setBusy(true);
    setError("");
    try {
      if (!demoMode) {
        const { ok, data } = await apiUpdateEvent(event.id, patch);
        if (!ok) {
          setError(errorText(data?.detail, t(messages, "toast.error"), messages));
          return;
        }
      }
      setEvents?.((prev) => prev.map((ev) => (ev.id === event.id ? { ...ev, ...patch } : ev)));
      if (assignmentDirty) onAssigned(next);
      if (contextDirty) onContextChange(context);
      if (!demoMode) Promise.resolve(loadDashboard?.()).catch(() => {});
    } catch {
      setError(t(messages, "toast.error"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="tc-assign-editor" data-unsaved={dirty || undefined}>
      <div role="group" aria-label={t(messages, "module.calendar.assign_to")}>
        <AssignChips members={members} assignedTo={draft} setAssignedTo={setDraft} messages={messages} disabled={busy} />
      </div>
      {event.all_day && onContextChange && (
        <label className="tc-check">
          <input type="checkbox" checked={context} onChange={(e) => setContext(e.target.checked)} disabled={busy} />
          {t(messages, "module.calendar.display_as_context")}
        </label>
      )}
      {event.is_recurring && <p className="tc-remind-hint">{t(messages, "module.calendar.edit_recurring_warning")}</p>}
      <button type="button" className="tc-btn primary small" disabled={!dirty || busy} onClick={save}>
        {t(messages, "save")}
      </button>
      {error && <p role="alert" className="tc-error">{error}</p>}
    </div>
  );
}

// "A family moment": date and time, people, place, my reminder and notes.
// The calendar adds edit and delete; Today shows it with a way into the
// calendar (Tribu 2.0, K5).
export default function EventDetails({
  event,
  members,
  messages,
  locale,
  timeFormat,
  me,
  onReminderChange,
  onAssigned,
  onContextChange,
  reminderRef,
}) {
  const time = (value) => {
    const date = parseDate(value);
    return date
      ? date.toLocaleTimeString(locale, {
          hour: timeFormat === "12h" ? "numeric" : "2-digit",
          minute: "2-digit",
          hour12: timeFormat === "12h",
        })
      : "";
  };
  const participants = (entry) =>
    entry.assigned_to === "all"
      ? members
      : members.filter(
          (m) =>
            Array.isArray(entry.assigned_to) &&
            entry.assigned_to.map(String).includes(String(m.user_id)),
        );
  const lastAllDayDate =
    event.all_day && event.ends_at
      ? new Date(new Date(event.ends_at).getTime() - 1)
      : null;
  const mapLinks = mapsLinksForLocation(event.location);
  const source = eventSourceMeta(event, messages);
  return (
    <>
      <h3 className="tc-detail-title">{event.title}</h3>
      <div className="tc-detail-line">
        <CalendarDays size={20} />
        <div>
          <strong>
            {parseDate(event.starts_at)?.toLocaleDateString(locale, {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
            {lastAllDayDate &&
            dateKey(lastAllDayDate) !== dateKey(parseDate(event.starts_at))
              ? ` – ${lastAllDayDate.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" })}`
              : ""}
          </strong>
          <p>
            {event.all_day ? t(messages, "all_day") : time(event.starts_at)}
            {!event.all_day && event.ends_at
              ? ` – ${dateKey(parseDate(event.ends_at)) !== dateKey(parseDate(event.starts_at)) ? parseDate(event.ends_at).toLocaleDateString(locale) + " " : ""}${time(event.ends_at)}`
              : ""}
          </p>
        </div>
      </div>
      <div className="tc-detail-line">
        <Users size={20} />
        {onAssigned && source ? (
          <FeedAssignEditor
            key={event.id}
            event={event}
            members={members}
            messages={messages}
            onAssigned={onAssigned}
            onContextChange={onContextChange}
          />
        ) : (
          <div className="tc-people">
            {participants(event).length
              ? participants(event).map((member) => (
                  <span key={member.user_id}>
                    <MemberAvatar member={member} index={members.indexOf(member)} size={24} />
                    {member.display_name}
                  </span>
                ))
              : t(messages, "module.tasks.unassigned")}
          </div>
        )}
      </div>
      {event.location && (
        <div className="tc-detail-line">
          <MapPin size={20} />
          <div>
            {event.location}
            {mapLinks && (
              <p>
                <a href={mapLinks.google} target="_blank" rel="noreferrer">
                  {t(messages, "module.calendar.open_google_maps")}
                </a>{" "}
                ·{" "}
                <a
                  href={mapLinks.openStreetMap}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t(messages, "module.calendar.open_openstreetmap")}
                </a>
              </p>
            )}
          </div>
        </div>
      )}
      {onReminderChange && showsReminderControl(event, me) && (
        <EventReminderControl
          ref={reminderRef}
          event={event}
          messages={messages}
          onChange={onReminderChange}
        />
      )}
      {event.description && (
        <p className="tc-detail-description">{event.description}</p>
      )}
      {source && (
        <div className="tc-detail-line">
          <source.Icon size={20} aria-hidden="true" />
          <div>
            <strong className="tc-detail-source">{source.label}</strong>
            {isExternalEvent(event) && <p>{t(messages, "module.calendar.source_readonly_hint")}</p>}
          </div>
        </div>
      )}
    </>
  );
}
