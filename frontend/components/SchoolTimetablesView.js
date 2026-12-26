import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Coffee, GraduationCap, Pencil, Plus, Save, Sparkles, Trash2 } from 'lucide-react';
import MemberAvatar from './MemberAvatar';
import { useApp } from '../contexts/AppContext';
import { useToast } from '../contexts/ToastContext';
import { useCurrentMinute } from '../hooks/useCurrentMinute';
import { useLoadStatus } from '../hooks/useLoadStatus';
import { currentPeriodPosition, openingWeekday, schoolToday, subjectPalette } from '../lib/schoolTimetable';
import {
  apiCreateSchoolTimetable,
  apiDeleteSchoolTimetable,
  apiListSchoolTimetables,
  apiUpdateSchoolTimetable,
} from '../lib/api';
import { t } from '../lib/i18n';
import { errorText, showFormError } from '../lib/helpers';
import { ConfirmDelete } from './ConfirmDialog';
import ListPlaceholder from './ListPlaceholder';

const WEEKDAYS = [
  { value: 1, shortKey: 'module.school_timetables.weekday.monday.short', fullKey: 'module.school_timetables.weekday.monday.full' },
  { value: 2, shortKey: 'module.school_timetables.weekday.tuesday.short', fullKey: 'module.school_timetables.weekday.tuesday.full' },
  { value: 3, shortKey: 'module.school_timetables.weekday.wednesday.short', fullKey: 'module.school_timetables.weekday.wednesday.full' },
  { value: 4, shortKey: 'module.school_timetables.weekday.thursday.short', fullKey: 'module.school_timetables.weekday.thursday.full' },
  { value: 5, shortKey: 'module.school_timetables.weekday.friday.short', fullKey: 'module.school_timetables.weekday.friday.full' },
  { value: 6, shortKey: 'module.school_timetables.weekday.saturday.short', fullKey: 'module.school_timetables.weekday.saturday.full' },
];

const DEFAULT_PERIODS = [
  { position: 1, label: '1', start_time: '08:00', end_time: '08:45', kind: 'lesson', break_label: '' },
  { position: 2, label: '', start_time: '08:45', end_time: '09:00', kind: 'break', break_label: '' },
  { position: 3, label: '2', start_time: '09:00', end_time: '09:45', kind: 'lesson', break_label: '' },
];

function emptyForm(familyId) {
  return {
    family_id: Number(familyId),
    name: '',
    class_label: '',
    include_saturday: false,
    notes: '',
    assigned_member_user_ids: [],
    periods: DEFAULT_PERIODS,
    lessons: [],
  };
}

function normalizeTime(value) {
  if (!value) return '';
  return String(value).slice(0, 5);
}

function lessonKey(weekday, position) {
  return `${weekday}:${position}`;
}

function formatMessage(template, values = {}) {
  return String(template).replace(/\{(\w+)\}/g, (_, key) => values[key] ?? '');
}

function buildLessonMap(lessons) {
  const map = new Map();
  for (const lesson of lessons || []) {
    map.set(lessonKey(lesson.weekday, lesson.period_position), lesson);
  }
  return map;
}

const SELECTED_KEY = 'tribu_school_timetable';

function storedTimetableId() {
  try { return Number(localStorage.getItem(SELECTED_KEY)) || null; } catch { return null; }
}

function weekdaysFor(includeSaturday, msg) {
  return WEEKDAYS
    .filter((d) => d.value <= 5 || includeSaturday)
    .map((d) => ({ ...d, short: msg(d.shortKey), full: msg(d.fullKey) }));
}

// The timetable as it is: today first, the running period marked
// (Tribu 2.0). Changing it is one tap away behind "Edit".
function TimetableView({ timetable, msg }) {
  const now = useCurrentMinute();
  const weekdays = weekdaysFor(timetable.include_saturday, msg);
  const values = weekdays.map((d) => d.value);
  const today = schoolToday(values, now);
  const current = today ? currentPeriodPosition(timetable.periods, now) : null;
  const [day, setDay] = useState(() => openingWeekday(values, now));
  const activeDay = weekdays.find((d) => d.value === day) || weekdays[0];
  const lessons = buildLessonMap(timetable.lessons);
  const periods = [...(timetable.periods || [])].sort((a, b) => Number(a.position) - Number(b.position));
  const nowLabel = msg('module.school_timetables.now');
  const members = timetable.assigned_members || [];

  const subjectCell = (weekday, period) => {
    const subject = lessons.get(lessonKey(weekday, Number(period.position)))?.subject || '';
    const palette = subjectPalette(subject);
    return { subject, style: palette ? { '--st-bg': palette.bg, '--st-fg': palette.fg } : undefined };
  };

  return (
    <section className="school-view" aria-label={timetable.name}>
      <div className="school-view-meta">
        {members.length > 0 && (
          <span className="school-view-people">
            {members.map((member, index) => <MemberAvatar key={member.user_id ?? index} member={member} index={index} size={24} />)}
          </span>
        )}
        <span className="school-view-name">{timetable.name}</span>
        {timetable.class_label && <span className="school-view-class">{timetable.class_label}</span>}
      </div>

      <div
        className="school-grid school-grid--view"
        role="grid"
        aria-label={msg('module.school_timetables.grid_label')}
        style={{ '--school-columns': weekdays.length }}
      >
        <div className="school-grid-corner" role="presentation" />
        {weekdays.map((entry) => (
          <div key={entry.value} role="columnheader" className={`school-grid-day-head${entry.value === today ? ' today' : ''}`}>
            <span className="school-grid-day-short" aria-hidden="true">{entry.short}</span>
            <span className="school-grid-day-full">{entry.value === today ? msg('module.school_timetables.today') : entry.full}</span>
          </div>
        ))}
        {periods.map((period) => {
          const time = `${normalizeTime(period.start_time)}–${normalizeTime(period.end_time)}`;
          const running = Number(period.position) === current;
          if (period.kind === 'break') {
            return (
              <div key={`brk-${period.position}`} className={`school-grid-row school-grid-row--break${running ? ' now' : ''}`} role="row">
                <div className="school-grid-time school-grid-time--break" role="rowheader">
                  <span className="school-grid-time-range">{time}</span>
                </div>
                <div className="school-grid-break-bar">
                  <Coffee size={14} aria-hidden="true" />
                  <span>{period.break_label || msg('module.school_timetables.period_kind_break')}</span>
                  {running && <span className="school-now-pill">{nowLabel}</span>}
                </div>
              </div>
            );
          }
          return (
            <div key={`row-${period.position}`} className={`school-grid-row${running ? ' now' : ''}`} role="row">
              <div className="school-grid-time" role="rowheader">
                <span className="school-grid-time-num">{period.label}</span>
                <span className="school-grid-time-range">{time}</span>
              </div>
              {weekdays.map((entry) => {
                const { subject, style } = subjectCell(entry.value, period);
                const isNow = running && entry.value === today;
                return (
                  <div
                    key={`${entry.value}-${period.position}`}
                    role="gridcell"
                    className={`school-cell${subject ? ' school-cell--filled' : ''}${entry.value === today ? ' today' : ''}${isNow ? ' now' : ''}`}
                    style={style}
                    aria-label={formatMessage(msg('module.school_timetables.cell_aria'), { day: entry.full, period: period.label, subject: subject || msg('module.school_timetables.empty_cell') })}
                  >
                    <span className="school-cell-text">{subject || '—'}</span>
                    {isNow && <span className="school-now-pill">{nowLabel}</span>}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="school-day-pager" role="tablist" aria-label={msg('module.school_timetables.choose_weekday')}>
        {weekdays.map((entry) => (
          <button
            key={entry.value}
            type="button"
            role="tab"
            aria-selected={activeDay?.value === entry.value}
            className={`school-day-tab${activeDay?.value === entry.value ? ' active' : ''}${entry.value === today ? ' today' : ''}`}
            onClick={() => setDay(entry.value)}
          >
            {entry.short}
          </button>
        ))}
      </div>
      <ol className="school-day-list school-day-list--view" aria-label={formatMessage(msg('module.school_timetables.day_plan_aria'), { day: activeDay?.full || '' })}>
        {periods.map((period) => {
          const time = `${normalizeTime(period.start_time)}–${normalizeTime(period.end_time)}`;
          const running = activeDay?.value === today && Number(period.position) === current;
          if (period.kind === 'break') {
            return (
              <li key={`mbrk-${period.position}`} className={`school-day-list-item school-day-list-item--break${running ? ' now' : ''}`}>
                <div className="school-day-list-time">{time}</div>
                <div className="school-grid-break-bar">
                  <Coffee size={14} aria-hidden="true" />
                  <span>{period.break_label || msg('module.school_timetables.period_kind_break')}</span>
                  {running && <span className="school-now-pill">{nowLabel}</span>}
                </div>
              </li>
            );
          }
          const { subject, style } = subjectCell(activeDay?.value, period);
          return (
            <li key={`mlsn-${period.position}`} className={`school-day-list-item${subject ? ' school-day-list-item--filled' : ''}${running ? ' now' : ''}`} style={style}>
              <div className="school-day-list-time">
                <span className="school-day-list-num">{period.label}</span>
                <span className="school-day-list-range">{time}</span>
              </div>
              <span className="school-day-list-subject">{subject || '—'}</span>
              {running && <span className="school-now-pill">{nowLabel}</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function payloadFromForm(form, familyId) {
  return {
    family_id: Number(familyId),
    name: form.name.trim(),
    class_label: form.class_label.trim() || null,
    include_saturday: Boolean(form.include_saturday),
    notes: form.notes.trim() || null,
    assigned_member_user_ids: (form.assigned_member_user_ids || []).map(Number),
    periods: (form.periods || []).map((p, idx) => ({
      position: Number(p.position || idx + 1),
      label: String(p.label || idx + 1),
      start_time: normalizeTime(p.start_time),
      end_time: normalizeTime(p.end_time),
      kind: p.kind === 'break' ? 'break' : 'lesson',
      break_label: p.kind === 'break' ? (p.break_label?.trim() || null) : null,
    })),
    lessons: (form.lessons || [])
      .filter((l) => l.subject && l.subject.trim())
      .map((l) => ({
        weekday: Number(l.weekday),
        period_position: Number(l.period_position),
        subject: l.subject.trim(),
        room: l.room?.trim() || null,
        teacher: l.teacher?.trim() || null,
        color: l.color?.trim() || null,
      })),
  };
}

export default function SchoolTimetablesView() {
  const { familyId, members = [], messages, demoMode, isChild } = useApp();
  const [timetables, setTimetables] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [form, setForm] = useState(() => emptyForm(familyId));
  const [status, setStatus] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [mobileDay, setMobileDay] = useState(1);
  const loadStatus = useLoadStatus(!demoMode && familyId ? String(familyId) : null);
  const { success: toastSuccess } = useToast();

  const childCandidates = useMemo(
    () => (members || []).filter((m) => !m.is_adult),
    [members]
  );
  const msg = (key, fallback) => t(messages, key, fallback);
  const visibleWeekdays = weekdaysFor(form.include_saturday, msg);
  const lessonMap = buildLessonMap(form.lessons);
  const activeMobileDay = visibleWeekdays.find((d) => d.value === mobileDay) || visibleWeekdays[0];

  async function load() {
    if (!familyId || demoMode) return;
    const finish = loadStatus.begin();
    const { ok, data } = await apiListSchoolTimetables(familyId).catch(() => ({ ok: false }));
    if (finish(Boolean(ok && Array.isArray(data)))) {
      setTimetables(data);
      if (!selectedId && !creating && data.length > 0) {
        const stored = storedTimetableId();
        selectTimetable(data.find((item) => item.id === stored) || data[0]);
      }
    }
  }

  useEffect(() => {
    setForm(emptyForm(familyId));
    setSelectedId(null);
    setTimetables([]);
    setCreating(false);
    setEditing(false);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [familyId, demoMode]);

  useEffect(() => {
    if (!visibleWeekdays.some((d) => d.value === mobileDay)) {
      setMobileDay(visibleWeekdays[0]?.value ?? 1);
    }
  }, [form.include_saturday]); // eslint-disable-line react-hooks/exhaustive-deps

  function selectTimetable(item) {
    setCreating(false);
    setSelectedId(item.id);
    try { localStorage.setItem(SELECTED_KEY, String(item.id)); } catch { /* private mode */ }
    setForm({
      family_id: item.family_id,
      name: item.name || '',
      class_label: item.class_label || '',
      include_saturday: Boolean(item.include_saturday),
      notes: item.notes || '',
      assigned_member_user_ids: item.assigned_member_user_ids || [],
      periods: (item.periods || []).map((p) => ({ ...p, start_time: normalizeTime(p.start_time), end_time: normalizeTime(p.end_time) })),
      lessons: item.lessons || [],
    });
    setStatus('');
  }

  function startNew() {
    setSelectedId(null);
    setForm(emptyForm(familyId));
    setStatus('');
    setCreating(true);
    setEditing(true);
  }

  function startEdit() {
    const item = timetables.find((entry) => entry.id === selectedId);
    if (item) selectTimetable(item);
    setMobileDay(openingWeekday(weekdaysFor(item?.include_saturday, msg).map((d) => d.value), new Date()));
    setEditing(true);
  }

  // Leaving the editor drops unsaved changes and shows the plan again.
  function cancelEdit() {
    const item = timetables.find((entry) => entry.id === selectedId) || timetables[0];
    setEditing(false);
    setCreating(false);
    setStatus('');
    if (item) selectTimetable(item);
    else {
      setSelectedId(null);
      setForm(emptyForm(familyId));
    }
  }

  function updatePeriod(index, key, value) {
    setForm((current) => {
      const nextPeriods = current.periods.map((p, idx) => idx === index ? { ...p, [key]: value } : p);
      const changed = nextPeriods[index];
      const nextLessons = key === 'kind' && value === 'break'
        ? (current.lessons || []).filter((lesson) => Number(lesson.period_position) !== Number(changed.position))
        : current.lessons;
      return { ...current, periods: nextPeriods, lessons: nextLessons };
    });
  }

  function removePeriod(index) {
    setForm((current) => {
      const removed = current.periods[index];
      if (!removed) return current;

      const positionMap = new Map();
      const nextPeriods = current.periods
        .filter((_, idx) => idx !== index)
        .map((period, idx) => {
          const nextPosition = idx + 1;
          positionMap.set(Number(period.position), nextPosition);
          return { ...period, position: nextPosition };
        });
      const nextLessons = (current.lessons || [])
        .filter((lesson) => Number(lesson.period_position) !== Number(removed.position))
        .map((lesson) => ({
          ...lesson,
          period_position: positionMap.get(Number(lesson.period_position)) ?? lesson.period_position,
        }));

      return { ...current, periods: nextPeriods, lessons: nextLessons };
    });
  }

  function addPeriod(kind = 'lesson') {
    setForm((current) => {
      const position = current.periods.length + 1;
      return {
        ...current,
        periods: [
          ...current.periods,
          { position, label: kind === 'break' ? '' : String(position), start_time: '12:00', end_time: '12:45', kind, break_label: '' },
        ],
      };
    });
  }

  function updateLesson(weekday, periodPosition, value) {
    setForm((current) => {
      const lessons = [...(current.lessons || [])];
      const idx = lessons.findIndex((l) => l.weekday === weekday && l.period_position === periodPosition);
      if (!value.trim()) {
        if (idx >= 0) lessons.splice(idx, 1);
      } else if (idx >= 0) {
        lessons[idx] = { ...lessons[idx], subject: value };
      } else {
        lessons.push({ weekday, period_position: periodPosition, subject: value, room: null, teacher: null, color: null });
      }
      return { ...current, lessons };
    });
  }

  function toggleMember(userId) {
    setForm((current) => {
      const id = Number(userId);
      const set = new Set(current.assigned_member_user_ids || []);
      if (set.has(id)) set.delete(id); else set.add(id);
      return { ...current, assigned_member_user_ids: Array.from(set) };
    });
  }

  async function save() {
    if (!form.name.trim()) {
      setStatus(msg('module.school_timetables.name_required'));
      return;
    }
    setSaving(true);
    setStatus('');
    const payload = payloadFromForm(form, familyId);
    const result = selectedId
      ? await apiUpdateSchoolTimetable(selectedId, payload)
      : await apiCreateSchoolTimetable(payload);
    setSaving(false);
    if (!result.ok) {
      setStatus(errorText(result.data?.detail, msg('module.school_timetables.save_failed'), messages));
      return;
    }
    setStatus('');
    toastSuccess(msg('module.school_timetables.saved'));
    await load();
    selectTimetable(result.data);
    setEditing(false);
  }

  async function remove() {
    if (!selectedId) return;
    const result = await apiDeleteSchoolTimetable(selectedId).catch(() => ({ ok: false }));
    setDeleting(null);
    if (!result.ok) {
      setStatus(msg('module.school_timetables.delete_failed'));
      return;
    }
    setCreating(false);
    setEditing(false);
    setSelectedId(null);
    setForm(emptyForm(familyId));
    setStatus('');
    await load();
  }

  if (demoMode) {
    return (
      <div className="view school-timetables-view">
        <header className="list-header">
          <h1>{t(messages, 'module.school_timetables.name')}</h1>
        </header>
        <div className="school-empty-rich">
          <div className="school-empty-icon-wrap"><GraduationCap size={32} aria-hidden="true" /></div>
          <p>{msg('module.school_timetables.demo_blocked')}</p>
        </div>
      </div>
    );
  }

  const showEmptyState = timetables.length === 0 && !creating && !selectedId;
  const current = timetables.find((item) => item.id === selectedId) || null;

  return (
    <div className="view school-timetables-view">
      <header className="list-header">
        <h1>{t(messages, 'module.school_timetables.name')}</h1>
        {!isChild && !showEmptyState && !loadStatus.missing && !editing && (
          <div className="school-header-actions">
            {current && (
              <button type="button" className="school-edit-button" onClick={startEdit}>
                <Pencil size={16} aria-hidden="true" /> {msg('module.school_timetables.edit')}
              </button>
            )}
            <button type="button" className="list-header-action school-add-button" onClick={startNew} aria-label={t(messages, 'module.school_timetables.add')}>
              <Plus size={16} aria-hidden="true" /> <span className="school-add-label">{t(messages, 'module.school_timetables.add')}</span>
            </button>
          </div>
        )}
      </header>

      {loadStatus.missing ? (
        <ListPlaceholder failed={loadStatus.failed} onRetry={load} messages={messages} />
      ) : showEmptyState ? (
        <div className="school-empty-rich">
          <div className="school-empty-icon-wrap" aria-hidden="true"><GraduationCap size={36} /></div>
          <h2 className="school-empty-title">{t(messages, 'module.school_timetables.empty')}</h2>
          {!isChild && (
            <>
              <p className="school-empty-body">
                {msg('module.school_timetables.empty_body')}
              </p>
              <button type="button" className="btn-primary school-empty-cta" onClick={startNew}>
                <Sparkles size={16} aria-hidden="true" /> {msg('module.school_timetables.empty_cta')}
              </button>
            </>
          )}
        </div>
      ) : isChild || !editing ? (
        <>
          {timetables.length > 1 && (
            <div className="person-filter school-plan-picker" role="group" aria-label={msg('module.school_timetables.list_label')}>
              {timetables.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`person-filter-chip${item.id === selectedId ? ' active' : ''}`}
                  aria-pressed={item.id === selectedId}
                  onClick={() => selectTimetable(item)}
                >
                  {(item.assigned_members || [])[0] && <MemberAvatar member={item.assigned_members[0]} index={0} size={24} />}
                  {item.name}
                </button>
              ))}
            </div>
          )}
          {current && <TimetableView key={current.id} timetable={current} msg={msg} />}
        </>
      ) : (
          <div className="school-editor-card">
            <div className="school-editor-head">
              <h2>{msg(creating ? 'module.school_timetables.new_title' : 'module.school_timetables.edit_title')}</h2>
              <button type="button" className="btn-ghost" onClick={cancelEdit}>{t(messages, 'cancel')}</button>
            </div>
            <section className="school-editor-section school-meta-section">
              <div className="school-meta-grid">
                <label className="school-field">
                  <span>{t(messages, 'name')}</span>
                  <input
                    className="form-input"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={msg('module.school_timetables.name_placeholder')}
                  />
                </label>
                <label className="school-field">
                  <span>{t(messages, 'module.school_timetables.class_label')}</span>
                  <input
                    className="form-input"
                    value={form.class_label}
                    onChange={(e) => setForm({ ...form, class_label: e.target.value })}
                    placeholder="4b"
                  />
                </label>
              </div>
              <label className="school-toggle">
                <input
                  type="checkbox"
                  checked={form.include_saturday}
                  onChange={(e) => setForm({ ...form, include_saturday: e.target.checked })}
                />
                <span className="school-toggle-track" aria-hidden="true">
                  <span className="school-toggle-thumb" />
                </span>
                <span className="school-toggle-label">{t(messages, 'module.school_timetables.include_saturday')}</span>
              </label>
            </section>

            <section className="school-editor-section">
              <h2 className="school-section-title">{msg('module.school_timetables.assigned_children_heading')}</h2>
              <div
                className="school-children-row"
                role="group"
                aria-label={t(messages, 'module.school_timetables.assigned_children')}
              >
                {childCandidates.length === 0 ? (
                  <p className="muted">{msg('module.school_timetables.no_children')}</p>
                ) : childCandidates.map((member, i) => {
                  const active = (form.assigned_member_user_ids || []).includes(member.user_id);
                  return (
                    <button
                      key={member.user_id}
                      type="button"
                      role="checkbox"
                      aria-checked={active}
                      aria-label={active ? formatMessage(msg('module.school_timetables.child_assigned_aria'), { name: member.display_name }) : member.display_name}
                      className={`school-child-chip${active ? ' active' : ''}`}
                      onClick={() => toggleMember(member.user_id)}
                    >
                      <MemberAvatar member={member} index={i} size={28} />
                      <span className="school-child-chip-name">{member.display_name}</span>
                      {active && (
                        <span className="school-child-chip-check" aria-hidden="true">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="school-editor-section school-grid-section">
              <div className="school-section-head">
                <h2 className="school-section-title">{t(messages, 'module.school_timetables.lessons')}</h2>
                <p className="school-section-hint">{msg('module.school_timetables.lesson_hint')}</p>
              </div>

              <div className="school-day-pager" role="tablist" aria-label={msg('module.school_timetables.choose_weekday')}>
                {visibleWeekdays.map((day) => (
                  <button
                    key={day.value}
                    type="button"
                    role="tab"
                    aria-selected={mobileDay === day.value}
                    className={`school-day-tab${mobileDay === day.value ? ' active' : ''}`}
                    onClick={() => setMobileDay(day.value)}
                  >
                    {day.short}
                  </button>
                ))}
              </div>

              <div
                className="school-grid"
                role="grid"
                aria-label={msg('module.school_timetables.grid_label')}
                style={{ '--school-columns': visibleWeekdays.length }}
              >
                <div className="school-grid-corner" role="presentation" />
                {visibleWeekdays.map((day) => (
                  <div key={day.value} role="columnheader" className="school-grid-day-head">
                    <span className="school-grid-day-short" aria-hidden="true">{day.short}</span>
                    <span className="school-grid-day-full">{day.full}</span>
                  </div>
                ))}

                {form.periods.map((period) => {
                  const time = `${normalizeTime(period.start_time)}–${normalizeTime(period.end_time)}`;
                  if (period.kind === 'break') {
                    return (
                      <div
                        key={`brk-${period.position}`}
                        className="school-grid-row school-grid-row--break"
                        role="row"
                      >
                        <div className="school-grid-time school-grid-time--break" role="rowheader">
                          <span className="school-grid-time-range">{time}</span>
                        </div>
                        <div
                          className="school-grid-break-bar"
                          aria-label={formatMessage(msg('module.school_timetables.break_aria'), { time })}
                        >
                          <Coffee size={14} aria-hidden="true" />
                          <span>{period.break_label || msg('module.school_timetables.period_kind_break')}</span>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div key={`row-${period.position}`} className="school-grid-row" role="row">
                      <div className="school-grid-time" role="rowheader">
                        <span className="school-grid-time-num">{period.label}</span>
                        <span className="school-grid-time-range">{time}</span>
                      </div>
                      {visibleWeekdays.map((day) => {
                        const lesson = lessonMap.get(lessonKey(day.value, Number(period.position)));
                        const subject = lesson?.subject || '';
                        const palette = subjectPalette(subject);
                        const cellStyle = palette ? { '--st-bg': palette.bg, '--st-fg': palette.fg } : undefined;
                        const cellLabel = formatMessage(msg('module.school_timetables.cell_aria'), { day: day.full, period: period.label, subject: subject || msg('module.school_timetables.empty_cell') });
                        return (
                          <div
                            key={`${day.value}-${period.position}`}
                            role="gridcell"
                            className={`school-cell${subject ? ' school-cell--filled' : ''}`}
                            style={cellStyle}
                          >
                            <input
                              className="school-cell-input"
                              value={subject}
                              onChange={(e) => updateLesson(day.value, Number(period.position), e.target.value)}
                              placeholder="—"
                              aria-label={cellLabel}
                            />
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>

              <div className="school-day-list" aria-label={formatMessage(msg('module.school_timetables.day_plan_aria'), { day: activeMobileDay?.full || '' })}>
                {form.periods.map((period) => {
                  const time = `${normalizeTime(period.start_time)}–${normalizeTime(period.end_time)}`;
                  if (period.kind === 'break') {
                    return (
                      <div key={`mbrk-${period.position}`} className="school-day-list-item school-day-list-item--break">
                        <div className="school-day-list-time">{time}</div>
                        <div className="school-grid-break-bar">
                          <Coffee size={14} aria-hidden="true" />
                          <span>{period.break_label || msg('module.school_timetables.period_kind_break')}</span>
                        </div>
                      </div>
                    );
                  }
                  if (!activeMobileDay) return null;
                  const lesson = lessonMap.get(lessonKey(activeMobileDay.value, Number(period.position)));
                  const subject = lesson?.subject || '';
                  const palette = subjectPalette(subject);
                  const cellStyle = palette ? { '--st-bg': palette.bg, '--st-fg': palette.fg } : undefined;
                  return (
                    <div
                      key={`mlsn-${period.position}`}
                      className={`school-day-list-item${subject ? ' school-day-list-item--filled' : ''}`}
                      style={cellStyle}
                    >
                      <div className="school-day-list-time">
                        <span className="school-day-list-num">{period.label}</span>
                        <span className="school-day-list-range">{time}</span>
                      </div>
                      <input
                        className="school-cell-input school-day-list-input"
                        value={subject}
                        onChange={(e) => updateLesson(activeMobileDay.value, Number(period.position), e.target.value)}
                        placeholder={msg('module.school_timetables.mobile_subject_placeholder')}
                        aria-label={formatMessage(msg('module.school_timetables.mobile_subject_aria'), { day: activeMobileDay.full, period: period.label })}
                      />
                    </div>
                  );
                })}
              </div>
            </section>

            <details className="school-editor-section school-periods-config">
              <summary>
                <span className="school-section-title">{t(messages, 'module.school_timetables.periods')}</span>
                <ChevronDown size={16} aria-hidden="true" className="school-periods-chevron" />
              </summary>
              <div className="school-periods">
                {form.periods.map((period, index) => (
                  <div key={index} className={`school-period-row school-period-row--${period.kind}`}>
                    <input
                      className="form-input school-period-label"
                      aria-label={msg('module.school_timetables.period_label_aria')}
                      value={period.label}
                      onChange={(e) => updatePeriod(index, 'label', e.target.value)}
                    />
                    <select
                      className="form-input school-period-kind"
                      aria-label={msg('module.school_timetables.period_kind_aria')}
                      value={period.kind}
                      onChange={(e) => updatePeriod(index, 'kind', e.target.value)}
                    >
                      <option value="lesson">{msg('module.school_timetables.period_kind_lesson')}</option>
                      <option value="break">{msg('module.school_timetables.period_kind_break')}</option>
                    </select>
                    <input
                      className="form-input school-period-time"
                      type="time"
                      aria-label={msg('module.school_timetables.period_start_aria')}
                      value={normalizeTime(period.start_time)}
                      onChange={(e) => updatePeriod(index, 'start_time', e.target.value)}
                    />
                    <input
                      className="form-input school-period-time"
                      type="time"
                      aria-label={msg('module.school_timetables.period_end_aria')}
                      value={normalizeTime(period.end_time)}
                      onChange={(e) => updatePeriod(index, 'end_time', e.target.value)}
                    />
                    <button
                      type="button"
                      className="school-period-remove"
                      aria-label={msg('module.school_timetables.period_remove_aria')}
                      onClick={() => removePeriod(index)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <div className="school-periods-actions">
                  <button type="button" className="btn-ghost" onClick={() => addPeriod('lesson')}>
                    <Plus size={14} aria-hidden="true" /> {msg('module.school_timetables.add_lesson')}
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => addPeriod('break')}>
                    <Coffee size={14} aria-hidden="true" /> {msg('module.school_timetables.add_break')}
                  </button>
                </div>
              </div>
            </details>

            {status && <p ref={showFormError} className="form-status school-form-status" role="alert">{status}</p>}

            <div className="school-action-bar">
              <button
                type="button"
                className="btn-primary"
                onClick={save}
                disabled={saving}
              >
                <Save size={16} aria-hidden="true" /> {t(messages, 'module.school_timetables.save')}
              </button>
              {selectedId && (
                <button type="button" className="btn-danger" onClick={() => setDeleting(form)}>
                  <Trash2 size={16} aria-hidden="true" /> {t(messages, 'module.school_timetables.delete')}
                </button>
              )}
            </div>
          </div>
      )}
      {deleting && <ConfirmDelete name={deleting.name} onConfirm={remove} onCancel={() => setDeleting(null)} messages={messages} />}
    </div>
  );
}
