import { useId, useRef } from 'react';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { t } from '../lib/i18n';
import { TASK_RECURRENCE_OPTIONS } from '../lib/taskRecurrenceOptions';
import RewardsDialog from './rewards/RewardsDialog';
import { requestClose } from './ModalDialog';

export default function TaskEditDialog({
  open,
  onClose,
  messages,
  members,
  form,
  setForm,
  onSubmit,
  title,
  submitLabel,
  showRecurrenceScope = false,
}) {
  const firstFieldRef = useRef(null);
  const fieldId = useId();

  const [saving, submit] = useSubmitLock(onSubmit);
  if (!open) return null;

  return (
    <RewardsDialog
      id="task-edit"
      title={title || t(messages, 'module.tasks.edit_title')}
      closeLabel={t(messages, 'close')}
      onClose={onClose}
      onSubmit={submit}
      busy={saving}
      initialFocusRef={firstFieldRef}
      actions={(
        <>
          <button type="button" className="btn btn-secondary" onClick={requestClose} disabled={saving}>
            {t(messages, 'module.tasks.cancel')}
          </button>
          <button type="submit" disabled={saving} className="btn btn-primary">
            {submitLabel || t(messages, 'module.tasks.save')}
          </button>
        </>
      )}
    >
      <div className="rewards-field">
        <label htmlFor={`${fieldId}-title`}>{t(messages, 'module.tasks.title')}</label>
        <input
          ref={firstFieldRef}
          id={`${fieldId}-title`}
          className="form-input"
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          required
          maxLength={240}
        />
      </div>
      <div className="task-edit-fields">
        <div className="rewards-field">
          <label htmlFor={`${fieldId}-due`}>{t(messages, 'module.tasks.due_date')}</label>
          <input
            id={`${fieldId}-due`}
            className="form-input"
            type="datetime-local"
            value={form.due_date}
            onChange={(e) => setForm({ ...form, due_date: e.target.value, due_is_date: false })}
          />
        </div>
        <div className="rewards-field">
          <label htmlFor={`${fieldId}-assignee`}>{t(messages, 'module.tasks.assignee')}</label>
          <select
            id={`${fieldId}-assignee`}
            className="form-input"
            value={form.assigned_to_user_id}
            onChange={(e) => setForm({ ...form, assigned_to_user_id: e.target.value })}
          >
            <option value="">{t(messages, 'module.tasks.unassigned')}</option>
            {members.map((m) => (
              <option key={m.user_id} value={String(m.user_id)}>{m.display_name}</option>
            ))}
          </select>
        </div>
        <div className="rewards-field">
          <label htmlFor={`${fieldId}-priority`}>{t(messages, 'module.tasks.priority')}</label>
          <select
            id={`${fieldId}-priority`}
            className="form-input"
            value={form.priority}
            onChange={(e) => setForm({ ...form, priority: e.target.value })}
          >
            <option value="low">{t(messages, 'module.tasks.priority.low')}</option>
            <option value="normal">{t(messages, 'module.tasks.priority.normal')}</option>
            <option value="high">{t(messages, 'module.tasks.priority.high')}</option>
          </select>
        </div>
        <div className="rewards-field">
          <label htmlFor={`${fieldId}-recurrence`}>{t(messages, 'module.tasks.recurrence')}</label>
          <select
            id={`${fieldId}-recurrence`}
            className="form-input"
            aria-describedby={showRecurrenceScope ? `${fieldId}-scope` : undefined}
            value={form.recurrence}
            onChange={(e) => setForm({ ...form, recurrence: e.target.value })}
          >
            {TASK_RECURRENCE_OPTIONS.map((value) => (
              <option key={value || 'none'} value={value}>
                {t(messages, value ? `module.tasks.recurrence.${value}` : 'module.tasks.recurrence.none')}
              </option>
            ))}
          </select>
        </div>
      </div>
      {showRecurrenceScope && <p id={`${fieldId}-scope`} className="rewards-field-hint">{t(messages, 'module.tasks.edit_recurring_scope')}</p>}
      <div className="rewards-field">
        <label htmlFor={`${fieldId}-description`}>{t(messages, 'module.tasks.description')}</label>
        <textarea
          id={`${fieldId}-description`}
          className="form-input"
          rows={2}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
      </div>
    </RewardsDialog>
  );
}
