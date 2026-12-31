import { X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { useModalStack } from '../contexts/ModalStackContext';
import { t } from '../lib/i18n';
import { ToastRegion } from './Toast';

function outside(event, dialog) {
  const r = dialog.getBoundingClientRect();
  return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
}

// On wide screens a menu opens at its button; phones keep the sheet.
function placeNextTo(dialog, opener) {
  if (window.innerWidth <= 768 || !opener || opener === document.body) return;
  dialog.dataset.anchored = '';
  const from = opener.getBoundingClientRect();
  const { width, height } = dialog.getBoundingClientRect();
  const below = from.bottom + 6;
  const top = below + height + 8 <= window.innerHeight ? below : Math.max(8, from.top - height - 6);
  const left = Math.min(Math.max(8, from.right - width), window.innerWidth - width - 8);
  dialog.style.inset = `${top}px auto auto ${left}px`;
}

// For every other way to close a dialog (X, Cancel, swipe): the same as Escape.
// `leave` goes somewhere else instead of just closing.
export function requestClose(event, leave) {
  event.currentTarget.closest('dialog').dispatchEvent(new CustomEvent('cancel', { cancelable: true, detail: leave }));
}

// Keep cancel, Escape and the close button on the same draft-protection path.
export function DialogHeader({ title, titleId, subtitle, closeLabel, busy = false }) {
  return (
    <header className="dialog-heading">
      <div>
        <h2 id={titleId}>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <button type="button" className="dialog-close" disabled={busy} aria-label={closeLabel} onClick={requestClose}>
        <X size={18} aria-hidden="true" />
      </button>
    </header>
  );
}

// Choices in a form made without an input field. `data-draft` marks the same outside a
// <form>, `data-instant` controls that change nothing or are saved at once,
// `data-unsaved` a choice with its own Save, only as long as it is not saved.
const CHOICES = ':is(form, [data-draft]) button[type="button"]:not([data-instant], [data-instant] *)';

/**
 * A native modal <dialog>: top layer, inert page, Escape and focus return.
 * A click on the backdrop closes it only when the press started there too,
 * so selecting text that ends outside keeps it open. Once something was
 * entered or chosen, every way to close asks inside the dialog first.
 */
export default function ModalDialog({ onClose, busy = false, guardInput = true, anchored = false, initialFocusRef, children, ...props }) {
  const messages = useApp()?.messages || {};
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const dirtyRef = useRef(false);
  const pressedOutsideRef = useRef(false);
  const unmountingRef = useRef(false);
  const [asking, setAsking] = useState(null);
  const modalStack = useModalStack();
  const id = useId();
  // Read while rendering: an autoFocus field inside takes focus before any effect runs.
  const [opener] = useState(() => (typeof document === 'undefined' ? null : document.activeElement));

  // Before paint, so the dialog never shows up in the page flow first.
  useLayoutEffect(() => {
    const dialog = ref.current;
    // An opener removed in this same update (e.g. a dialog replaced by this one) passed focus on already.
    const returnTo = opener?.isConnected ? opener : document.activeElement;
    unmountingRef.current = false;
    dialog.showModal();
    if (anchored) placeNextTo(dialog, opener);
    initialFocusRef?.current?.focus();
    return () => {
      unmountingRef.current = true;
      dialog.close();
      if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The innermost open dialog shows the toasts, so their buttons stay usable.
  useLayoutEffect(() => modalStack?.openModal(id, ref.current, guardInput), []); // eslint-disable-line react-hooks/exhaustive-deps

  // The form stays as it is behind the question, only out of reach.
  useLayoutEffect(() => {
    if (!asking) return undefined;
    const form = [...ref.current.children].filter((element) => !element.matches('.modal-ask, .toast-container'));
    const field = document.activeElement;
    form.forEach((element) => { element.toggleAttribute('inert', true); });
    ref.current.querySelector('.modal-ask button').focus();
    return () => {
      form.forEach((element) => { element.toggleAttribute('inert', false); });
      field.focus();
    };
  }, [asking]);

  const dismiss = (leave) => {
    if (busyRef.current) return;
    if ((guardInput && dirtyRef.current) || ref.current.querySelector('[data-unsaved]')) setAsking((current) => (current ? null : { leave }));
    else (leave || closeRef.current)();
  };

  return (
    <dialog
      ref={ref}
      {...props}
      onInput={(event) => { if (!event.target.closest('[data-instant]')) dirtyRef.current = true; }}
      onCancel={(event) => {
        // React passes a nested dialog's cancel and close events up the component tree.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        dismiss(event.nativeEvent.detail);
      }}
      onClose={(event) => {
        const dialog = event.currentTarget;
        if (event.target !== dialog || unmountingRef.current || dialog.open || !dialog.isConnected) return;
        // A repeated Escape without user activation cannot be cancelled: reopen, then decide as for any dismissal.
        dialog.showModal();
        dismiss();
      }}
      onPointerDown={(event) => {
        pressedOutsideRef.current = event.target === event.currentTarget && outside(event, event.currentTarget);
      }}
      onClick={(event) => {
        const pressedOutside = pressedOutsideRef.current;
        pressedOutsideRef.current = false;
        if (pressedOutside && event.target === event.currentTarget && outside(event, event.currentTarget)) dismiss();
        else if (event.target.closest(CHOICES)) dirtyRef.current = true;
      }}
    >
      {children}
      {asking && (
        <div className="modal-ask" role="group" aria-labelledby={`${id}-ask`}>
          <p><strong id={`${id}-ask`}>{t(messages, 'discard_changes_title')}</strong> {t(messages, 'discard_changes_message')}</p>
          <button type="button" className="btn-sm" onClick={() => setAsking(null)}>{t(messages, 'discard_changes_keep')}</button>
          <button type="button" className="btn-sm cal-dialog-delete-all" onClick={() => (asking.leave || closeRef.current)()}>{t(messages, 'discard_changes_confirm')}</button>
        </div>
      )}
      {modalStack?.topModal === id && <ToastRegion inDialog />}
    </dialog>
  );
}
