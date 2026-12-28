import { createPortal } from 'react-dom';
import { useEffect, useRef } from 'react';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { useModalStack } from '../contexts/ModalStackContext';
import { useToast } from '../contexts/ToastContext';
import { focusHeading } from '../hooks/useKeepFocus';
import { t } from '../lib/i18n';

const ICONS = { success: CircleCheck, error: CircleAlert, info: Info };

function Toast({ id, message, type, action, exiting, dismissLabel, returnFocus }) {
  const { dismiss } = useToast();
  const Icon = ICONS[type];
  // Keep keyboard focus in the stack, or give it back, instead of dropping it on the page.
  const close = (event) => {
    const toast = event.currentTarget.closest('.toast');
    const next = (toast.nextElementSibling || toast.previousElementSibling)?.querySelector('.toast__dismiss');
    if (next) next.focus();
    else returnFocus();
    dismiss(id);
  };

  return (
    <div className={`toast toast--${type}${exiting ? ' toast--exiting' : ''}`}>
      <Icon className="toast__icon" size={20} aria-hidden="true" />
      <span className="toast__message">{message}</span>
      {action && (
        <button className="toast__action" disabled={exiting} onClick={(event) => { close(event); action.onClick(); }}>
          {action.label}
        </button>
      )}
      <button
        className="toast__dismiss"
        onClick={close}
        aria-label={dismissLabel}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

// Toasts sit in one popover so they show in the top layer. While a modal dialog
// is open, the innermost one renders this region instead (see ModalDialog): the
// dialog makes the rest of the page inert, which would leave the buttons unreachable.
export function ToastRegion({ inDialog = false }) {
  const { toasts, setPaused } = useToast();
  const messages = useApp()?.messages || {};
  const regionRef = useRef(null);
  const hoverRef = useRef(false);
  const focusRef = useRef(false);
  // Where the keyboard was before it came to the toasts.
  const cameFromRef = useRef(null);
  const updatePaused = () => setPaused(hoverRef.current || focusRef.current);

  useEffect(() => {
    const region = regionRef.current;
    if (inDialog) {
      // The room stays once taken: buttons must not move when a message goes.
      region.style.minHeight = `${region.offsetHeight}px`;
      return;
    }
    if (!region?.showPopover) return;
    const open = region.matches(':popover-open');
    if (toasts.length && !open) region.showPopover();
    if (!toasts.length && open) region.hidePopover();
  }, [toasts, inDialog]);

  useEffect(() => {
    if (!toasts.length) {
      hoverRef.current = false;
      focusRef.current = false;
      setPaused(false);
    }
  }, [toasts, setPaused]);

  // A region that moves into a dialog or back must not keep the timers paused.
  useEffect(() => () => setPaused(false), [setPaused]);

  return (
    <section
      ref={regionRef}
      popover={inDialog ? undefined : 'manual'}
      className="toast-container"
      aria-label={t(messages, 'notifications')}
      onPointerEnter={() => { hoverRef.current = true; updatePaused(); }}
      onPointerLeave={() => { hoverRef.current = false; updatePaused(); }}
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) cameFromRef.current = event.relatedTarget;
        focusRef.current = true;
        updatePaused();
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        focusRef.current = false;
        updatePaused();
      }}
    >
      {toasts.map((toast) => (
        <Toast {...toast} key={toast.id} dismissLabel={t(messages, 'dismiss')} returnFocus={() => (cameFromRef.current?.isConnected ? cameFromRef.current.focus() : focusHeading())} />
      ))}
    </section>
  );
}

// Toasts are announced through the live region below, which is in the page from the start.
export function ToastContainer() {
  const modalStack = useModalStack();
  const { scope, inlineTarget } = useToast();
  return (
    <>
      {!modalStack?.topModal && (inlineTarget ? createPortal(<ToastRegion inDialog />, inlineTarget) : <ToastRegion />)}
      {/* A new account or family gets a new text element: the old text goes, and a delayed one reaches nobody. */}
      <div id="a11y-announcer" className="sr-only" aria-live="polite" aria-atomic="true"><span key={scope} /></div>
    </>
  );
}
