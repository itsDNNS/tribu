import { CalendarDays } from 'lucide-react';
import { dayContext } from './stageModel';
import { Avatar } from './StageCards';

export function contextDate(event, locale, t) {
  return event.until ? t('display.stage.context_until').replace(
    '{date}', new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(event.until)
  ) : null;
}

function Group({ entries, label, members, locale, t }) {
  if (!entries.length) return null;
  const limit = 4;
  return (
    <div className="stage-context-group">
      <span className="stage-context-label">{label}</span>
      <ul className="stage-context-items">
        {entries.slice(0, limit).map((event) => (
          <li key={event.key} className="stage-context-event" title={event.title}>
            <span className="stage-context-person" role="group" aria-label={event.member_refs.length ? event.member_refs.map((ref) => members[ref]?.display_name).filter(Boolean).join(", ") : undefined}>
              {event.member_refs.length
                ? event.member_refs.slice(0, 4).map((ref) => <Avatar key={ref} member={members[ref]} index={ref} size={22} />)
                : <CalendarDays size={18} aria-hidden="true" />}
              {event.member_refs.length > 4 && <small>+{event.member_refs.length - 4}</small>}
            </span>
            <strong>{event.member_refs.length === 1 && members[event.member_refs[0]]?.display_name && <span className="stage-context-person-name">{members[event.member_refs[0]].display_name} · </span>}{event.title}</strong>
            {contextDate(event, locale, t) && <small>{contextDate(event, locale, t)}</small>}
          </li>
        ))}
        {entries.length > limit && (
          <li className="stage-context-more" title={entries.slice(limit).map((event) => event.title).join(', ')}>+{entries.length - limit}</li>
        )}
      </ul>
    </div>
  );
}

export default function DayContext({ events, day, ahead, members, locale, t }) {
  const { contexts, allDay } = dayContext(events, day);
  if (!contexts.length && !allDay.length) return null;
  return (
    <section className="stage-day-context" data-testid="display-day-context">
      <Group entries={contexts} label={t(ahead ? 'display.stage.context_tomorrow' : 'display.stage.context_today')} members={members} locale={locale} t={t} />
      <Group entries={allDay} label={t('all_day')} members={members} locale={locale} t={t} />
    </section>
  );
}
