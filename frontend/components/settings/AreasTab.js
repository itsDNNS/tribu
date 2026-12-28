import { useState } from 'react';
import { useApp } from '../../contexts/AppContext';
import { useToast } from '../../contexts/ToastContext';
import { t } from '../../lib/i18n';
import { OPTIONAL_AREAS, NO_HIDDEN_AREAS } from '../../lib/navigation';
import * as api from '../../lib/api';
import AreaSwitches from './AreaSwitches';

// Settings › Family › Areas: which optional areas the family uses.
export default function AreasTab() {
  const { messages, familyId, hiddenAreas = NO_HIDDEN_AREAS, setHiddenAreas } = useApp();
  const { error: toastError } = useToast();
  const [busy, setBusy] = useState(false);

  async function change(next, label) {
    const ordered = OPTIONAL_AREAS.filter((key) => next.includes(key));
    const previous = hiddenAreas;
    setHiddenAreas(ordered);
    setBusy(true);
    const { ok } = await api.apiSetFamilyAreas(familyId, ordered).catch(() => ({ ok: false }));
    setBusy(false);
    if (!ok) {
      setHiddenAreas(previous);
      toastError(`${t(messages, 'toast.save_failed').replace('{name}', () => label)} ${t(messages, 'view_load_retry')}`);
    }
  }

  return (
    <div className="settings-grid">
      <div className="settings-section">
        <p className="set-nav-desc">{t(messages, 'settings.areas_intro')}</p>
        <AreaSwitches hidden={hiddenAreas} onChange={change} disabled={busy} />
      </div>
    </div>
  );
}
