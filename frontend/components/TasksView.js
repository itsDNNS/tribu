import { useEffect, useState } from 'react';
import { Plus, ChevronDown, Flag, Moon, Sun, CalendarArrowUp, CalendarClock, Pencil, Trash2 } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { useTasks } from '../hooks/useTasks';
import { t, tc } from '../lib/i18n';
import { groupTasks, postponeOptions, OVERDUE_FOLD_LIMIT } from '../lib/taskGroups';
import ListPlaceholder from './ListPlaceholder';
import PersonFilter from './PersonFilter';
import TaskEditDialog from './TaskEditDialog';
import TaskGroup from './TaskGroup';
import TaskRow from './TaskRow';
import OnceHint from './OnceHint';
import ConfirmDialog from './ConfirmDialog';
import BottomSheet from './responsive/BottomSheet';

const GROUP_LABELS = {
  overdue: 'module.tasks.overdue',
  today: 'module.tasks.group_today',
  upcoming: 'module.tasks.group_upcoming',
  no_date: 'module.tasks.group_no_date',
  done: 'module.tasks.done',
};

// Phones show this many upcoming tasks before "more".
const UPCOMING_PREVIEW = 4;

const POSTPONE_ICONS = { tonight: Moon, tomorrow: Sun, next_week: CalendarArrowUp };

export default function TasksView({ createRequest, onCreateHandled }) {
  const { members, messages, isChild, isMobile, demoMode, setActiveView, loadTasks, loadState = {} } = useApp();
  const tk = useTasks();
  const [allUpcoming, setAllUpcoming] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [actionTask, setActionTask] = useState(null);
  const canEdit = !isChild;

  // "New task" from the + sheet opens the task dialog.
  useEffect(() => {
    if (createRequest?.kind !== 'task' || !canEdit) return;
    tk.openCreate();
    onCreateHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequest?.id]);

  const groups = groupTasks(tk.visibleTasks);
  const openCount = tk.visibleTasks.filter((task) => task.status !== 'done').length;
  const emptyKey = tk.highPriorityOnly
    ? 'module.tasks.no_high_priority'
    : (tk.visibleTasks.length ? 'module.tasks.all_done' : 'module.tasks.no_tasks');
  const missing = ['loading', 'failed'].includes(loadState.tasks);
  const title = t(messages, 'module.tasks.name');
  const dutiesButton = !demoMode && (
    <button className="tasks-duties-btn" type="button" onClick={() => setActiveView('duties')}>
      <CalendarClock size={16} aria-hidden="true" />
      {t(messages, 'module.duties.name')}
    </button>
  );
  const newButton = canEdit && (
    <button className="tasks-new-btn" type="button" aria-label={t(messages, 'module.tasks.new_task')} onClick={tk.openCreate}>
      <Plus size={16} aria-hidden="true" />
      {t(messages, isMobile ? 'module.dashboard.quick_capture_to_task' : 'module.tasks.new_task')}
    </button>
  );
  const row = (group) => (task) => (
    <TaskRow
      key={task.id}
      task={task}
      group={group}
      onToggle={tk.toggleTask}
      onOpen={canEdit ? tk.openEdit : undefined}
      onActions={canEdit ? setActionTask : undefined}
    />
  );

  return (
    <div className="tasks-page tasks-v2">
      <TaskEditDialog
        open={Boolean(tk.editingTask) || tk.creating}
        onClose={tk.closeEdit}
        messages={messages}
        members={members}
        form={tk.editForm}
        setForm={tk.setEditForm}
        onSubmit={tk.creating ? tk.createTask : tk.updateTask}
        title={tk.creating ? t(messages, 'module.tasks.new_task') : undefined}
        submitLabel={tk.creating ? t(messages, 'module.tasks.add') : undefined}
        showRecurrenceScope={Boolean(tk.editingTask && tk.editingTask.status !== 'done' && (tk.editForm.recurrence || tk.editingTask.recurrence))}
      />

      {deleting && (
        <ConfirmDialog
          title={t(messages, 'module.tasks.delete_confirm').replace('{title}', () => deleting.title)}
          confirmLabel={t(messages, deleting.recurrence && deleting.status !== 'done' ? 'module.tasks.delete_recurring_task' : 'module.tasks.delete_task')}
          confirmDanger
          messages={messages}
          onCancel={() => setDeleting(null)}
          onConfirm={() => { setDeleting(null); tk.deleteTask(deleting); }}
        />
      )}
      {actionTask && (
        <BottomSheet title={actionTask.title} messages={messages} onClose={() => setActionTask(null)} className="task-actions-sheet" anchored>
          <p className="task-actions-label">{t(messages, 'module.tasks.postpone')}</p>
          <div className="task-actions-list">
            {postponeOptions().map((option) => {
              const Icon = POSTPONE_ICONS[option];
              return (
                <button
                  key={option}
                  type="button"
                  className="task-action"
                  onClick={() => { const task = actionTask; setActionTask(null); tk.postponeTask(task, option); }}
                >
                  <Icon size={18} aria-hidden="true" />
                  {t(messages, `module.tasks.postpone_${option}`)}
                </button>
              );
            })}
          </div>
          <div className="task-actions-list">
            <button type="button" className="task-action" onClick={() => { const task = actionTask; setActionTask(null); tk.openEdit(task); }}>
              <Pencil size={18} aria-hidden="true" />
              {t(messages, 'module.tasks.edit')}
            </button>
            <button type="button" className="task-action danger" onClick={() => { setDeleting(actionTask); setActionTask(null); }}>
              <Trash2 size={18} aria-hidden="true" />
              {t(messages, actionTask.recurrence && actionTask.status !== 'done' ? 'module.tasks.delete_recurring_task' : 'module.tasks.delete_task')}
            </button>
          </div>
        </BottomSheet>
      )}

      {isMobile ? <h1 className="sr-only">{title}</h1> : (
        <header className="list-header">
          <h1>{title}</h1>
          {dutiesButton}
          {newButton}
        </header>
      )}

      <div className="tasks-filters">
        {!isChild && (
          <PersonFilter
            members={members}
            value={tk.assigneeFilter}
            onChange={tk.setAssigneeFilter}
            label={t(messages, 'module.tasks.filter_assignee')}
            messages={messages}
            compact={isMobile}
            showInitials={false}
          />
        )}
        <button
          type="button"
          className={`person-filter-chip tasks-priority-chip${tk.highPriorityOnly ? ' active' : ''}`}
          aria-pressed={tk.highPriorityOnly}
          onClick={() => tk.setHighPriorityOnly(!tk.highPriorityOnly)}
        >
          <Flag size={18} aria-hidden="true" />
          {t(messages, 'module.tasks.filter_high_priority')}
        </button>
        {isMobile && newButton}
      </div>

      {missing && <ListPlaceholder failed={loadState.tasks === 'failed'} onRetry={() => loadTasks()} messages={messages} />}

      {!missing && openCount === 0 && (
        <div className="tasks-empty">
          <span>{t(messages, emptyKey)}</span>
          {canEdit && !tk.highPriorityOnly && tk.visibleTasks.length === 0 && (
            <button className="bento-empty-action" type="button" onClick={tk.openCreate}>
              {t(messages, 'module.tasks.add_first')}
            </button>
          )}
        </div>
      )}

      {!missing && Object.entries(groups).map(([key, items]) => {
        if (!items.length) return null;
        const hidden = isMobile && key === 'upcoming' ? Math.max(0, items.length - UPCOMING_PREVIEW) : 0;
        return (
          <TaskGroup
            key={key}
            name={key}
            label={t(messages, GROUP_LABELS[key])}
            count={key === 'done' || key === 'overdue' || hidden > 0 ? items.length : null}
            foldable={key === 'done' || (key === 'overdue' && items.length > OVERDUE_FOLD_LIMIT)}
          >
            {(hidden && !allUpcoming ? items.slice(0, UPCOMING_PREVIEW) : items).map(row(key))}
            {hidden > 0 && (
              <li>
                <button type="button" className="task-group-more" aria-expanded={allUpcoming} onClick={() => setAllUpcoming(!allUpcoming)}>
                  {allUpcoming ? t(messages, 'module.rewards.less') : tc(messages, 'module.tasks.more', hidden)}
                  <ChevronDown size={18} aria-hidden="true" className={allUpcoming ? 'open' : ''} />
                </button>
              </li>
            )}
          </TaskGroup>
        );
      })}

      {openCount > 0 && canEdit && (
        <OnceHint id="tasks_swipe" text={t(messages, 'module.hints.tasks_swipe')} touchOnly />
      )}
      {isMobile && dutiesButton}
    </div>
  );
}
