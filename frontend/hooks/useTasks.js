import { useMemo, useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { useToast } from '../contexts/ToastContext';
import { useUndo } from '../contexts/UndoContext';
import { errorText, toIsoOrNull } from '../lib/helpers';
import { t } from '../lib/i18n';
import { localeForLang, weekStartIndex } from '../lib/dates';
import { postponeTarget } from '../lib/taskGroups';
import { nextDueDate } from '../lib/tasks/nextDue';
import * as api from '../lib/api';

const EMPTY_EDIT_FORM = {
  title: '',
  description: '',
  due_date: '',
  due_is_date: false,
  priority: 'normal',
  recurrence: '',
  assigned_to_user_id: '',
};

function toDateTimeLocal(iso) {
  if (!iso) return '';
  // Slice to "YYYY-MM-DDTHH:mm" for <input type="datetime-local">. The API
  // returns naive local wall-clock (no trailing Z), which Date parses as
  // local, so getFullYear/getMonth/etc. reproduce the stored values.
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

function payloadFromForm(form) {
  return {
    title: form.title,
    description: form.description || null,
    due_date: toIsoOrNull(form.due_date),
    due_is_date: Boolean(form.due_is_date),
    priority: form.priority,
    recurrence: form.recurrence || null,
    assigned_to_user_id: form.assigned_to_user_id ? Number(form.assigned_to_user_id) : null,
  };
}

// The tasks as the person left them: what waits for its undo window shows already.
export function useCurrentTasks() {
  const { tasks = [] } = useApp();
  const { pendingFor } = useUndo();
  return useMemo(() => tasks.map((task) => {
    const pending = pendingFor('task', task);
    if (pending?.value === 'deleted') return null;
    if (pending) return { ...task, status: 'done', ...(pending.status === 'waiting' ? { waiting: true } : {}) };
    return task;
  }).filter(Boolean), [tasks, pendingFor]);
}

export function useTasks() {
  const { setTasks, familyId, messages, loadTasks, demoMode, weekStart, lang } = useApp();
  const { success: toastSuccess, error: toastError } = useToast();
  const { defer, cancel, forget, settled, scopeGuard, reportFailure } = useUndo();

  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [highPriorityOnly, setHighPriorityOnly] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [creating, setCreating] = useState(false);
  const [editForm, setEditForm] = useState(EMPTY_EDIT_FORM);

  const tasks = useCurrentTasks();
  const visibleTasks = useMemo(() => tasks
    .filter((task) => (!assigneeFilter || String(task.assigned_to_user_id || '') === String(assigneeFilter))
      && (!highPriorityOnly || task.priority === 'high')),
  [tasks, assigneeFilter, highPriorityOnly]);

  // Completing and deleting wait for the undo window (contexts/UndoContext.js),
  // so an undone action never awards points, creates the next occurrence of
  // a recurring task or fires a webhook. Until then the list shows them as
  // done or gone.
  function schedule(task, value, message) {
    const deleted = value === 'deleted';
    defer({
      type: 'task',
      id: task.id,
      group: `task.${value}`,
      value,
      name: task.title,
      message,
      countKey: deleted ? 'module.tasks.deleted_count' : 'module.tasks.completed_count',
      send: async (...options) => {
        if (demoMode) return { ok: true };
        return deleted ? api.apiDeleteTask(task.id, ...options) : api.apiUpdateTask(task.id, { status: 'done' }, ...options);
      },
      apply: () => setTasks((prev) => (deleted
        ? prev.filter((item) => item.id !== task.id)
        : prev.map((item) => (item.id === task.id ? { ...item, status: 'done' } : item)))),
      reload: () => loadTasks(),
    });
  }

  async function toggleTask(task) {
    if (task.waiting) return;
    if (task.status !== 'done') {
      // A recurring task says when it comes back (Tribu 2.0, T7).
      const next = task.recurrence ? nextDueDate(task.due_date, task.recurrence) : null;
      const text = next
        ? t(messages, 'module.tasks.completed_next').replace(
          '{date}',
          next.toLocaleDateString(localeForLang(lang), { weekday: 'short', day: 'numeric', month: 'numeric' }),
        )
        : t(messages, 'module.tasks.completed');
      schedule(task, 'done', `${task.title}: ${text}`);
      return;
    }
    // Still inside the undo window: reopening is the same as Undo.
    if (cancel({ type: 'task', id: task.id })) return;
    // Reopening has no side effects and needs no undo.
    if (demoMode) {
      setTasks((prev) => prev.map((item) => (item.id === task.id ? { ...item, status: 'open' } : item)));
      return;
    }
    const stillHere = scopeGuard();
    // A completion on its way arrives first, so that the reopening counts.
    await settled({ type: 'task', id: task.id });
    if (!stillHere()) return;
    const { ok } = await api.apiUpdateTask(task.id, { status: 'open' }).catch(() => ({ ok: false }));
    if (!ok && stillHere()) reportFailure([task.title]);
    await loadTasks();
  }

  function deleteTask(task) {
    schedule(task, 'deleted', t(messages, 'module.shopping.item_deleted').replace('{name}', () => task.title));
  }

  async function saveDue(task, due) {
    if (demoMode) {
      setTasks((prev) => prev.map((item) => (item.id === task.id ? { ...item, ...due } : item)));
      return true;
    }
    const stillHere = scopeGuard();
    const { ok } = await api.apiUpdateTask(task.id, due).catch(() => ({ ok: false }));
    if (!stillHere()) return false;
    if (!ok) reportFailure([task.title]);
    await loadTasks();
    return ok;
  }

  async function postponeTask(task, option) {
    const before = { due_date: task.due_date || null, due_is_date: Boolean(task.due_is_date) };
    const target = postponeTarget(task, option, new Date(), weekStartIndex(weekStart));
    if (!await saveDue(task, target)) return;
    const message = t(messages, 'module.tasks.postponed')
      .replace('{when}', t(messages, `module.tasks.postpone_${option}`));
    defer({
      type: 'task',
      id: task.id,
      group: `task.postponed.${task.id}`,
      message: `${task.title}: ${message}`,
      undo: () => saveDue(task, before),
    });
  }

  function openCreate() {
    setEditingTask(null);
    setEditForm(EMPTY_EDIT_FORM);
    setCreating(true);
  }

  function openEdit(task) {
    setCreating(false);
    setEditingTask(task);
    setEditForm({
      title: task.title || '',
      description: task.description || '',
      due_date: toDateTimeLocal(task.due_date),
      due_is_date: Boolean(task.due_is_date),
      priority: task.priority || 'normal',
      recurrence: task.recurrence || '',
      assigned_to_user_id: task.assigned_to_user_id ? String(task.assigned_to_user_id) : '',
    });
  }

  function closeEdit() {
    setEditingTask(null);
    setCreating(false);
    setEditForm(EMPTY_EDIT_FORM);
  }

  async function createTask(e) {
    e.preventDefault();
    const payload = { family_id: Number(familyId), ...payloadFromForm(editForm) };
    if (demoMode) {
      const now = new Date().toISOString();
      setTasks((prev) => [{ id: Date.now(), ...payload, status: 'open', created_at: now, updated_at: now }, ...prev]);
    } else {
      const { ok, data } = await api.apiCreateTask(payload);
      if (!ok) return toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
      await loadTasks();
    }
    closeEdit();
    const msg = t(messages, 'module.tasks.created');
    toastSuccess(msg);
  }

  async function updateTask(e) {
    e.preventDefault();
    if (!editingTask) return;
    const taskId = editingTask.id;
    const payload = payloadFromForm(editForm);
    if (demoMode) {
      setTasks((prev) => prev.map((item) => (item.id === taskId
        ? { ...item, ...payload, updated_at: new Date().toISOString() }
        : item)));
    } else {
      const { ok, data } = await api.apiUpdateTask(taskId, payload).catch(api.formFailure);
      if (!ok) return toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
      await loadTasks();
    }
    // Undoing an earlier postponement would now overwrite this edit.
    forget((entry) => entry.type === 'task' && entry.id === taskId);
    // Only close the dialog if the user has not already opened a different
    // task while the save was in flight.
    let stillSameTask = false;
    setEditingTask((current) => {
      if (current && current.id === taskId) {
        stillSameTask = true;
        return null;
      }
      return current;
    });
    if (stillSameTask) setEditForm(EMPTY_EDIT_FORM);
    const msg = t(messages, 'module.tasks.updated');
    toastSuccess(msg);
  }

  return {
    assigneeFilter, setAssigneeFilter,
    highPriorityOnly, setHighPriorityOnly,
    visibleTasks,
    toggleTask, deleteTask, postponeTask,
    editingTask, creating, editForm, setEditForm,
    openCreate, openEdit, closeEdit, createTask, updateTask,
  };
}
