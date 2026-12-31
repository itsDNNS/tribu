import { useCallback, useEffect, useMemo, useState } from 'react';
import { localeForLang } from '../lib/dates';
import { handOff } from '../lib/viewHandoff';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { CalendarDays, Pencil, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { useLoadStatus } from '../hooks/useLoadStatus';
import { t } from '../lib/i18n';
import { errorText, showFormError } from '../lib/helpers';
import { ConfirmDelete } from './ConfirmDialog';
import ListPlaceholder from './ListPlaceholder';
import {
  apiApplyHouseholdTemplate,
  apiCreateHouseholdTemplate,
  apiDeleteHouseholdTemplate,
  apiGetHouseholdTemplates,
  apiUpdateHouseholdTemplate,
} from '../lib/api';

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function emptyForm(familyId) {
  return {
    family_id: Number(familyId),
    name: '',
    description: '',
    task_items: [],
    shopping_items: [],
  };
}

function normalizeTemplate(template) {
  return {
    ...template,
    task_items: template.task_items || [],
    shopping_items: template.shopping_items || [],
    task_count: template.task_count ?? (template.task_items || []).length,
    shopping_count: template.shopping_count ?? (template.shopping_items || []).length,
  };
}

export default function TemplatesView() {
  const { familyId, messages, isChild, lang } = useApp();
  const [saving, save] = useSubmitLock(saveTemplate);
  const [applying, apply] = useSubmitLock(applyTemplate);
  const { loadTasks, loadShoppingLists, setActiveView, lang: language } = useApp();
  const [result, setResult] = useState(null);
  const [templates, setTemplates] = useState([]);
  const loadStatus = useLoadStatus(familyId && !isChild ? String(familyId) : null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [form, setForm] = useState(() => emptyForm(familyId));
  const [draftTask, setDraftTask] = useState({ title: '', days_offset: 0 });
  const [draftShopping, setDraftShopping] = useState({ name: '', spec: '' });
  const [targetDate, setTargetDate] = useState(todayIso());
  const [shoppingListName, setShoppingListName] = useState('');

  const loadTemplates = useCallback(async (refresh) => {
    if (!familyId || isChild) return;
    const finish = loadStatus.begin();
    setError('');
    const { ok, data } = await apiGetHouseholdTemplates(familyId, lang).catch(() => ({ ok: false }));
    const loaded = finish(Boolean(ok && Array.isArray(data)));
    if (loaded) setTemplates(data.map(normalizeTemplate));
    else if (loaded === false && refresh === true) setError(t(messages, 'module.templates.error'));
  }, [familyId, isChild, lang, loadStatus.begin, messages]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    setForm((prev) => ({ ...prev, family_id: Number(familyId) }));
  }, [familyId]);

  const builtInTemplates = useMemo(() => templates.filter((template) => template.is_builtin), [templates]);
  const customTemplates = useMemo(() => templates.filter((template) => !template.is_builtin), [templates]);

  function startCreate() {
    setEditingTemplate(null);
    setForm(emptyForm(familyId));
    setDraftTask({ title: '', days_offset: 0 });
    setDraftShopping({ name: '', spec: '' });
    setFormOpen(true);
  }

  function startEdit(template) {
    setEditingTemplate(template);
    setForm({
      family_id: Number(familyId),
      name: template.name,
      description: template.description || '',
      task_items: template.task_items || [],
      shopping_items: template.shopping_items || [],
    });
    setDraftTask({ title: '', days_offset: 0 });
    setDraftShopping({ name: '', spec: '' });
    setFormOpen(true);
  }

  function addTaskItem() {
    const title = draftTask.title.trim();
    if (!title) return;
    setForm((prev) => ({
      ...prev,
      task_items: [...prev.task_items, { title, description: '', priority: 'normal', days_offset: Number(draftTask.days_offset) || 0 }],
    }));
    setDraftTask({ title: '', days_offset: 0 });
  }

  function addShoppingItem() {
    const name = draftShopping.name.trim();
    if (!name) return;
    setForm((prev) => ({
      ...prev,
      shopping_items: [...prev.shopping_items, { name, spec: draftShopping.spec.trim() || null, category: null }],
    }));
    setDraftShopping({ name: '', spec: '' });
  }

  async function saveTemplate() {
    setResult(null);
    const payload = {
      ...form,
      family_id: Number(familyId),
      name: form.name.trim(),
      description: form.description.trim() || null,
    };
    if (!payload.name) return;
    setError('');
    setStatus('');
    const res = editingTemplate
      ? await apiUpdateHouseholdTemplate(editingTemplate.id, payload)
      : await apiCreateHouseholdTemplate(payload);
    if (res.ok) {
      setStatus(t(messages, 'module.templates.created'));
      setFormOpen(false);
      setEditingTemplate(null);
      await loadTemplates(true);
    } else {
      setError(errorText(res.data?.detail, t(messages, 'module.templates.error'), messages));
    }
  }

  const listName = (template) => shoppingListName.trim() || template.name.slice(0, 100);

  async function applyTemplate(template) {
    setResult({ id: template.id, pending: true });
    const payload = {
      target_date: targetDate,
      shopping_list_name: template.shopping_count ? listName(template) : undefined,
    };
    if (template.is_builtin) payload.family_id = Number(familyId);
    const res = await apiApplyHouseholdTemplate(template, payload, lang);
    if (res.ok) {
      setResult({ id: template.id, list: res.data?.shopping_list_id, name: payload.shopping_list_name });
      if (template.task_count) loadTasks?.();
      if (template.shopping_count) loadShoppingLists?.();
    } else {
      setResult({ id: template.id, failed: true });
    }
  }

  async function deleteTemplate() {
    const res = await apiDeleteHouseholdTemplate(deleting.id).catch(() => ({ ok: false }));
    setDeleting(null);
    if (res.ok) {
      setStatus(t(messages, 'module.templates.deleted'));
      await loadTemplates(true);
    } else {
      setError(t(messages, 'toast.delete_failed').replace('{name}', () => deleting.name));
    }
  }

  function renderTemplateCard(template) {
    const outcome = result?.id === template.id ? result : null;
    const startDate = targetDate && new Date(`${targetDate}T00:00:00`).toLocaleDateString(localeForLang(language));
    return (
      <article key={template.id} className="template-card">
        <div className="template-card-header">
          <div>
            <h3>{template.name}</h3>
            {template.description && <p>{template.description}</p>}
          </div>
        </div>
        <div className="template-preview-grid">
          <div>
            <h4>{t(messages, 'module.templates.tasks')}</h4>
            <ul>
              {(template.task_items || []).slice(0, 3).map((item, index) => <li key={`${template.id}-task-${index}`}>{item.title}</li>)}
            </ul>
          </div>
          <div>
            <h4>{t(messages, 'module.templates.shopping')}</h4>
            <ul>
              {(template.shopping_items || []).slice(0, 3).map((item, index) => <li key={`${template.id}-shop-${index}`}>{item.name}{item.spec ? ` · ${item.spec}` : ''}</li>)}
            </ul>
          </div>
        </div>
        <div className="template-summary">
          {template.task_count > 0 && <span>{t(messages, 'module.templates.tasks')} ({template.task_count}) · {t(messages, 'module.templates.target_date')} {startDate}</span>}
          {template.shopping_count > 0 && <span>{t(messages, 'module.shopping.new_list')} ({template.shopping_count}) · {listName(template)}</span>}
        </div>
        <div className="template-actions">
          <button className="btn-ghost small" disabled={applying || !targetDate} onClick={() => apply(template)} aria-label={`${t(messages, 'module.templates.apply')} ${template.name}`}>
            <Plus size={15} aria-hidden="true" /> {t(messages, 'module.templates.apply')}
          </button>
          {!template.is_builtin && (
            <>
              <button className="btn-ghost small" onClick={() => startEdit(template)} aria-label={`${t(messages, 'module.templates.edit')} ${template.name}`}>
                <Pencil size={15} aria-hidden="true" /> {t(messages, 'module.templates.edit')}
              </button>
              <button className="btn-ghost small danger" onClick={() => setDeleting(template)} aria-label={`${t(messages, 'module.templates.delete')} ${template.name}`}>
                <Trash2 size={15} aria-hidden="true" /> {t(messages, 'module.templates.delete')}
              </button>
            </>
          )}
        </div>
        <div className="template-result" role="status" ref={outcome && !outcome.pending ? showFormError : null}>
          {outcome && (outcome.pending ? t(messages, 'loading') : outcome.failed ? t(messages, 'module.templates.error') : (
            <>
              {t(messages, 'module.templates.applied')}
              {template.task_count > 0 && <button className="btn-link" onClick={() => setActiveView('tasks')}>{t(messages, 'module.templates.tasks')}</button>}
              {outcome.list && <button className="btn-link" onClick={() => {
                handOff('tribu_shopping_list', outcome.list);
                setActiveView('shopping');
              }}>{outcome.name}</button>}
            </>
          ))}
        </div>
      </article>
    );
  }

  if (isChild) {
    return (
      <div className="view-stack templates-view">
        <header className="list-header"><h1>{t(messages, 'module.templates.name')}</h1></header>
        <div className="empty-state glass">{t(messages, 'module.templates.adult_only')}</div>
      </div>
    );
  }

  return (
    <div className="view-stack templates-view">
      {deleting && <ConfirmDelete name={deleting.name} onConfirm={deleteTemplate} onCancel={() => setDeleting(null)} messages={messages} />}
      <header className="list-header">
        <h1>{t(messages, 'module.templates.name')}</h1>
        {!formOpen && (
          <button type="button" className="list-header-action" onClick={startCreate}>
            <Plus size={16} aria-hidden="true" /> {t(messages, 'module.templates.new')}
          </button>
        )}
      </header>

      {(status || error) && (
        <div ref={error ? showFormError : null} className={error ? 'status-banner error' : 'status-banner'} role={error ? 'alert' : 'status'}>
          {error || status}
        </div>
      )}

      {formOpen && (
        <form className="template-editor" aria-labelledby="template-heading" onSubmit={(event) => { event.preventDefault(); save(); }}>
          <h2 id="template-heading">{editingTemplate
            ? `${t(messages, 'module.templates.edit')} · ${editingTemplate.name}`
            : t(messages, 'module.templates.new')}</h2>
          <div className="template-editor-grid">
            <label>{t(messages, 'module.templates.name_label')}<input autoFocus className="form-input" value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} /></label>
            <label>{t(messages, 'module.templates.description_label')}<input className="form-input" value={form.description} onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))} /></label>
          </div>
          <div className="template-editor-grid">
            <div className="template-editor-section">
              <h3>{t(messages, 'module.templates.tasks')}</h3>
              <label>{t(messages, 'module.templates.task_title')}<input className="form-input" value={draftTask.title} onChange={(event) => setDraftTask((prev) => ({ ...prev, title: event.target.value }))} /></label>
              <label>{t(messages, 'module.templates.task_offset')}<input className="form-input" type="number" min="0" value={draftTask.days_offset} onChange={(event) => setDraftTask((prev) => ({ ...prev, days_offset: event.target.value }))} /></label>
              <button type="button" className="btn-ghost small" onClick={addTaskItem}>{t(messages, 'module.templates.add_task')}</button>
              <ul>{form.task_items.map((item, index) => <li key={`draft-task-${index}`}>{item.title}</li>)}</ul>
            </div>
            <div className="template-editor-section">
              <h3>{t(messages, 'module.templates.shopping')}</h3>
              <label>{t(messages, 'module.templates.shopping_name')}<input className="form-input" value={draftShopping.name} onChange={(event) => setDraftShopping((prev) => ({ ...prev, name: event.target.value }))} /></label>
              <label>{t(messages, 'module.templates.shopping_spec')}<input className="form-input" value={draftShopping.spec} onChange={(event) => setDraftShopping((prev) => ({ ...prev, spec: event.target.value }))} /></label>
              <button type="button" className="btn-ghost small" onClick={addShoppingItem}>{t(messages, 'module.templates.add_shopping')}</button>
              <ul>{form.shopping_items.map((item, index) => <li key={`draft-shopping-${index}`}>{item.name}{item.spec ? ` · ${item.spec}` : ''}</li>)}</ul>
            </div>
          </div>
          <div className="template-actions">
            <button className="btn-ghost" type="button" disabled={saving} onClick={() => setFormOpen(false)}>{t(messages, 'module.templates.cancel')}</button>
            <button className="btn-primary" type="submit" disabled={saving}>{t(messages, 'module.templates.save')}</button>
          </div>
        </form>
      )}

      <section className="templates-apply-panel" aria-label={t(messages, 'module.templates.apply_settings')}>
        <label>
          {t(messages, 'module.templates.target_date')}
          <span className="input-with-icon"><CalendarDays size={16} aria-hidden="true" /><input className="form-input" type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} /></span>
        </label>
        <label>
          {t(messages, 'module.templates.shopping_list_name')}
          <input className="form-input" maxLength={100} value={shoppingListName} onChange={(event) => setShoppingListName(event.target.value)} placeholder={t(messages, 'module.templates.shopping_list_placeholder')} />
        </label>
      </section>

      {loadStatus.missing ? (
        <ListPlaceholder failed={loadStatus.failed} onRetry={loadTemplates} messages={messages} />
      ) : (
        <>
          <section className="templates-section">
            <div className="section-title"><h2>{t(messages, 'module.templates.gallery')}</h2></div>
            <div className="templates-grid">{builtInTemplates.map(renderTemplateCard)}</div>
          </section>
          <section className="templates-section">
            <div className="section-title"><h2>{t(messages, 'module.templates.custom')}</h2></div>
            {customTemplates.length > 0 ? <div className="templates-grid">{customTemplates.map(renderTemplateCard)}</div> : <div className="empty-state template-empty">{t(messages, 'module.templates.empty')}</div>}
          </section>
        </>
      )}
    </div>
  );
}
