import { useShoppingText } from "./useShoppingText";
import { ShoppingCart, X } from 'lucide-react';
import ModalDialog, { requestClose } from '../ModalDialog';
export default function ShoppingDialog({
  title,
  children,
  onClose,
  actions,
  wide = false,
  ...props
}) {
  const tr = useShoppingText();
  return <ModalDialog className={`shop-dialog ${wide ? 'wide' : ''}`} onClose={onClose} aria-label={title} {...props}>
 <header className="shop-modal-header"><span className="badge-icon"><ShoppingCart size={21} /></span><div><h2>{title}</h2></div><button className="icon-button bare" aria-label={tr("module.shopping.visual.schlie_en")} onClick={requestClose}><X size={17} /></button></header><div className="shop-modal-body">{children}</div>{actions && <footer className="shop-modal-actions">{actions}</footer>}</ModalDialog>;
}
