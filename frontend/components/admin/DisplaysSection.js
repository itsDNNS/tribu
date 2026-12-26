import { useState, useEffect, useCallback, useRef } from 'react';
import { Check, Copy, Monitor, Trash2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useToast } from '../../contexts/ToastContext';
import { copyTextToClipboard, errorText, parseServerInstant } from '../../lib/helpers';
import { t } from '../../lib/i18n';
import * as api from '../../lib/api';
import ConfirmDialog from '../ConfirmDialog';
import AdminDialog from './AdminDialog';
import { requestClose } from '../ModalDialog';
import DisplayStageEditor, { StageSchematic, draftFromDevice, draftToPayload, everyLabel, usesWeatherCard } from './DisplayStageEditor';
import DisplayWeatherPanel from './DisplayWeatherPanel';
import DisplayPairingQr from './DisplayPairingQr';

/**
 * Admin tab for managing shared-home display devices (issue #172).
 *
 * A display device is intentionally NOT a person: it does not log in,
 * does not have an email/password, and does not appear in member
 * lists. The bearer token (`tribu_display_...`) is shown exactly
 * once at creation time so the admin can pair the wall tablet by
 * either copying the URL or scanning a QR. Revocation is soft: the
 * row stays for audit so an admin can see who created the token,
 * when it was last used, and who took it out of service.
 */
export default function DisplaysSection() {
  const { familyId, messages, demoMode, lang, members = [] } = useApp();
  const { error: toastError } = useToast();
  const [busy, setBusy] = useState(false);
  const [devices, setDevices] = useState([]);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newMemberId, setNewMemberId] = useState('');
  const [newDraft, setNewDraft] = useState(() => draftFromDevice(null));
  const [deviceDrafts, setDeviceDrafts] = useState({});
  const [created, setCreated] = useState(null); // { device, displayUrl, imageUrl }
  const [copied, setCopied] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const resultRef = useRef(null);
  const cancelCloseRef = useRef(null);
  const [confirmAction, setConfirmAction] = useState(null);
  const [expandedDeviceId, setExpandedDeviceId] = useState(null);
  const closeDevice = (id) => {
    setExpandedDeviceId(null);
    setDeviceDrafts(({ [id]: discarded, ...others }) => others);
  };
  // Family weather place: undefined while loading, null when none is set.
  const [weatherPlace, setWeatherPlace] = useState(undefined);

  useEffect(() => {
    if (demoMode) return undefined;
    let active = true;
    api.apiGetWeatherLocation(familyId).then(({ ok, data }) => {
      if (active && ok) setWeatherPlace(data?.name ? data : null);
    });
    return () => { active = false; };
  }, [familyId, demoMode]);

  // Shown inside the editor when a weather card has no place yet.
  const weatherMissing = weatherPlace === null;
  const editorWeatherPanel = weatherMissing ? (
    <DisplayWeatherPanel
      familyId={familyId}
      messages={messages}
      lang={lang}
      place={weatherPlace}
      onPlaceChange={setWeatherPlace}
      startSearching
      testIdPrefix="display-editor-weather"
    />
  ) : null;

  const load = useCallback(async () => {
    if (demoMode) return;
    const { ok, data } = await api.apiListDisplayDevices(familyId);
    if (ok) {
      setDevices(data);
      setDeviceDrafts(Object.fromEntries((data || []).map((device) => [device.id, draftFromDevice(device)])));
    }
  }, [familyId, demoMode]);

  useEffect(() => { load(); }, [load]);

  // A display can show one school timetable in full (Tribu 2.0).
  const [timetables, setTimetables] = useState([]);
  useEffect(() => {
    if (demoMode || !familyId) return;
    let cancelled = false;
    api.apiListSchoolTimetables(familyId).then(({ ok, data }) => {
      if (!cancelled && ok && Array.isArray(data)) setTimetables(data);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [familyId, demoMode]);

  // Picture address for e-ink frames that cannot run a browser.
  function buildImageUrl(token) {
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    return `${origin}/display/image.png?token=${encodeURIComponent(token)}`;
  }

  function buildDisplayUrl(token) {
    if (typeof window === 'undefined') return `/display?token=${encodeURIComponent(token)}`;
    return `${window.location.origin}/display?token=${encodeURIComponent(token)}`;
  }

  useEffect(() => {
    if (!created) return;
    (confirmClose ? cancelCloseRef : resultRef).current?.focus();
  }, [created, confirmClose]);

  async function handleCreate(e) {
    e.preventDefault();
    if (!newName.trim() || busy) return;
    setBusy(true);
    try {
    const payload = {
      name: newName.trim(),
      ...draftToPayload(newDraft),
      ...(newMemberId ? { member_user_id: Number(newMemberId) } : {}),
    };
    const { ok, data } = await api.apiCreateDisplayDevice(familyId, payload);
    if (!ok) {
      toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
      return;
    }
    setCreated({
      device: data.device,
      displayUrl: buildDisplayUrl(data.token),
      imageUrl: data.device?.display_mode === 'eink' ? buildImageUrl(data.token) : null,
    });
    await load();
    } catch { toastError(t(messages, 'toast.error')); }
    finally { setBusy(false); }
  }

  function closeCreate() {
    setShowCreate(false);
    setCreated(null);
    setCopied(false);
    setConfirmClose(false);

    setNewName('');
    setNewMemberId('');
    setNewDraft(draftFromDevice(null));
  }

  async function handleSaveDevice(device) {
    if (busy) return;
    setBusy(true);
    try {
    const draft = deviceDrafts[device.id] || draftFromDevice(device);
    const { ok, data } = await api.apiUpdateDisplayDevice(familyId, device.id, draftToPayload(draft));
    if (!ok) {
      toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
      return;
    }
    setExpandedDeviceId(null);
    await load();
    } catch { toastError(t(messages, 'toast.error')); }
    finally { setBusy(false); }
  }

  function handleRevoke(device) {
    setConfirmAction({
      title: t(messages, 'display_revoke'),
      message: t(messages, 'display_revoke_confirm').replace('{name}', device.name),
      danger: true,
      action: async () => {
        const { ok, data } = await api.apiRevokeDisplayDevice(familyId, device.id);
        if (!ok) {
          toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
        } else {
          if (expandedDeviceId === device.id) setExpandedDeviceId(null);
          await load();
        }
        setConfirmAction(null);
      },
    });
  }

  async function handleCopyUrl() {
    if (!created?.displayUrl) return;
    if (!await copyTextToClipboard(created.displayUrl)) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function deviceStatusLabel(device) {
    if (device.revoked_at) return { label: t(messages, 'display_status_revoked'), color: 'var(--text-muted)' };
    return { label: t(messages, 'display_status_active'), color: 'var(--success)' };
  }

  return (
    <div className="admin-subpage admin-subpage-displays">
      {confirmAction && (
        <ConfirmDialog
          title={confirmAction.title}
          message={confirmAction.message}
          confirmDanger={confirmAction.danger}
          onConfirm={confirmAction.action}
          onCancel={() => setConfirmAction(null)}
          messages={messages}
        />
      )}

      <div className="view-header adm-section-header admin-subpage-header">
        <div className="admin-subpage-title-block">
          <span className="admin-subpage-icon" aria-hidden="true">
            <Monitor size={20} />
          </span>
          <div>
            <h2 className="view-title">{t(messages, 'display_title')}</h2>
          </div>
        </div>
      </div>
      <p className="invite-intro">{t(messages, 'display_intro')}</p>
      <p className="invite-intro" data-testid="display-not-a-person-hint">
        <strong>{t(messages, 'display_not_a_person')}</strong>
      </p>

      {!demoMode && <DisplayWeatherPanel familyId={familyId} messages={messages} lang={lang} place={weatherPlace ?? null} onPlaceChange={setWeatherPlace} />}

      <div className="settings-section adm-section-gap">
        {devices.length === 0 && (
          <p className="adm-empty">{t(messages, 'display_no_devices')}</p>
        )}
        {devices.map((device) => {
          const status = deviceStatusLabel(device);
          const scopeLabel = device.member_user_id == null
            ? t(messages, 'module.weekly_plan.filter_all_members')
            : (members.find((m) => Number(m.user_id) === Number(device.member_user_id))?.display_name || t(messages, 'member'));
          return (
            <div key={device.id} className="adm-list-item" data-testid={`display-row-${device.id}`}>
              <div>
                <div className="adm-list-item-header">
                  <Monitor size={14} className="adm-list-item-icon" />
                  <span className="adm-list-item-role">{device.name}</span>
                  <span className="adm-list-item-status" style={{ color: status.color }}>
                    {status.label}
                  </span>
                </div>
                <div className="adm-list-item-meta">
                  {device.last_used_at
                    ? t(messages, 'display_last_used').replace('{when}', parseServerInstant(device.last_used_at)?.toLocaleString())
                    : t(messages, 'display_never_used')}
                  {' · '}{t(messages, 'display_created').replace('{when}', parseServerInstant(device.created_at)?.toLocaleDateString())}
                  {' · '}{t(messages, device.display_mode === 'eink' ? 'display_mode_eink' : 'display_mode_tablet')} · {everyLabel(device.refresh_interval_seconds || 60, messages)}
                  {' · '}<span data-testid={`display-scope-${device.id}`}>{scopeLabel}</span>
                </div>
                {!device.revoked_at && (
                  <div className="display-device-composer-shell">
                    <button
                      type="button"
                      className="btn-ghost display-config-toggle"
                      onClick={() => setExpandedDeviceId(expandedDeviceId === device.id ? null : device.id)}
                      data-testid={`display-config-toggle-${device.id}`}
                      aria-expanded={expandedDeviceId === device.id ? 'true' : 'false'}
                    >
                      {expandedDeviceId === device.id
                        ? t(messages, 'close')
                        : t(messages, 'display_show_composer')}
                    </button>
                    {expandedDeviceId === device.id ? (
                      <AdminDialog title={device.name} messages={messages} busy={busy} onClose={() => closeDevice(device.id)} actions={<><button className="fam-button" disabled={busy} onClick={requestClose}>{t(messages, 'cancel')}</button><button className="fam-button primary" disabled={busy} onClick={() => handleSaveDevice(device)} data-testid="display-save-config">{t(messages, 'save')}</button></>}>
                        <fieldset className="fam-display-fields" data-draft="" disabled={busy}><DisplayStageEditor draft={deviceDrafts[device.id] || draftFromDevice(device)} messages={messages} onChange={(next) => setDeviceDrafts((current) => ({ ...current, [device.id]: next }))} weatherPanel={editorWeatherPanel} timetables={timetables} /></fieldset>
                      </AdminDialog>
                    ) : (
                      <div className="display-device-compact-preview">
                        <StageSchematic layout={draftFromDevice(device).layout} messages={messages} />
                        {weatherMissing && usesWeatherCard(draftFromDevice(device).layout) && (
                          <p className="fam-weather-missing-badge" data-testid={`display-weather-missing-${device.id}`}>
                            {t(messages, 'display_weather_missing_badge')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              {!device.revoked_at && (
                <button
                  className="btn-ghost adm-revoke-btn"
                  onClick={() => handleRevoke(device)}
                  data-testid={`display-revoke-${device.id}`}
                >
                  <Trash2 size={14} /> {t(messages, 'display_revoke')}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {!demoMode && (
        <div className="adm-section-gap">
          <button
            className="btn-ghost"
            onClick={() => setShowCreate(true)}
            data-testid="display-create-toggle"
          >
            <Monitor size={14} /> {t(messages, 'display_create')}
          </button>
          {showCreate && (
            <AdminDialog
              title={created ? t(messages, 'display_link_created').replace('{name}', () => created.device.name) : t(messages, 'display_create_section_title')}
              messages={messages}
              busy={busy}
              guardInput={!created}
              onClose={created ? () => setConfirmClose(true) : closeCreate}
              actions={confirmClose ? (
                <>
                  <button type="button" ref={cancelCloseRef} aria-describedby="display-link-hint" className="fam-button" onClick={() => setConfirmClose(false)}>{t(messages, 'cancel')}</button>
                  <button type="button" className="fam-button danger" aria-describedby="display-link-hint" onClick={closeCreate} data-testid="display-created-confirm-close">{t(messages, 'display_hide_link')}</button>
                </>
              ) : created ? (
                <button type="button" className="fam-button" onClick={requestClose} data-testid="display-created-close">{t(messages, 'close')}</button>
              ) : (
                <>
                  <button className="fam-button" disabled={busy} onClick={requestClose}>{t(messages, 'cancel')}</button>
                  <button type="submit" form="admin-display-form" className="fam-button primary" disabled={busy} data-testid="display-create-submit">{t(messages, 'display_create')}</button>
                </>
              )}
            >
              {created ? (
                  <div ref={resultRef} tabIndex={-1} className="adm-form-grid" data-testid="display-created-banner">
                    <p id="display-link-hint">{t(messages, 'display_link_hint')}</p>
                    <p>{t(messages, 'display_link_share_hint')}</p>
                    <div className="adm-banner-row">
                      <code className="token-display" data-testid="display-created-url">{created.displayUrl}</code>
                      <button
                        type="button"
                        className="fam-button primary adm-banner-no-shrink"
                        onClick={handleCopyUrl}
                        data-testid="display-copy-url"
                      >
                        {copied
                          ? <><Check size={14} /> {t(messages, 'token_copied')}</>
                          : <><Copy size={14} /> {t(messages, 'token_copy')}</>}
                      </button>
                    </div>
                    {created.device?.display_mode !== 'eink' && (
                      <div className="display-pairing" data-testid="display-pairing">
                        <DisplayPairingQr value={created.displayUrl} label={t(messages, 'display_qr_hint')} />
                        <p className="display-pairing-hint">{t(messages, 'display_qr_hint')}</p>
                      </div>
                    )}
                    {created.imageUrl && (
                      <>
                        <p>{t(messages, 'display_image_url_hint')}</p>
                        <div className="adm-banner-row">
                          <code className="token-display" data-testid="display-created-image-url">{created.imageUrl}</code>
                        </div>
                      </>
                    )}
                  </div>
              ) : (
            <form id="admin-display-form" onSubmit={handleCreate}><fieldset className="fam-display-fields" disabled={busy}>
              <div className="settings-section adm-form-grid">
                <p>{t(messages, 'display_create_hint')}</p>
                <div className="form-field">
                  <label htmlFor="display-create-name">{t(messages, 'display_name_label')}</label>
                  <input
                    id="display-create-name"
                    className="form-input"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder={t(messages, 'display_name_placeholder')}
                    maxLength={120}
                    required
                    autoFocus
                    autoComplete="off"
                    data-testid="display-create-name"
                  />
                  <small className="invite-helper-text">{t(messages, 'display_name_helper')}</small>
                </div>
                <div className="form-field">
                  <label htmlFor="display-create-member">{t(messages, 'member')}</label>
                  <select
                    id="display-create-member"
                    className="form-input"
                    value={newMemberId}
                    onChange={(e) => setNewMemberId(e.target.value)}
                    data-testid="display-create-member"
                  >
                    <option value="">{t(messages, 'module.weekly_plan.filter_all_members')}</option>
                    {members.map((member) => (
                      <option key={member.user_id} value={String(member.user_id)}>
                        {member.display_name}
                      </option>
                    ))}
                  </select>
                </div>
                <DisplayStageEditor draft={newDraft} messages={messages} onChange={setNewDraft} weatherPanel={editorWeatherPanel} timetables={timetables} />
              </div>
              </fieldset>
            </form>
              )}
            </AdminDialog>
          )}
        </div>
      )}
    </div>
  );
}
