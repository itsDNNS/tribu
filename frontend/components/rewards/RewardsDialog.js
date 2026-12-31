import ModalDialog, { DialogHeader } from '../ModalDialog';
import { inBody } from '../inBody';

/** The frame of every rewards dialog: a card on wide screens, a sheet on phones. */
export default function RewardsDialog({ id, title, closeLabel, onClose, onSubmit, children, actions, busy, initialFocusRef }) {
  return inBody(
    <ModalDialog
      className="ui-modal rewards-dialog"
      aria-labelledby={`${id}-dialog-title`}
      onClose={onClose}
      busy={busy}
      initialFocusRef={initialFocusRef}
    >
      <DialogHeader title={title} titleId={`${id}-dialog-title`} closeLabel={closeLabel} busy={busy} />
      <form
        className="rewards-dialog-form ui-sheet-form"
        onSubmit={(e) => { e.preventDefault(); onSubmit?.(e); }}
      >
        <div className="ui-sheet-body">{children}</div>
        <div className="rewards-dialog-actions ui-sheet-actions">{actions}</div>
      </form>
    </ModalDialog>,
  );
}
