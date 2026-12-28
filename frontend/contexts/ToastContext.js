import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from './AppContext';
import { announce } from '../lib/announce';
import { t } from '../lib/i18n';
import { UNDO_WINDOW_MS } from '../lib/undo';

const ToastContext = createContext(null);

let nextId = 1;
const MAX_VISIBLE = 3;
const AUTO_DISMISS_MS = 5000;
const ACTION_DISMISS_MS = UNDO_WINDOW_MS;
const EXIT_ANIMATION_MS = 300;

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}

export function ToastProvider({ children }) {
  // A ref, so toast() keeps its identity for the callers' effect dependencies.
  const messagesRef = useRef({});
  const { me, familyId, messages } = useApp() || {};
  messagesRef.current = messages || {};
  const scope = me && `${me.id}:${familyId}`;
  const [inlineTarget, setInlineTarget] = useState(null);
  const [toasts, setToasts] = useState([]);
  // id -> { timer, remaining, startedAt, pausable }; plain toasts wait while hovered or focused.
  const timersRef = useRef({});
  const pausedRef = useRef(false);
  const keysRef = useRef(new Map());

  const clearTimer = (id) => {
    clearTimeout(timersRef.current[id]?.timer);
    delete timersRef.current[id];
  };

  const dismiss = useCallback((id) => {
    clearTimer(id);
    for (const [key, shown] of keysRef.current) if (shown === id) keysRef.current.delete(key);
    // Start exit animation
    setToasts((prev) => prev.map((t) => t.id === id ? { ...t, exiting: true } : t));
    // Remove from DOM after animation
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, EXIT_ANIMATION_MS);
  }, []);

  const startTimer = useCallback((id, remaining, pausable) => {
    const timer = pausable && pausedRef.current ? null : setTimeout(() => dismiss(id), remaining);
    timersRef.current[id] = { timer, remaining, startedAt: Date.now(), pausable };
  }, [dismiss]);

  const setPaused = useCallback((paused) => {
    if (pausedRef.current === paused) return;
    pausedRef.current = paused;
    for (const [id, entry] of Object.entries(timersRef.current)) {
      // An Undo toast keeps to the undo window: its action does nothing afterwards.
      if (!entry.pausable) continue;
      if (paused) {
        clearTimeout(entry.timer);
        entry.timer = null;
        entry.remaining -= Date.now() - entry.startedAt;
      } else {
        startTimer(Number(id), Math.max(entry.remaining, 1000), true);
      }
    }
  }, [startTimer]);

  // What one account or family was told goes with it, except that a change was lost.
  useLayoutEffect(() => (scope ? () => setToasts((prev) => prev.filter((t) => t.key === 'change_lost')) : undefined), [scope]);

  // A toast with a `key` replaces the text and action of the one shown under
  // it. With an action it stays until whoever offers the action dismisses it.
  const toast = useCallback(({ message, type = 'info', action = null, key = null }) => {
    const shown = key && keysRef.current.get(key);
    const id = shown || nextId++;
    if (key) keysRef.current.set(key, id);

    setToasts((prev) => {
      const entry = { id, key, message, type, action, exiting: false };
      if (prev.some((t) => t.id === id)) return prev.map((t) => (t.id === id ? entry : t));
      const next = [...prev, entry];
      // Over the limit the oldest news goes; an error or an Undo never does.
      if (next.filter((t) => !t.exiting).length > MAX_VISIBLE) {
        const oldest = next.find((t) => !t.exiting && !t.action && t.type !== 'error');
        if (oldest) {
          clearTimer(oldest.id);
          return next.filter((t) => t.id !== oldest.id);
        }
      }
      return next;
    });

    clearTimer(id);
    if (!key || !action) startTimer(id, action ? ACTION_DISMISS_MS : AUTO_DISMISS_MS, !action);
    // Only the visible text is announced; an Undo button is mentioned, not read out.
    announce(action ? `${message} ${t(messagesRef.current, 'toast.actions_available')}` : message);
    return id;
  }, [startTimer]);

  const success = useCallback((message, action, key) => toast({ message, type: 'success', action, key }), [toast]);
  const error = useCallback((message, action, key) => toast({ message, type: 'error', action, key }), [toast]);
  const info = useCallback((message, action) => toast({ message, type: 'info', action }), [toast]);

  return (
    <ToastContext.Provider value={{ toast, success, error, info, dismiss, setPaused, toasts, scope, inlineTarget, setInlineTarget }}>
      {children}
    </ToastContext.Provider>
  );
}
