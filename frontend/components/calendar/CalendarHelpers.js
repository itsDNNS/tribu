import { Cake, Copy, Download, MapPin, Pencil, Repeat, Rss, Trash2 } from 'lucide-react';
import { prettyDate } from '../../lib/helpers';
import { t } from '../../lib/i18n';
import { getMemberColor } from '../../lib/member-colors';
import { CALENDAR_EVENT_ICON_OPTIONS, calendarEventIconLabel, getCalendarEventIcon } from '../../lib/calendar-icons';
import AssignedBadges from '../AssignedBadges';

export const RECURRENCE_OPTIONS = [
  { value: '', key: 'module.calendar.no_repeat' },
  { value: 'daily', key: 'module.calendar.repeat_daily' },
  { value: 'weekly', key: 'module.calendar.repeat_weekly' },
  { value: 'biweekly', key: 'module.calendar.repeat_biweekly' },
  { value: 'monthly', key: 'module.calendar.repeat_monthly' },
  { value: 'monthly_weekday', key: 'module.calendar.repeat_monthly_weekday' },
  { value: 'monthly_last_weekday', key: 'module.calendar.repeat_monthly_last_weekday' },
  { value: 'yearly', key: 'module.calendar.repeat_yearly' },
  { value: 'yearly_weekday', key: 'module.calendar.repeat_yearly_weekday' },
  { value: 'yearly_last_weekday', key: 'module.calendar.repeat_yearly_last_weekday' },
];

export function mapsLinksForLocation(location) {
  const query = encodeURIComponent((location || '').trim());
  if (!query) return null;
  return {
    google: `https://www.google.com/maps/search/?api=1&query=${query}`,
    openStreetMap: `https://www.openstreetmap.org/search?query=${query}`,
  };
}

export const isExternalEvent = (ev) =>
  !ev._isBirthday && ev.source_type === 'subscription';

export function eventSourceMeta(ev, messages) {
  if (ev._isBirthday || (ev.source_type !== 'import' && ev.source_type !== 'subscription')) return null;
  const subscription = ev.source_type === 'subscription';
  const label = (ev.source_name || '').trim() || t(
    messages,
    subscription ? 'module.calendar.source_subscription' : 'module.calendar.source_import',
  );
  return { sourceType: ev.source_type, label, Icon: subscription ? Rss : Download };
}

export function CalendarIconSelect({ value, onChange, messages, id, className }) {
  return (
    <select
      id={id}
      className={className}
      aria-label={t(messages, 'module.calendar.icon')}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{t(messages, 'module.calendar.icon_none')}</option>
      {CALENDAR_EVENT_ICON_OPTIONS.map((o) => (
        <option key={o.key} value={o.key}>
          {o.emoji} {calendarEventIconLabel(o, messages)}
        </option>
      ))}
    </select>
  );
}

export function AssignChips({ members, assignedTo, setAssignedTo, messages, disabled = false }) {
  const toggle = (id) => {
    if (disabled) return;
    if (id === 'all') {
      setAssignedTo((prev) => prev.includes('all') ? [] : ['all']);
      return;
    }
    setAssignedTo((prev) => {
      const filtered = prev.filter((v) => v !== 'all');
      return filtered.includes(id) ? filtered.filter((v) => v !== id) : [...filtered, id];
    });
  };

  return (
    <div className="assign-chips">
      <button
        type="button"
        className={`assign-chip${assignedTo.includes('all') ? ' assign-chip-active' : ''}`}
        aria-pressed={assignedTo.includes('all')}
        disabled={disabled}
        onClick={() => toggle('all')}
      >
        {t(messages, 'module.calendar.assign_all')}
      </button>
      {members.map((m, i) => {
        const memberId = Number(m.user_id);
        const selected = assignedTo.includes('all') || assignedTo.includes(memberId);
        const color = getMemberColor(m, i);
        return (
          <button
            key={m.user_id}
            type="button"
            className={`assign-chip${selected ? ' assign-chip-active' : ''}`}
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => toggle(memberId)}
            style={{ borderColor: color, ...(selected && { background: color }) }}
          >
            {m.display_name}
          </button>
        );
      })}
    </div>
  );
}

export function EventCard({ ev, index, messages, lang, timeFormat, onDelete, onEdit, onDuplicate, members }) {
  const source = eventSourceMeta(ev, messages);
  const external = isExternalEvent(ev);
  const editable = !!onEdit && !ev._isBirthday && !external;
  const cardClickable = editable;
  const mapsLinks = mapsLinksForLocation(ev.location);
  const eventIcon = !ev._isBirthday ? getCalendarEventIcon(ev.icon, messages) : null;

  return (
    <div className="day-event-card" style={{ borderColor: ev.color || getMemberColor(null, index), cursor: cardClickable ? 'pointer' : undefined }} onClick={() => cardClickable && onEdit(ev)}>
      <div style={{ flex: 1 }}>
        <div className="event-card-title">
          {ev._isBirthday && <Cake size={14} style={{ color: '#f43f5e', flexShrink: 0 }} aria-hidden="true" />}
          {eventIcon && <span className="event-card-icon" aria-label={eventIcon.label}>{eventIcon.emoji}</span>}
          {ev.title}
          {ev.is_recurring && <Repeat size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />}
          {source && (
            <span
              className="event-card-source-badge"
              data-source-type={source.sourceType}
              title={source.label}
            >
              <source.Icon size={11} aria-hidden="true" />
              <span className="event-card-source-label">{source.label}</span>
            </span>
          )}
        </div>
        <div className="event-card-meta">{prettyDate(ev.starts_at, lang, timeFormat)}</div>
        {ev.location && (
          <div className="event-card-location">
            <MapPin size={13} aria-hidden="true" />
            <span>{ev.location}</span>
            {mapsLinks && (
              <span className="event-card-map-links">
                <a href={mapsLinks.google} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                  {t(messages, 'module.calendar.open_google_maps')}
                </a>
                <a href={mapsLinks.openStreetMap} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                  {t(messages, 'module.calendar.open_openstreetmap')}
                </a>
              </span>
            )}
          </div>
        )}
        {external && (
          <div className="event-card-source-hint">{t(messages, 'module.calendar.source_readonly_hint')}</div>
        )}
        {members && <AssignedBadges assignedTo={ev.assigned_to} members={members} />}
      </div>
      {editable && !ev.is_recurring && (
        <button type="button" className="event-card-action" onClick={(e) => { e.stopPropagation(); onEdit(ev); }}
          aria-label={t(messages, 'aria.edit_event').replace('{title}', ev.title)}>
          <Pencil size={14} />
        </button>
      )}
      {onDuplicate && !ev._isBirthday && (
        <button type="button" className="event-card-action" onClick={(e) => { e.stopPropagation(); onDuplicate(ev); }}
          aria-label={t(messages, 'aria.duplicate_event').replace('{title}', ev.title)}>
          <Copy size={14} />
        </button>
      )}
      {onDelete && !ev._isBirthday && (
        <button type="button" className="event-card-action" onClick={(e) => { e.stopPropagation(); onDelete(ev); }}
          aria-label={t(messages, 'aria.delete_event').replace('{title}', ev.title)}>
          <Trash2 size={14} />
        </button>
      )}
    </div>
  );
}
