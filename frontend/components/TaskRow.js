import { Check, MoreHorizontal, Flag, Repeat, Clock, CalendarClock, CloudOff } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { useSwipeActions } from '../hooks/useSwipeActions';
import { prettyDate, prettyDateOnly } from '../lib/helpers';
import { t } from '../lib/i18n';
import { wallParts } from '../lib/today/buildToday';
import { clock } from '../lib/today/todayFormat';
import MemberAvatar from './MemberAvatar';

// When it is due, as its group needs it: today's tasks only show the time,
// overdue ones since when they wait.
function dueText(task, group, { messages, lang, timeFormat }) {
  if (!task.due_date || !group) return null;
  if (group === 'today') return task.due_is_date ? null : clock(wallParts(task.due_date)[1], lang, timeFormat);
  const date = task.due_is_date ? prettyDateOnly(task.due_date, lang) : prettyDate(task.due_date, lang, timeFormat);
  return group === 'overdue' ? t(messages, 'module.tasks.since').replace('{date}', date) : date;
}

// What to know about a task below its title. Without a group the due date
// is left out, for places that already show it.
export function TaskMeta({ task, group = null }) {
  const app = useApp();
  const { messages } = app;
  const due = dueText(task, group, app);
  const high = task.priority === 'high' && task.status !== 'done';
  const overdue = group === 'overdue';
  const dueNode = due && <span className={`task-row-due${overdue ? ' overdue' : ''}`}>{due}</span>;
  if (!due && !high && !task.recurrence && !task.duty_id && !task.waiting) return null;
  return (
    <span className="task-row-meta">
      {overdue && dueNode}
      {high && (
        <span className="task-row-flag">
          <Flag size={14} aria-hidden="true" />
          {t(messages, 'module.tasks.priority.high')}
        </span>
      )}
      {!overdue && dueNode}
      {task.recurrence && (
        <span className="task-row-repeat">
          <Repeat size={14} aria-hidden="true" />
          {t(messages, `module.tasks.recurrence.${task.recurrence}`)}
        </span>
      )}
      {task.duty_id && (
        <span className="task-row-repeat">
          <CalendarClock size={14} aria-hidden="true" />
          {t(messages, 'module.duties.badge')}
        </span>
      )}
      {task.waiting && (
        <span className="task-row-waiting">
          <CloudOff size={14} aria-hidden="true" />
          {t(messages, 'offline.waiting')}
        </span>
      )}
    </span>
  );
}

// One task: check it, tap it to open it, swipe right to finish. With
// onActions also swipe left (or the "…" button) for postpone, edit and delete.
export default function TaskRow({ task, group, onToggle, onOpen, onActions }) {
  const { members, messages } = useApp();
  const done = task.status === 'done';
  const { offset, handlers } = useSwipeActions({
    onSwipeRight: done ? undefined : () => onToggle(task),
    onSwipeLeft: onActions && !done ? () => onActions(task) : undefined,
  });
  const assignee = members.find((m) => m.user_id === task.assigned_to_user_id);
  const content = (
    <>
      <span className="task-row-title">{task.title}</span>
      <TaskMeta task={task} group={group} />
    </>
  );
  return (
    <li className="task-row-shell">
      <div className="task-row-swipe" aria-hidden="true">
        <span className={`task-row-swipe-done${offset > 0 ? ' visible' : ''}`}>
          <Check size={18} />{t(messages, 'module.tasks.done')}
        </span>
        <span className={`task-row-swipe-later${offset < 0 ? ' visible' : ''}`}>
          {t(messages, 'module.tasks.postpone')}<Clock size={18} />
        </span>
      </div>
      <div
        className={`task-row${done ? ' done' : ''}`}
        style={offset ? { transform: `translateX(${offset}px)`, transition: 'none' } : undefined}
        {...handlers}
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={t(messages, 'aria.mark_task').replace('{title}', task.title)}
          className={`task-row-check${done ? ' checked' : ''}`}
          onClick={() => onToggle(task)}
        >
          {done && <Check size={14} aria-hidden="true" />}
        </button>
        {onOpen ? (
          <button
            type="button"
            className="task-row-main"
            onClick={() => onOpen(task)}
            aria-label={onActions ? `${t(messages, 'aria.edit_task').replace('{title}', task.title)}${task.waiting ? `. ${t(messages, 'offline.waiting')}` : ''}` : undefined}
          >
            {content}
          </button>
        ) : (
          <div className="task-row-main">{content}</div>
        )}
        {assignee && (
          <span className="today-people" role="img" aria-label={assignee.display_name}>
            <MemberAvatar member={assignee} index={members.indexOf(assignee)} size={28} />
          </span>
        )}
        {onActions && (
          <button
            type="button"
            className="task-row-more"
            aria-haspopup="dialog"
            aria-label={t(messages, 'module.tasks.actions').replace('{title}', task.title)}
            onClick={() => onActions(task)}
          >
            <MoreHorizontal size={18} aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  );
}
