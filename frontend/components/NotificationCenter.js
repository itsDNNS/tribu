import { useEffect, useRef, useState } from 'react';
import { Bell, BellOff, CalendarClock, CalendarDays, CheckSquare, Cake, Trash2, CheckCheck, Utensils, X } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { useToast } from '../contexts/ToastContext';
import { useUndo, useWithoutDeleted } from '../contexts/UndoContext';
import { t, tc } from '../lib/i18n';
import * as api from '../lib/api';
import { parseServerInstant, serverTimeAgo } from '../lib/helpers';
import { notificationLinkView } from '../lib/notificationLinks';
import { isNotificationExpired } from '../lib/notificationExpiry';
import { eventReminderTarget, reminderMuteToastKey, setReminderMute } from '../lib/reminderMute';
import ListPlaceholder from './ListPlaceholder';

const TYPE_ICONS = {
  event_reminder: CalendarDays,
  task_due: CheckSquare,
  birthday: Cake,
  meal_reminder: Utensils,
  duty_week: CalendarClock,
  system: Bell,
};

// Server-generated system notifications arrive in English; show them in the UI language.
export function renderNotificationTitle(notif, messages) {
  if (notif?.type === 'system' && notif.title === 'Tribu restarted unexpectedly') {
    return t(messages, 'notification_title_backend_crashes');
  }
  return notif?.title;
}

export function renderNotificationBody(notif, messages) {
  if (!notif?.body) return null;

  if (notif.type === 'system') {
    const match = notif.body.match(/^The server stopped unexpectedly (\d+) times in the last hour\.$/);
    if (match) {
      return tc(messages, 'notification_body_backend_crashes', Number(match[1]));
    }
  }

  if (notif.type === 'event_reminder') {
    const match = notif.body.match(/^Starts in (\d+) minutes$/);
    if (match) {
      return t(messages, 'notification_body_event_starts_in').replace('{count}', match[1]);
    }
  }

  if (notif.type === 'task_due' && notif.body === 'Task is overdue') {
    return t(messages, 'notification_body_task_overdue');
  }

  if (notif.type === 'birthday') {
    const match = notif.body.match(/^Birthday tomorrow \((.+)\)$/);
    if (match) {
      return t(messages, 'notification_body_birthday_tomorrow').replace('{date}', match[1]);
    }
  }

  return notif.body;
}

export { isNotificationExpired };

export default function NotificationCenter({ onClose } = {}) {
  const { messages, lang, me, notifications, setNotifications, setUnreadCount, loadNotifications, loadState = {}, setActiveView, setPendingEventLink, isAdmin, isChild, demoMode } = useApp();
  const { success: toastSuccess, error: toastError } = useToast();
  const { defer } = useUndo();
  const closeBtnRef = useRef(null);
  const headingRef = useRef(null);

  // "Don't remind me" on event reminders: the notification whose choice
  // (this occurrence or all) is open, those muted here, and the elements
  // that take the focus back.
  const [choosing, setChoosing] = useState(null);
  const [muted, setMuted] = useState(() => new Set());
  const muteButtons = useRef(new Map());
  const mutedNotes = useRef(new Map());
  const focusMutedNote = useRef(null);
  const keep = (map, id) => (el) => (el ? map.set(id, el) : map.delete(id));

  useEffect(() => {
    mutedNotes.current.get(focusMutedNote.current)?.focus();
    focusMutedNote.current = null;
  }, [muted]);

  const now = Date.now();
  const shown = useWithoutDeleted('notification', notifications).filter((n) => !isNotificationExpired(n, now));
  const hasUnreadShown = shown.some((n) => !n.read);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  // Focus close button once when panel opens (empty deps to avoid re-steal)
  useEffect(() => {
    if (onClose) closeBtnRef.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleMarkRead(notif) {
    if (notif.read) return;
    const { ok } = await api.apiMarkNotificationRead(notif.id);
    if (ok) {
      setNotifications((prev) => prev.map((n) => n.id === notif.id ? { ...n, read: true } : n));
      setUnreadCount((c) => Math.max(0, c - 1));
    }
  }

  async function handleMarkAllRead() {
    const { ok } = await api.apiMarkAllNotificationsRead();
    if (ok) {
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    }
  }

  // Deletions wait for the undo window in contexts/UndoContext.js, so closing
  // the panel or switching apps keeps the Undo in their toast working.
  function removeLater(entry) {
    const gone = shown.filter(entry.covers);
    defer({
      type: 'notification',
      group: 'notifications',
      value: 'deleted',
      hold: true,
      countKey: 'toast.deleted_count',
      count: gone.length,
      apply: () => {
        setNotifications((prev) => prev.filter((n) => !entry.covers(n)));
        setUnreadCount((c) => Math.max(0, c - gone.filter((n) => !n.read).length));
      },
      // Server truth afterwards: what is left and how much of it is unread.
      reload: loadNotifications,
      ...entry,
    });
  }

  function handleDeleteAll() {
    if (shown.length === 0) return;
    const upToId = Math.max(...shown.map((n) => n.id));
    removeLater({
      id: `up-to-${upToId}`,
      covers: (n) => n.id <= upToId,
      name: t(messages, 'notifications'),
      message: t(messages, 'notifications_deleted_all'),
      send: ({ keepalive = false } = {}) => api.apiDeleteAllNotifications(upToId, { keepalive, userId: me?.id ?? null }),
    });
    // The pressed button goes away with the list; keep focus in the panel.
    (closeBtnRef.current || headingRef.current)?.focus();
  }

  function handleDelete(notif) {
    const name = renderNotificationTitle(notif, messages);
    removeLater({
      id: notif.id,
      covers: (n) => n.id === notif.id,
      name,
      message: t(messages, 'module.shopping.item_deleted').replace('{name}', () => name),
      send: (...options) => api.apiDeleteNotification(notif.id, ...options),
    });
  }

  function markMuted(id, value) {
    setMuted((prev) => {
      const next = new Set(prev);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  // Only reminders stop; who takes part stays. Undo reminds again.
  async function handleMute(notif, target, scope) {
    setChoosing(null);
    try {
      const state = await setReminderMute(target, scope);
      focusMutedNote.current = notif.id;
      markMuted(notif.id, true);
      toastSuccess(t(messages, reminderMuteToastKey(state, target.repeats)), {
        label: t(messages, 'module.shopping.undo'),
        onClick: async () => {
          try {
            await setReminderMute(target, null);
            markMuted(notif.id, false);
            toastSuccess(t(messages, reminderMuteToastKey(null)));
          } catch {
            toastError(t(messages, 'toast.error'));
          }
        },
      });
    } catch {
      toastError(t(messages, 'toast.error'));
      muteButtons.current.get(notif.id)?.focus();
    }
  }

  function renderMuteAction(notif) {
    if (notif.type !== 'event_reminder') return null;
    const target = eventReminderTarget(notif.link);
    if (!target) return null;
    if (muted.has(notif.id)) {
      return (
        <p
          className="notif-muted"
          tabIndex={-1}
          ref={keep(mutedNotes.current, notif.id)}
        >
          <BellOff size={14} aria-hidden="true" /> {t(messages, 'notifications_reminder_muted')}
        </p>
      );
    }
    const open = choosing === notif.id;
    const choiceId = `notif-mute-choice-${notif.id}`;
    return (
      // Clicks and keys here belong to these buttons, not to opening the notification.
      <div className="notif-actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="bento-empty-action notif-action"
          ref={keep(muteButtons.current, notif.id)}
          aria-expanded={target.repeats ? open : undefined}
          aria-controls={target.repeats && open ? choiceId : undefined}
          onClick={() => (target.repeats ? setChoosing(open ? null : notif.id) : handleMute(notif, target, 'series'))}
        >
          <BellOff size={14} aria-hidden="true" /> {t(messages, 'notifications_mute_reminder')}
        </button>
        {target.repeats && open && (
          <div
            id={choiceId}
            role="group"
            aria-label={t(messages, 'notifications_mute_choice')}
            className="notif-mute-choice"
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.preventDefault();
              setChoosing(null);
              muteButtons.current.get(notif.id)?.focus();
            }}
          >
            {['occurrence', 'series'].map((scope) => (
              <button key={scope} type="button" className="notif-chip" onClick={() => handleMute(notif, target, scope)}>
                {t(messages, `notifications_mute_${scope}`)}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  function handleClick(notif) {
    handleMarkRead(notif);
    if (!notif.link) return;
    if (notif.type === 'event_assigned' || notif.type === 'event_reminder') {
      const target = eventReminderTarget(notif.link);
      if (target) {
        if (onClose) onClose();
        setPendingEventLink(target);
        return;
      }
      if (notif.type === 'event_assigned' && /^\/calendar\?event=\d+$/.test(notif.link.trim())) {
        toastError(t(messages, 'error.EVENT_NOT_FOUND'));
        return;
      }
    }
    if (onClose) onClose();
    setActiveView(notificationLinkView(notif.link));
  }

  function handleConfigureHouseholdNotifications() {
    if (typeof window !== 'undefined') sessionStorage.setItem('tribu_settings_tab', 'notification_destinations');
    if (onClose) onClose();
    setActiveView('settings');
  }

  const canManageHouseholdDestinations = !onClose && isAdmin && !isChild && !demoMode;

  // Group notifications by time period
  const groups = (() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterdayStart = new Date(todayStart.getTime() - 86400000);

    const today = [];
    const yesterday = [];
    const older = [];

    shown.forEach(n => {
      const d = parseServerInstant(n.created_at);
      if (d >= todayStart) today.push(n);
      else if (d >= yesterdayStart) yesterday.push(n);
      else older.push(n);
    });

    const result = [];
    if (today.length) result.push({ label: t(messages, 'notifications_group_today'), items: today });
    if (yesterday.length) result.push({ label: t(messages, 'notifications_group_yesterday'), items: yesterday });
    if (older.length) result.push({ label: t(messages, 'notifications_group_older'), items: older });
    return result;
  })();

  return (
    <div className={onClose ? 'notifications-panel-content' : 'notifications-page'}>
      {onClose ? (
        <>
          <div className="notif-panel-header">
            <h2 className="notif-panel-title">{t(messages, 'notifications')}</h2>
            <button type="button" ref={closeBtnRef} className="btn-ghost notif-delete" onClick={onClose} aria-label={t(messages, 'close')}>
              <X size={16} />
            </button>
          </div>
          {shown.length > 0 && (
            <div className="notif-panel-actions">
              {hasUnreadShown && (
                <button type="button" className="bento-empty-action" onClick={handleMarkAllRead}>
                  <CheckCheck size={14} aria-hidden="true" /> {t(messages, 'notifications_mark_all_read')}
                </button>
              )}
              <button type="button" className="bento-empty-action notif-delete-all" onClick={handleDeleteAll}>
                <Trash2 size={14} aria-hidden="true" /> {t(messages, 'notifications_delete_all')}
              </button>
            </div>
          )}
        </>
      ) : (
        <header className="list-header notifications-list-header">
          <h1 ref={headingRef} tabIndex={-1}>{t(messages, 'notifications')}</h1>
          {hasUnreadShown && (
            <button type="button" className="list-header-action" onClick={handleMarkAllRead}>
              <CheckCheck size={16} aria-hidden="true" /> {t(messages, 'notifications_mark_all_read')}
            </button>
          )}
          {shown.length > 0 && (
            <button type="button" className="list-header-action notif-delete-all" onClick={handleDeleteAll}>
              <Trash2 size={16} aria-hidden="true" /> {t(messages, 'notifications_delete_all')}
            </button>
          )}
        </header>
      )}

      {canManageHouseholdDestinations && (
        <div className="notif-empty notification-destination-callout">
          <Bell size={24} className="notif-empty-icon" />
          <p><strong>{t(messages, 'notifications_external_destinations_title')}</strong></p>
          <p>{t(messages, 'notifications_external_destinations_help')}</p>
          <button type="button" className="bento-empty-action" onClick={handleConfigureHouseholdNotifications}>
            {t(messages, 'notifications_external_destinations_action')}
          </button>
        </div>
      )}

      <div className="notif-list">
        {shown.length === 0 && (['loading', 'failed'].includes(loadState.notifications) ? (
          <ListPlaceholder failed={loadState.notifications === 'failed'} onRetry={() => loadNotifications()} messages={messages} />
        ) : (
          <div className="notif-empty">
            <Bell size={32} className="notif-empty-icon" />
            <p>{t(messages, 'notifications_empty')}</p>
          </div>
        ))}

        {groups.map(group => (
          <div key={group.label}>
            <div className="notif-group-header">{group.label}</div>
            {group.items.map(notif => {
              const Icon = TYPE_ICONS[notif.type] || Bell;
              const body = renderNotificationBody(notif, messages);
              return (
                <div
                  key={notif.id}
                  className={`notif-item${notif.read ? ' notif-item-read' : ''}`}
                  onClick={() => handleClick(notif)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); handleClick(notif); } }}
                >
                  <div className={`notif-icon${!notif.read ? ' notif-icon-unread' : ''}`}>
                    <Icon size={18} />
                  </div>
                  <div className="notif-content">
                    <div className="notif-header">
                      <div className={`notif-title${!notif.read ? ' notif-title-unread' : ''}`}>
                        {renderNotificationTitle(notif, messages)}
                      </div>
                      <span className="notif-time">
                        {serverTimeAgo(notif.created_at, lang)}
                      </span>
                    </div>
                    {body && (
                      <div className="notif-body">
                        {body}
                      </div>
                    )}
                    {renderMuteAction(notif)}
                  </div>
                  <button
                    type="button"
                    className="btn-ghost notif-delete"
                    onClick={(e) => { e.stopPropagation(); handleDelete(notif); }}
                    aria-label={t(messages, 'aria.delete_notification')}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        ))}

        {shown.length > 0 && (
          <p className="notif-cleanup-hint">{t(messages, 'notifications_read_cleanup_hint')}</p>
        )}
      </div>
    </div>
  );
}
