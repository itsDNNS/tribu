import { useEffect, useId, useState } from 'react';
import { Database, Rss, Download, Upload, ChevronUp, ChevronDown, Plus, Copy, Check, RefreshCw, Trash2, Pencil } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useToast } from '../../contexts/ToastContext';
import { copyTextToClipboard, downloadBlob, errorText } from '../../lib/helpers';
import { t } from '../../lib/i18n';
import * as api from '../../lib/api';
import CalendarColorPicker from '../calendar/CalendarColorPicker';
import { CalendarIconSelect } from '../calendar/CalendarHelpers';

export default function DataTab() {
  const { messages, familyId, loadContacts, loadDashboard, loadEvents } = useApp();
  const id = useId();
  const { error: toastError } = useToast();

  // Data management state
  const [showCalImport, setShowCalImport] = useState(false);
  const [icsText, setIcsText] = useState('');
  const [icsImport, setIcsImport] = useState({ name: '', color: '', icon: '' });
  const [calStatus, setCalStatus] = useState(null);
  const calErrors = calStatus?.errors ?? [];
  const [icsSubUrl, setIcsSubUrl] = useState('');
  const [icsSubName, setIcsSubName] = useState('');
  const [icsSubColor, setIcsSubColor] = useState('');
  const [icsSubMsg, setIcsSubMsg] = useState('');
  const [icsSubErrors, setIcsSubErrors] = useState([]);
  const [calendarSubscriptions, setCalendarSubscriptions] = useState([]);
  const [subscriptionBusy, setSubscriptionBusy] = useState(false);
  const [subscriptionsLoading, setSubscriptionsLoading] = useState(false);
  const [renameDraft, setRenameDraft] = useState(null);
  const [showContactsImport, setShowContactsImport] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [contactsMsg, setContactsMsg] = useState('');
  const [rowErrors, setRowErrors] = useState([]);

  // Subscription state
  const [subToken, setSubToken] = useState('');
  const [subCreating, setSubCreating] = useState(false);
  const [subCopiedCal, setSubCopiedCal] = useState(false);
  const [subCopiedContacts, setSubCopiedContacts] = useState(false);
  const [subShowHints, setSubShowHints] = useState(false);

  const subCalendarUrl = subToken ? `${window.location.origin}/api/calendar/events/feed.ics?family_id=${familyId}&token=${subToken}` : '';
  const subContactsUrl = subToken ? `${window.location.origin}/api/contacts/feed.vcf?family_id=${familyId}&token=${subToken}` : '';


  function formatCalendarCounts(key, created, updated, skipped) {
    return t(messages, key)
      .replace('{created}', created ?? 0)
      .replace('{updated}', updated ?? 0)
      .replace('{skipped}', skipped ?? 0);
  }

  function formatCalendarImportResult(created, updated, skipped) {
    return formatCalendarCounts('module.calendar.subscription_success', created, updated, skipped);
  }

  function formatSubscriptionCounts(subscription) {
    return formatCalendarCounts(
      'module.calendar.subscription_last_counts',
      subscription?.last_created, subscription?.last_updated, subscription?.last_skipped,
    );
  }

  function subscriptionStatusLabel(subscription) {
    const status = subscription?.last_sync_status || 'pending';
    return t(messages, `module.calendar.subscription_status_${status}`, status);
  }

  async function loadCalendarSubscriptions() {
    if (!familyId) return;
    setSubscriptionsLoading(true);
    const res = await api.apiGetCalendarSubscriptions(Number(familyId));
    setSubscriptionsLoading(false);
    if (res.ok) {
      setCalendarSubscriptions(res.data || []);
    } else {
      setIcsSubMsg(t(messages, 'module.calendar.subscription_loaded_error'));
    }
  }

  useEffect(() => {
    loadCalendarSubscriptions();
  }, [familyId]);

  async function handleCreateSubToken() {
    setSubCreating(true);
    const res = await api.apiCreateToken({
      name: `${t(messages, 'subscriptions')} (${new Date().toLocaleDateString()})`,
      scopes: ['calendar:read', 'contacts:read'],
    });
    setSubCreating(false);
    if (res.ok) {
      setSubToken(res.data.token);
    }
  }

  async function handleCopySubUrl(url, type) {
    if (!await copyTextToClipboard(url)) return;
    if (type === 'calendar') {
      setSubCopiedCal(true);
      setTimeout(() => setSubCopiedCal(false), 2000);
    } else {
      setSubCopiedContacts(true);
      setTimeout(() => setSubCopiedContacts(false), 2000);
    }
  }

  async function handleExportIcs() {
    try {
      const res = await api.apiExportCalendarIcs(familyId);
      if (!res.ok) return toastError(t(messages, 'module.calendar.export_error'));
      const blob = await res.blob();
      downloadBlob(blob, 'tribu-calendar.ics');
    } catch {
      toastError(t(messages, 'module.calendar.export_error'));
    }
  }

  function formatPreviewMessage(data) {
    return formatCalendarCounts(
      'module.calendar.preview_success',
      data?.would_create, data?.would_update, data?.would_skip,
    );
  }

  const icsImportOptions = () => ({
    source_name: icsImport.name.trim() || undefined,
    color: icsImport.color || undefined,
    icon: icsImport.icon || undefined,
  });

  async function handlePreviewImportIcs() {
    setCalStatus(null);
    const { ok, data } = await api.apiPreviewImportCalendarIcs(Number(familyId), icsText, icsImportOptions());
    if (!ok) {
      const detail = data?.detail ? `: ${data.detail}` : '';
      return setCalStatus({ ok: false, text: `${t(messages, 'module.calendar.preview_error')}${detail}` });
    }
    setCalStatus({ ok: true, text: formatPreviewMessage(data), errors: data?.errors });
  }

  async function handleImportIcs(e) {
    e.preventDefault();
    setCalStatus(null);
    const { ok, data } = await api.apiImportCalendarIcs(Number(familyId), icsText, icsImportOptions());
    if (!ok) return setCalStatus({ ok: false, text: t(messages, 'module.calendar.import_error') });
    setCalStatus({
      ok: true,
      text: formatCalendarImportResult(data?.created, data?.updated, data?.skipped),
      errors: data?.errors,
    });
    setIcsText('');
    setIcsImport({ name: '', color: '', icon: '' });
    await reloadCalendarData(false);
  }

  async function handlePreviewSubscribeIcs() {
    setIcsSubMsg('');
    setIcsSubErrors([]);
    const { ok, data } = await api.apiPreviewSubscribeCalendarIcs(Number(familyId), icsSubUrl, icsSubName);
    if (!ok) {
      const detail = data?.detail ? `: ${data.detail}` : '';
      return setIcsSubMsg(`${t(messages, 'module.calendar.preview_error')}${detail}`);
    }
    setIcsSubMsg(formatPreviewMessage(data));
    if (data.errors?.length) setIcsSubErrors(data.errors);
  }

  function setSubscriptionError(data) {
    const detail = data?.detail ? `: ${data.detail}` : '';
    setIcsSubMsg(`${t(messages, 'module.calendar.subscription_error')}${detail}`);
  }

  function applySubscriptionSyncResult(ok, data) {
    if (!ok) {
      setSubscriptionError(data);
      return false;
    }
    setIcsSubMsg(formatCalendarImportResult(data.last_created, data.last_updated, data.last_skipped));
    const latestErrors = data.sync_history?.[0]?.error_summary ? [{ index: 0, summary: data.name, error: data.sync_history[0].error_summary }] : [];
    if (latestErrors.length) setIcsSubErrors(latestErrors);
    return true;
  }

  function reloadCalendarData(includeSubscriptions = true) {
    return Promise.all([
      ...(includeSubscriptions ? [loadCalendarSubscriptions()] : []),
      loadEvents(),
      loadDashboard(),
    ]);
  }

  async function withSubscriptionBusy(fn) {
    if (subscriptionBusy) return;
    setSubscriptionBusy(true);
    setIcsSubMsg('');
    setIcsSubErrors([]);
    try {
      await fn();
    } catch {
      setSubscriptionError(null);
    } finally {
      setSubscriptionBusy(false);
    }
  }

  async function handleSubscribeIcs(e) {
    e.preventDefault();
    await withSubscriptionBusy(async () => {
      const { ok, data } = await api.apiCreateCalendarSubscription(
        Number(familyId), icsSubUrl, icsSubName, icsSubColor || undefined,
      );
      if (!applySubscriptionSyncResult(ok, data)) return;
      setIcsSubUrl('');
      setIcsSubName('');
      setIcsSubColor('');
      await reloadCalendarData();
    });
  }

  async function handleUpdateSubscription(subscription, patch) {
    if ('color' in patch && (subscription.color?.toLowerCase() || null) === patch.color) return;
    if ('name' in patch && (!patch.name || patch.name === subscription.name)) return;
    await withSubscriptionBusy(async () => {
      const { ok, data } = await api.apiUpdateCalendarSubscription(subscription.id, patch);
      if (!ok) return setSubscriptionError(data);
      setCalendarSubscriptions((list) => list.map((item) => (item.id === subscription.id ? { ...item, ...data } : item)));
      if ('name' in patch) setRenameDraft(null);
      await reloadCalendarData(false);
    });
  }

  function renderCalendarWarnings(errors, titleKey) {
    if (!errors.length) return null;
    return (
      <div className="set-data-warning">
        <strong>{t(messages, titleKey)}:</strong>
        <ul className="set-data-warning-list">
          {errors.map((err, i) => (
            <li key={i}>#{err.index} {err.summary ? `"${err.summary}"` : ''}: {err.error}</li>
          ))}
        </ul>
      </div>
    );
  }

  async function handleRefreshManagedSubscription(subscriptionId) {
    await withSubscriptionBusy(async () => {
      const { ok, data } = await api.apiRefreshCalendarSubscription(subscriptionId);
      if (!applySubscriptionSyncResult(ok, data)) return;
      await reloadCalendarData();
    });
  }

  async function handleDeleteManagedSubscription(subscriptionId) {
    await withSubscriptionBusy(async () => {
      const { ok, data } = await api.apiDeleteCalendarSubscription(subscriptionId);
      if (!ok) return setSubscriptionError(data);
      setIcsSubMsg(t(messages, 'module.calendar.subscription_deleted'));
      await reloadCalendarData();
    });
  }

  function handleIcsFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => setIcsText(ev.target.result);
    reader.readAsText(file);
  }

  async function handleExportCsv() {
    try {
      const res = await api.apiExportContactsCsv(familyId);
      if (!res.ok) return toastError(t(messages, 'module.contacts.export_error'));
      const blob = await res.blob();
      downloadBlob(blob, 'tribu-contacts.csv');
    } catch {
      toastError(t(messages, 'module.contacts.export_error'));
    }
  }

  function formatCsvRowError(err) {
    if (messages[`error.${err}`]) return messages[`error.${err}`];
    if (err === 'Missing full_name') return t(messages, 'module.contacts.import_missing_name');
    if (typeof err === 'string' && err.startsWith('Invalid email: ')) {
      const value = err.slice('Invalid email: '.length);
      return t(messages, 'module.contacts.import_invalid_email').replace('{email}', () => value);
    }
    return err;
  }

  async function handleImportCsv(e) {
    e.preventDefault();
    setRowErrors([]);
    setContactsMsg('');
    const { ok, data } = await api.apiImportContactsCsv(Number(familyId), csvText);
    if (!ok) return setContactsMsg(errorText(data?.detail, t(messages, 'module.contacts.import_error'), messages));
    setCsvText('');
    await Promise.all([loadContacts(), loadDashboard()]);
    // People already in Tribu are completed, not added twice.
    const merged = data.merged ? ` · ${t(messages, 'module.contacts.import_merged').replace('{count}', data.merged)}` : '';
    setContactsMsg(`${t(messages, 'module.contacts.import_success')} ${data.created}${merged}`);
    if (data.row_errors?.length) setRowErrors(data.row_errors);
  }

  return (
    <div className="settings-grid">
      {/* Data Management */}
      <div className="settings-section">
        <div className="settings-section-title"><Database size={16} /> {t(messages, 'data_management')}</div>
        <p className="set-data-section-desc">
          {t(messages, 'data_management_desc')}
        </p>

        {/* Calendar (ICS) */}
        <div className="set-data-block">
          <div className="set-data-sub-heading">
            {t(messages, 'calendar')} (ICS)
          </div>
          <div className="set-data-btn-row">
            <button className="btn-ghost" onClick={handleExportIcs}>
              <Download size={15} /> {t(messages, 'module.calendar.export')}
            </button>
            <button className="btn-ghost" onClick={() => setShowCalImport(!showCalImport)}>
              {showCalImport ? <ChevronUp size={15} /> : <Upload size={15} />}
              {showCalImport ? t(messages, 'module.calendar.close_import') : t(messages, 'module.calendar.import')}
            </button>
          </div>
          <div className="settings-subsection">
            <form onSubmit={handleSubscribeIcs} className="quick-add-form">
              <label className="set-data-form-hint" htmlFor={`${id}-ics-url`}>{t(messages, 'module.calendar.subscription_hint')}</label>
              <input
                id={`${id}-ics-url`}
                className="form-input"
                type="url"
                value={icsSubUrl}
                onChange={(e) => setIcsSubUrl(e.target.value)}
                placeholder={t(messages, 'module.calendar.subscription_url_placeholder')}
              />
              <input
                className="form-input"
                type="text"
                value={icsSubName}
                onChange={(e) => setIcsSubName(e.target.value)}
                placeholder={t(messages, 'module.calendar.subscription_name_placeholder')}
                aria-label={t(messages, 'module.calendar.subscription_name_placeholder')}
              />
              <div className="set-data-feed-color">
                <span className="set-data-form-hint">{t(messages, 'module.calendar.mockup.color')}</span>
                <CalendarColorPicker value={icsSubColor} onChange={setIcsSubColor} messages={messages} disabled={subscriptionBusy} />
              </div>
              <div className="set-data-btn-row">
                <button className="btn-ghost" type="button" disabled={subscriptionBusy || !icsSubUrl.trim()} onClick={handlePreviewSubscribeIcs}>
                  {t(messages, 'module.calendar.preview_subscription_submit')}
                </button>
                <button className="btn-primary" type="submit" disabled={subscriptionBusy || !icsSubUrl.trim()}>
                  {t(messages, 'module.calendar.subscription_create_submit')}
                </button>
              </div>
            </form>
            {icsSubMsg && (
              <p className="set-data-msg" style={{ color: icsSubErrors.length === 0 && !icsSubMsg.includes(t(messages, 'module.calendar.subscription_error')) ? 'var(--success)' : 'var(--danger)' }}>
                {icsSubMsg}
              </p>
            )}
            {renderCalendarWarnings(icsSubErrors, 'module.calendar.subscription_warnings')}
            <div className="settings-subsection">
              <div className="set-data-sub-heading">{t(messages, 'module.calendar.managed_subscriptions')}</div>
              {subscriptionsLoading && <p className="set-data-muted-info">...</p>}
              {!subscriptionsLoading && calendarSubscriptions.length === 0 && (
                <p className="set-data-muted-info">{t(messages, 'module.calendar.managed_subscriptions_empty')}</p>
              )}
              {calendarSubscriptions.map((subscription) => (
                <div key={subscription.id} className="set-data-block set-data-managed-feed">
                  {renameDraft?.id === subscription.id ? (
                    <form className="quick-add-form" onSubmit={(e) => { e.preventDefault(); handleUpdateSubscription(subscription, { name: renameDraft.name.trim() }); }}>
                      <input
                        className="form-input"
                        maxLength={200}
                        autoFocus
                        disabled={subscriptionBusy}
                        value={renameDraft.name}
                        onChange={(e) => setRenameDraft({ id: subscription.id, name: e.target.value })}
                        aria-label={t(messages, 'module.shopping.categories.new_name')}
                      />
                      <div className="set-data-btn-row">
                        <button
                          className="btn-primary set-data-no-shrink"
                          type="submit"
                          disabled={subscriptionBusy || !renameDraft.name.trim() || renameDraft.name.trim() === subscription.name}
                        >
                          {t(messages, 'save')}
                        </button>
                        <button className="btn-ghost set-data-no-shrink" type="button" disabled={subscriptionBusy} onClick={() => setRenameDraft(null)}>
                          {t(messages, 'cancel')}
                        </button>
                      </div>
                    </form>
                  ) : <strong>{subscription.name}</strong>}
                  <div className="set-data-managed-feed-url"><code>{subscription.source_url}</code></div>
                  <p className="set-data-muted-info">
                    {subscriptionStatusLabel(subscription)} · {formatSubscriptionCounts(subscription)}
                    {subscription.last_sync_error ? ` · ${subscription.last_sync_error}` : ''}
                  </p>
                  {subscription.sync_history?.length > 0 && (
                    <details>
                      <summary>{t(messages, 'module.calendar.subscription_history')}</summary>
                      <ul className="set-data-warning-list">
                        {subscription.sync_history.map((sync) => (
                          <li key={sync.id}>{sync.status}: {sync.created}/{sync.updated}/{sync.skipped}{sync.error_summary ? ` · ${sync.error_summary}` : ''}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <div className="set-data-feed-color">
                    <span className="set-data-form-hint">{t(messages, 'module.calendar.mockup.color')}</span>
                    <CalendarColorPicker
                      value={subscription.color || ''}
                      onChange={(nextColor) => handleUpdateSubscription(subscription, { color: nextColor || null })}
                      messages={messages}
                      disabled={subscriptionBusy}
                      label={`${subscription.name} ${t(messages, 'module.calendar.mockup.color')}`}
                    />
                  </div>
                  <div className="set-data-managed-feed-actions">
                    <button
                      className="btn-ghost set-data-no-shrink"
                      type="button"
                      disabled={subscriptionBusy || renameDraft?.id === subscription.id}
                      aria-label={t(messages, 'module.shopping.categories.rename').replace('{0}', () => subscription.name)}
                      onClick={() => setRenameDraft({ id: subscription.id, name: subscription.name })}
                    >
                      <Pencil size={14} />
                    </button>
                    <button className="btn-ghost set-data-no-shrink" type="button" disabled={subscriptionBusy} onClick={() => handleRefreshManagedSubscription(subscription.id)}>
                      <RefreshCw size={14} /> {t(messages, 'module.calendar.subscription_refresh')}
                    </button>
                    <button className="btn-ghost set-data-no-shrink" type="button" disabled={subscriptionBusy} onClick={() => handleDeleteManagedSubscription(subscription.id)}>
                      <Trash2 size={14} /> {t(messages, 'module.calendar.subscription_delete')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
          {showCalImport && (
            <div className="settings-subsection">
              {calStatus && (
                <p className="set-data-msg" style={{ color: calStatus.ok && calErrors.length === 0 ? 'var(--success)' : 'var(--danger)' }}>
                  {calStatus.text}
                </p>
              )}
              {renderCalendarWarnings(calErrors, 'module.calendar.import_warnings')}
              <form onSubmit={handleImportIcs} className="quick-add-form">
                <label className="set-data-form-hint" id={`${id}-ics-import`} htmlFor={`${id}-ics-file`}>{t(messages, 'module.calendar.import_hint')}</label>
                <input id={`${id}-ics-file`} type="file" accept=".ics" onChange={handleIcsFile} className="form-input set-data-file-input" />
                <textarea
                  aria-labelledby={`${id}-ics-import`}
                  className="form-input set-data-textarea-ics"
                  value={icsText}
                  onChange={(e) => setIcsText(e.target.value)}
                  placeholder={t(messages, 'module.calendar.import_placeholder')}
                />
                <input
                  className="form-input"
                  type="text"
                  maxLength={200}
                  value={icsImport.name}
                  onChange={(e) => setIcsImport((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder={`${t(messages, 'name')} (${t(messages, 'module.calendar.mockup.optional')})`}
                  aria-label={`${t(messages, 'name')} (${t(messages, 'module.calendar.mockup.optional')})`}
                />
                <div className="set-data-feed-color">
                  <span className="set-data-form-hint">{t(messages, 'module.calendar.mockup.color')}</span>
                  <CalendarColorPicker
                    value={icsImport.color}
                    onChange={(color) => setIcsImport((prev) => ({ ...prev, color }))}
                    messages={messages}
                    label={`${t(messages, 'module.calendar.import')} ${t(messages, 'module.calendar.mockup.color')}`}
                  />
                </div>
                <div className="set-data-feed-color">
                  <label className="set-data-form-hint" htmlFor={`${id}-ics-icon`}>
                    {t(messages, 'module.calendar.icon')}
                  </label>
                  <CalendarIconSelect
                    id={`${id}-ics-icon`}
                    className="form-input"
                    value={icsImport.icon}
                    onChange={(icon) => setIcsImport((prev) => ({ ...prev, icon }))}
                    messages={messages}
                  />
                </div>
                <div className="set-data-btn-row">
                  <button className="btn-ghost" type="button" disabled={!icsText.trim()} onClick={handlePreviewImportIcs}>
                    {t(messages, 'module.calendar.preview_import_submit')}
                  </button>
                  <button className="btn-primary" type="submit" disabled={!icsText.trim()}>
                    {t(messages, 'module.calendar.import_submit')}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        {/* Contacts (CSV) */}
        <div>
          <div className="set-data-sub-heading">
            {t(messages, 'contacts')} (CSV)
          </div>
          <div className="set-data-btn-row">
            <button className="btn-ghost" onClick={handleExportCsv}>
              <Download size={15} /> {t(messages, 'module.contacts.export')}
            </button>
            <button className="btn-ghost" onClick={() => setShowContactsImport(!showContactsImport)}>
              {showContactsImport ? <ChevronUp size={15} /> : <Upload size={15} />}
              {showContactsImport ? t(messages, 'module.contacts.close') : t(messages, 'module.contacts.import')}
            </button>
          </div>
          {showContactsImport && (
            <div className="settings-subsection">
              {contactsMsg && (
                <p className="set-data-msg" style={{ color: contactsMsg.includes(t(messages, 'module.contacts.import_success')) ? 'var(--success)' : 'var(--danger)' }}>
                  {contactsMsg}
                </p>
              )}
              {rowErrors.length > 0 && (
                <div className="set-data-warning">
                  <strong>{t(messages, 'module.contacts.import_warnings')}:</strong>
                  <ul className="set-data-warning-list">
                    {rowErrors.map((re, i) => {
                      const name = re.errors.includes('Missing full_name')
                        ? t(messages, 'module.contacts.import_empty_name')
                        : re.name;
                      return (
                        <li key={i}>
                          {t(messages, 'module.contacts.row')} {re.row} ({name}): {re.errors.map(formatCsvRowError).join(', ')}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              <form onSubmit={handleImportCsv} className="quick-add-form">
                <label className="set-data-form-hint" htmlFor={`${id}-csv`}>{t(messages, 'contacts_csv_hint')}</label>
                <textarea
                  id={`${id}-csv`}
                  className="form-input set-data-textarea-csv"
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder="full_name,email,phone,birthday_month,birthday_day,birthday_year"
                />
                <button className="btn-primary" type="submit" disabled={!csvText.trim()}>
                  {t(messages, 'contacts_import')}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Subscriptions */}
      <div className="settings-section">
        <div className="settings-section-title"><Rss size={16} /> {t(messages, 'subscriptions')}</div>
        <p className="set-data-section-desc">
          {t(messages, 'subscriptions_desc')}
        </p>

        {subToken ? (
          <div className="set-data-sub-grid">
            {[
              { type: 'calendar', labelKey: 'sub_calendar_feed', url: subCalendarUrl, copied: subCopiedCal },
              { type: 'contacts', labelKey: 'sub_contacts_feed', url: subContactsUrl, copied: subCopiedContacts },
            ].map(({ type, labelKey, url, copied }) => (
              <div key={type}>
                <label className="set-data-sub-heading--block">
                  {t(messages, labelKey)}
                </label>
                <div className="set-data-flex-row">
                  <code className="token-display set-data-flex-grow">{url}</code>
                  <button className="btn-ghost set-data-no-shrink" onClick={() => handleCopySubUrl(url, type)}>
                    {copied ? <><Check size={14} /> {t(messages, 'sub_copied')}</> : <><Copy size={14} /> {t(messages, 'sub_copy')}</>}
                  </button>
                </div>
              </div>
            ))}

            {/* Setup Hints */}
            <div>
              <button className="btn-ghost set-data-hints-btn" onClick={() => setSubShowHints(!subShowHints)}>
                {subShowHints ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                {t(messages, 'sub_setup_hints')}
              </button>
              {subShowHints && (
                <div className="settings-subsection set-data-hints-content">
                  <div>
                    <strong>{t(messages, 'sub_setup_android_title')}</strong>
                    <p className="set-data-hint-para">{t(messages, 'sub_setup_android')}</p>
                  </div>
                  <div>
                    <strong>{t(messages, 'sub_setup_ios_title')}</strong>
                    <p className="set-data-hint-para">{t(messages, 'sub_setup_ios')}</p>
                  </div>
                  <div>
                    <p className="set-data-hint-para--flush">{t(messages, 'sub_setup_contacts_hint')}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div>
            <p className="set-data-muted-info">
              {t(messages, 'sub_token_missing')}
            </p>
            <button className="btn-sm" onClick={handleCreateSubToken} disabled={subCreating}>
              <Plus size={14} /> {subCreating ? t(messages, 'sub_creating') : t(messages, 'sub_create_token')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
