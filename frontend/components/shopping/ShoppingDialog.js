import { useShoppingText } from "./useShoppingText";
import { useLayoutEffect, useRef } from 'react';
import { ShoppingCart, X } from 'lucide-react';
import ModalDialog, { requestClose } from '../ModalDialog';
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
  return <ModalDialog className={`shop-dialog ${wide ? 'wide' : ''}`} onClose={onClose} aria-label={title} busy={busy} {...props}>
 <header className="shop-modal-header"><span className="badge-icon"><ShoppingCart size={21} /></span><div><h2>{title}</h2></div><button className="icon-button bare" aria-label={tr("module.shopping.visual.schlie_en")} disabled={busy} onClick={requestClose}><X size={17} /></button></header><div className="shop-modal-body" inert={busy}>{children}</div>{actions && <footer className="shop-modal-actions">{actions}</footer>}</ModalDialog>;
}
