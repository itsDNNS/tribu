import { showFormError } from '../../lib/helpers';
import { isNetworkFailure } from '../../lib/offline';
import { useId, useRef, useState } from 'react';
import CalendarDialog from './CalendarDialog';
import { requestClose } from '../ModalDialog';
import MemberAvatar from '../MemberAvatar';
import { CalendarIconSelect, RECURRENCE_OPTIONS } from './CalendarHelpers';
import { t } from '../../lib/i18n';
import { retargetCreateDraft } from './draftDates';
import {
  WEEKDAYS,
  WEEKLY_RECURRENCES,
  selectedWeekdays,
  toggleWeekday,
  weekdayLabel,
} from '../../lib/calendar-recurrence';
import { calendarEventStyle } from '../../lib/calendar-colors';
import CalendarColorPicker from './CalendarColorPicker';

// A half-typed date counts as empty and stays in the field, where the form check stops
// saving; writing the last date back would break off typing. A fifth year digit is dropped.
function DateInput({ value, onDate, ...props }) {
  const [missing, setMissing] = useState(false);
  const change = (typed) => {
    if (/^\d{5}/.test(typed)) return;
    setMissing(props.required && !typed);
    if (typed || !props.required) onDate(typed);
  };
  return <input type="date" {...props} value={missing ? '' : value} onChange={(e) => change(e.target.value)} />;
}

export default function EventEditor({
  cal,
  editing,
  members,
  messages,
  locale,
  onClose,
  onDelete,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const endTime = useRef('15:00');
  const copy = (key) => t(messages, `module.calendar.mockup.${key}`);
  const field = (name) => {
    const key = editing ? `edit${name[0].toUpperCase()}${name.slice(1)}` : name;
    return [cal[key], cal[`set${key[0].toUpperCase()}${key.slice(1)}`]];
  };
  const [title, setTitle] = field('title');
  const [startsAt, setStartsAt] = field('startsAt');
  const [endsAt, setEndsAt] = field('endsAt');
  const [location, setLocation] = field('location');
  const [description, setDescription] = field('description');
  const [assigned, setAssigned] = field('assignedTo');
  const [color, setColor] = field('color');
  const [recurrence, setRecurrence] = field('recurrence');
  const [recurrenceEnd, setRecurrenceEnd] = field('recurrenceEnd');
  const [recurrenceWeekdays, setRecurrenceWeekdays] = field('recurrenceWeekdays');
  const [icon, setIcon] = field('icon');
  const [allDay, setAllDay] = field('allDay');
  const [displayAsContext, setDisplayAsContext] = field('displayAsContext');
  const [remindOnlyCreator, setRemindOnlyCreator] = field('remindOnlyCreator');
  const remindHintId = useId();
  const occurrenceEdit = editing && Boolean(cal.editingOccurrence);
  // The creator chooses who is reminded; everyone else only sees it.
  const choosesReminder = !editing || (!occurrenceEdit && cal.ownsEditingEvent);
  const remindedMember =
    editing && !choosesReminder && cal.editingEvent?.remind_only_creator
      ? members.find(
          (m) => String(m.user_id) === String(cal.editingEvent.created_by_user_id),
        )
      : null;
  const date = startsAt?.slice(0, 10) || '';
  const endDate = endsAt?.slice(0, 10) || date;
  const [advanced, setAdvanced] = useState(
    Boolean(recurrence || icon || allDay || (date && endDate !== date)),
  );
  const changeDate = (value) => {
    const shifted = retargetCreateDraft(value, startsAt, endsAt);
    setStartsAt(shifted.startsAt);
    setEndsAt(shifted.endsAt);
  };
  const submit = async (e) => {
    e.preventDefault();
    if (pending.current) return;
    if (endsAt && new Date(endsAt) <= new Date(startsAt)) {
      setError(copy('invalid_time'));
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const saved = await (editing ? cal.saveEdit(e) : cal.createEvent(e));
      if (saved) onClose();
      else setError(t(messages, 'toast.error'));
    } catch (error) {
      setError(t(messages, isNetworkFailure(error) ? 'error.NO_CONNECTION' : 'toast.error'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const toggleMember = (id) =>
    setAssigned((previous) => {
      const current = previous.includes('all')
        ? members.map((m) => Number(m.user_id))
        : previous.map(Number);
      return current.includes(Number(id))
        ? current.filter((v) => v !== Number(id))
        : [...current, Number(id)];
    });
  return (
    <CalendarDialog
      title={
        editing
          ? t(messages, 'module.calendar.edit_event')
          : cal.duplicateSource
            ? t(messages, 'module.calendar.duplicate_event')
            : copy('new_moment')
      }
      messages={messages}
      busy={busy}
      onClose={onClose}
      actions={
        <>
          {editing && (
            <button
              type="button"
              className="tc-btn danger left"
              disabled={busy}
              onClick={onDelete}
            >
              {copy('remove')}
            </button>
          )}
          <button
            type="button"
            className="tc-btn"
            disabled={busy}
            onClick={requestClose}
          >
            {t(messages, 'cancel')}
          </button>
          <button
            type="submit"
            form="calendar-event-form"
            className="tc-btn primary"
            disabled={busy}
          >
            {t(messages, 'save')}
          </button>
        </>
      }
    >
      <form id="calendar-event-form" onSubmit={submit}>
        <fieldset className="tc-form-grid" disabled={busy}>
          {editing && cal.editingEvent?.is_recurring && !occurrenceEdit && (
            <p className="tc-form-hint full">
              {t(messages, 'module.calendar.edit_recurring_warning')}
            </p>
          )}
          {cal.duplicateSource && !editing && (
            <p className="tc-form-hint full">
              {t(messages, 'module.calendar.duplicating_hint').replace(
                '{title}',
                cal.duplicateSource.title,
              )}
            </p>
          )}
          <label className="tc-field full">
            {copy('title_label')}
            <input
              autoFocus
              required
              maxLength={180}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <div className="event-when full">
            <label className="tc-field">
              {copy('date')}
              <DateInput required value={date} onDate={changeDate} />
            </label>
            <label className="tc-field">
              {copy('from')}
              <input
                type="time"
                required
                value={startsAt?.slice(11, 16) || ''}
                onChange={(e) => setStartsAt(`${date}T${e.target.value}`)}
              />
            </label>
            <label className="tc-field">
              {copy('until')}
              <input
                type="time"
                value={endsAt?.slice(11, 16) || ''}
                onChange={(e) =>
                  setEndsAt(e.target.value ? `${endDate}T${e.target.value}` : '')
                }
              />
            </label>
          </div>
          <div className="event-members full" role="group" aria-label={copy('people')}>
            <div className="event-members-head">
              <span>{copy('people')}</span>
              <label className="tc-check">
                <input
                  type="checkbox"
                  checked={assigned.includes('all')}
                  onChange={(e) => setAssigned(e.target.checked ? ['all'] : [])}
                />
                {copy('all_members')}
              </label>
            </div>
            <div className="tc-people">
              {members.map((member, index) => (
                <label key={member.user_id}>
                  <input
                    type="checkbox"
                    aria-label={member.display_name}
                    checked={
                      assigned.includes('all') ||
                      assigned.map(Number).includes(Number(member.user_id))
                    }
                    onChange={() => toggleMember(member.user_id)}
                  />
                  {member.profile_image && <MemberAvatar member={member} index={index} size={24} />}
                  <span>{member.display_name}</span>
                </label>
              ))}
            </div>
          </div>
          {choosesReminder ? (
            <div className="tc-remind full">
              <label className="tc-check">
                <input
                  type="checkbox"
                  checked={Boolean(remindOnlyCreator)}
                  aria-describedby={remindHintId}
                  onChange={(e) => setRemindOnlyCreator(e.target.checked)}
                />
                {t(messages, 'module.calendar.remind_only_me')}
              </label>
              <p id={remindHintId} className={remindOnlyCreator ? 'tc-remind-hint' : 'sr-only'}>
                {t(messages, 'module.calendar.remind_only_me_hint')}
              </p>
            </div>
          ) : (
            remindedMember && (
              <p className="tc-remind-hint full">
                {t(messages, 'module.calendar.remind_only_member').replace(
                  '{name}',
                  remindedMember.display_name,
                )}
              </p>
            )
          )}
          <label className="tc-field full">
            {copy('location')}
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              maxLength={180}
            />
          </label>
          <label className="tc-field full">
            {copy('notes')}
            <textarea
              aria-label={copy('notes')}
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <details
            className="tc-advanced full"
            open={advanced}
            onToggle={(e) => setAdvanced(e.currentTarget.open)}
          >
            <summary>{copy('advanced')}</summary>
            <div className="tc-form-grid">
              <label className="tc-field full">
                {copy('end_date')}
                <DateInput
                  value={endsAt?.slice(0, 10) || ''}
                  min={date}
                  onDate={(value) => {
                    endTime.current = endsAt?.slice(11, 16) || endTime.current;
                    setEndsAt(value && `${value}T${endTime.current}`);
                  }}
                />
              </label>
              <label className="tc-check full">
                <input
                  type="checkbox"
                  checked={allDay}
                  disabled={editing}
                  onChange={(e) => {
                    setAllDay(e.target.checked);
                    if (!e.target.checked) setDisplayAsContext(false);
                  }}
                />
                {t(messages, 'all_day')}
              </label>
              {allDay && (
                <label className="tc-check full">
                  <input type="checkbox" checked={Boolean(displayAsContext)} onChange={(e) => setDisplayAsContext(e.target.checked)} />
                  {t(messages, 'module.calendar.display_as_context')}
                </label>
              )}
              {!occurrenceEdit && (
                <label className="tc-field full">
                  {t(messages, 'module.calendar.recurring')}
                  <select
                    aria-label={t(messages, 'module.calendar.recurring')}
                    value={recurrence}
                    onChange={(e) => setRecurrence(e.target.value)}
                  >
                    {RECURRENCE_OPTIONS.map((o) => (
                      <option value={o.value} key={o.value}>
                        {t(messages, o.key)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {WEEKLY_RECURRENCES.includes(recurrence) && (
                <div
                  className="tc-field full"
                  role="group"
                  aria-label={t(messages, 'module.calendar.repeat_on')}
                >
                  <span>{t(messages, 'module.calendar.repeat_on')}</span>
                  <div className="tc-people">
                    {WEEKDAYS.map((weekday) => (
                      <label key={weekday}>
                        <input
                          type="checkbox"
                          checked={selectedWeekdays(recurrenceWeekdays, startsAt).includes(weekday)}
                          onChange={() =>
                            setRecurrenceWeekdays(toggleWeekday(recurrenceWeekdays, startsAt, weekday))
                          }
                        />
                        <span>{weekdayLabel(weekday, locale)}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
              {recurrence && (
                <label className="tc-field full">
                  {t(messages, 'module.calendar.repeat_until')}
                  <input
                    type="date"
                    value={recurrenceEnd}
                    onChange={(e) => setRecurrenceEnd(e.target.value)}
                  />
                </label>
              )}
              <div className="tc-field full">
                <span>{copy('color')}</span>
                <CalendarColorPicker
                  value={color}
                  onChange={setColor}
                  messages={messages}
                  autoStyle={calendarEventStyle(
                    { assigned_to: assigned.includes('all') ? 'all' : assigned },
                    members,
                  )}
                />
              </div>
              <label className="tc-field full">
                {t(messages, 'module.calendar.icon')}
                <CalendarIconSelect value={icon} onChange={setIcon} messages={messages} />
              </label>
            </div>
          </details>
          {error && (
            <p ref={showFormError} role="alert" className="tc-error full">
              {error}
            </p>
          )}
        </fieldset>
      </form>
    </CalendarDialog>
  );
}
