import { Download, Rss } from 'lucide-react';
import { t } from '../../lib/i18n';
import { getMemberColor } from '../../lib/member-colors';
import { CALENDAR_EVENT_ICON_OPTIONS, calendarEventIconLabel } from '../../lib/calendar-icons';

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
