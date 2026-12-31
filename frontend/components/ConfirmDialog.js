import { useId, useRef } from 'react';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { t } from '../lib/i18n';
import { inBody } from './inBody';
import ModalDialog from './ModalDialog';

export default function ConfirmDialog({
  title, message, confirmLabel, confirmDanger, onConfirm, onCancel, messages,
  secondaryLabel, onSecondary, guardInput = false,
}) {
  const id = useId();
  const confirmBtnRef = useRef(null);
  const cancelBtnRef = useRef(null);
  const [loading, run] = useSubmitLock((action) => action());

  // A destructive confirmation starts on the safe choice.
  return inBody(
    <ModalDialog
      className="ui-modal cal-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={message ? `${id}-desc` : undefined}
      onClose={onCancel}
      busy={loading}
      guardInput={guardInput}
      initialFocusRef={confirmDanger ? cancelBtnRef : confirmBtnRef}
    >
      <div id={`${id}-title`} className="cal-dialog-title">{title}</div>
      {message && <div id={`${id}-desc`} className="cal-dialog-subtitle">{message}</div>}
      <div className="cal-dialog-actions">
        {secondaryLabel && onSecondary && (
          <button type="button" className={`btn-sm${confirmDanger ? ' cal-dialog-delete-all' : ''}`} onClick={() => run(onSecondary)} disabled={loading}>
            {secondaryLabel}
          </button>
        )}
        <button type="button" ref={confirmBtnRef} className={`btn-sm${confirmDanger ? ' cal-dialog-delete-all' : ' confirm-main'}`} onClick={() => run(onConfirm)} disabled={loading}>
          {confirmLabel || title}
        </button>
        <button type="button" ref={cancelBtnRef} className="btn-sm cal-dialog-cancel" onClick={onCancel} disabled={loading}>
          {t(messages, 'cancel')}
        </button>
      </div>
    </ModalDialog>
  );
}

export function ConfirmDelete({ name, messages, ...props }) {
  return (
    <ConfirmDialog
      title={t(messages, 'module.recipes.delete_confirm').replace('{title}', () => name)}
      confirmLabel={t(messages, 'delete')}
      confirmDanger
      messages={messages}
      {...props}
    />
  );
}
