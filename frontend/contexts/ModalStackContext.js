import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from './AppContext';

// Open modal dialogs, innermost last. A modal makes the rest of the page inert,
// so whatever must stay usable meanwhile (the toasts) renders inside the innermost one.
// One browser history entry while editing a form lets Back target the top dialog first.
const ModalStackContext = createContext(null);

export function ModalStackProvider({ children }) {
  const [modals, setModals] = useState([]);
  const top = modals.at(-1);
  const editing = modals.some((entry) => entry.guardInput);
  const leaving = useRef(false);
  const modalBack = useApp()?.modalBack;
  useEffect(() => {
    // A reload can keep the marker without reopening the dialog.
    if (history.state?.tribuModal) history.replaceState(null, '');
  }, []);
  const openModal = useCallback((id, dialog, guardInput) => {
    setModals((current) => [...current, { id, dialog, guardInput }]);
    return () => setModals((current) => current.filter((entry) => entry.id !== id));
  }, []);

  useEffect(() => {
    if (!modalBack) return;
    const editingUrl = window.location.href;
    function syncHistory() {
      if (leaving.current) return;
      if (editing && !history.state?.tribuModal) history.pushState({ tribuModal: true }, '');
      if (!editing && history.state?.tribuModal) {
        if (history.length === 1) return history.replaceState(null, '');
        leaving.current = true;
        history.back();
      }
    }

    modalBack.current = () => {
      const wasLeaving = leaving.current;
      const dismiss = editing && !wasLeaving;
      leaving.current = false;
      // A history menu can skip the form's entry and its underlying view together.
      if (dismiss && window.location.href !== editingUrl) {
        const fromList = editingUrl.startsWith(window.location.href + '/');
        history.pushState(fromList ? { tribuDetail: true } : null, '', editingUrl);
      }
      syncHistory();
      if (dismiss) top.dialog.dispatchEvent(new CustomEvent('cancel', { cancelable: true }));
      return wasLeaving ? 'leaving' : dismiss ? 'dismiss' : null;
    };
    syncHistory();
    return () => { modalBack.current = null; };
  }, [editing, top, modalBack]);

  const value = useMemo(() => ({ openModal, topModal: top?.id ?? null }), [openModal, top]);
  return <ModalStackContext.Provider value={value}>{children}</ModalStackContext.Provider>;
}

// Null outside the provider, for dialogs rendered on their own.
export function useModalStack() {
  return useContext(ModalStackContext);
}
