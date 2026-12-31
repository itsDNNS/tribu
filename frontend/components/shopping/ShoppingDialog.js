import { useShoppingText } from "./useShoppingText";
import { useLayoutEffect, useRef } from 'react';
import ModalDialog, { DialogHeader } from '../ModalDialog';
export default function ShoppingDialog({
  title,
  children,
  onClose,
  actions,
  busy,
  wide = false,
  ...props
}) {
  const tr = useShoppingText();
  const focusRef = useRef(null);
  // The inert body drops the focus while saving; after an error it returns without scrolling the message away.
  useLayoutEffect(() => {
    if (busy) focusRef.current = document.activeElement;
    else focusRef.current?.focus({ preventScroll: true });
  }, [busy]);
  return (
    <ModalDialog className={`shop-dialog ${wide ? 'wide' : ''}`} onClose={onClose} aria-label={title} busy={busy} {...props}>
      <DialogHeader title={title} closeLabel={tr("module.shopping.visual.schlie_en")} busy={busy} />
      <div className="shop-modal-body" inert={busy}>{children}</div>
      {actions && <footer className="shop-modal-actions">{actions}</footer>}
    </ModalDialog>
  );
}
