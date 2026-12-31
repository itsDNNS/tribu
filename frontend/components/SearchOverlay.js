import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Calendar, CheckSquare, ShoppingCart, Users, Cake, Search, X } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { localeForLang } from '../lib/dates';
import { isImeComposing, parseDate } from '../lib/helpers';
import { t } from '../lib/i18n';
import { occurrenceStartOf } from '../lib/reminderMute';
import { handOff } from '../lib/viewHandoff';
import * as api from '../lib/api';
import ListPlaceholder from './ListPlaceholder';
import ModalDialog from './ModalDialog';

const MODULE_META = {
  calendar: { icon: Calendar, label: 'module.calendar.name', view: 'calendar' },
  tasks: { icon: CheckSquare, label: 'module.tasks.name', view: 'tasks' },
  shopping: { icon: ShoppingCart, label: 'module.shopping.name', view: 'shopping' },
  contacts: { icon: Users, label: 'module.contacts.name', view: 'contacts' },
  birthdays: { icon: Cake, label: 'module.birthdays.name', view: 'calendar' },
  recipes: { icon: BookOpen, label: 'module.recipes.name', view: 'recipes' },
};

function normalize(value) {
  return String(value || '').toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// One search (Tribu 2.0, R3): areas of the app and the family's content.
export default function SearchOverlay({ open, onClose, initialQuery = '', areas = [] }) {
  const { familyId, lang, messages, setActiveView, setPendingEventLink } = useApp();
  const locale = localeForLang(lang);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [status, setStatus] = useState('idle');
  const inputRef = useRef(null);
  const debounceRef = useRef(null);
  const reqIdRef = useRef(0);

  const search = useCallback((value, delay = false) => {
    const id = ++reqIdRef.current;
    clearTimeout(debounceRef.current);
    setQuery(value);
    setResults(null);
    setStatus('idle');
    if (value.trim().length < 2) return;

    async function run() {
      setStatus('loading');
      const response = await api.apiSearch(familyId, value).catch(() => null);
      if (id !== reqIdRef.current) return;
      if (!response?.ok || !response.data) return setStatus('failed');
      setResults(response.data);
      setStatus('idle');
    }
    if (delay) debounceRef.current = setTimeout(run, 300);
    else run();
  }, [familyId]);

  useEffect(() => {
    search(open ? initialQuery : '');
    return () => {
      clearTimeout(debounceRef.current);
      reqIdRef.current++;
    };
  }, [open, initialQuery, search]);

  const handleResultClick = (view, item = null, module = null) => {
    const at = module === 'calendar' && item ? occurrenceStartOf(item) : null;
    if (at && item.id) setPendingEventLink({ eventId: item.id, familyId, at });
    else {
      if (module === 'recipes' && item?.id) handOff('tribu_recipe_open', item.id);
      setActiveView(view);
    }
    onClose();
  };

  function moveFocus(event) {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || isImeComposing(event)
      || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    const items = [...event.currentTarget.querySelectorAll('.search-input, .search-result-item')];
    const index = items.indexOf(event.target);
    if (index < 0 || items.length === 1) return;
    event.preventDefault();
    items.at((index + (event.key === 'ArrowDown' ? 1 : -1)) % items.length).focus();
  }

  if (!open) return null;

  const needle = normalize(query.trim());
  const foundAreas = needle ? areas.filter((area) => normalize(area.label).includes(needle)) : [];
  const hasRecipesArea = areas.some((area) => area.key === 'recipes');
  const visibleGroups = results
    ? Object.entries(results).filter(([module, items]) => MODULE_META[module] && items.length && (module !== 'recipes' || hasRecipesArea))
    : [];
  const hasResults = visibleGroups.length > 0;
  const noResults = Boolean(results) && !hasResults && query.length >= 2 && foundAreas.length === 0;

  return (
    <ModalDialog className="ui-modal search-panel" aria-label={t(messages, 'search.placeholder')} onClose={onClose} guardInput={false} initialFocusRef={inputRef} onKeyDown={moveFocus}>
      <div className="search-header">
        <Search size={18} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
        <input
          ref={inputRef}
          className="search-input"
          type="text"
          placeholder={t(messages, 'search.placeholder')}
          value={query}
          onChange={(event) => search(event.target.value, true)}
          autoComplete="off"
          aria-label={t(messages, 'search.placeholder')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isImeComposing(e) && foundAreas.length === 1 && !hasResults) handleResultClick(foundAreas[0].key);
          }}
        />
        <button className="dialog-close" onClick={onClose} aria-label={t(messages, 'close')}>
          <X size={18} />
        </button>
      </div>

      <div className="search-results">
        {foundAreas.length > 0 && (
          <div className="search-group">
            <div className="search-group-header">
              <span>{t(messages, 'search.areas')}</span>
            </div>
            {foundAreas.map((area) => (
              <button key={`area-${area.key}`} className="search-result-item" onClick={() => handleResultClick(area.key)}>
                <area.icon size={16} aria-hidden="true" />
                <span>{area.label}</span>
              </button>
            ))}
          </div>
        )}

        {status === 'loading' && <div className="search-loading" role="status">{t(messages, 'search.searching')}</div>}

        {status === 'failed' && (
          <ListPlaceholder failed error="search.error" onRetry={() => search(query)} messages={messages} />
        )}

        {noResults && (
          <div className="search-empty" role="status">{t(messages, 'search.no_results').replace('{query}', query)}</div>
        )}

        {visibleGroups.map(([module, items]) => {
          const meta = MODULE_META[module];
          const Icon = meta.icon;
          return (
            <div key={module} className="search-group">
              <div className="search-group-header">
                <Icon size={14} />
                <span>{t(messages, meta.label)}</span>
              </div>
              {items.map((item) => (
                <button
                  key={`${module}-${item.id}`}
                  className="search-result-item"
                  onClick={() => handleResultClick(meta.view, item, module)}
                >
                  {(item.color || module === 'calendar') && <div className="search-dot" style={{ background: item.color }} />}
                  <span>{item.title || item.name || item.full_name || item.person_name}</span>
                  {module === 'calendar' && item.starts_at && (
                    <span className="search-result-meta">
                      {parseDate(item.starts_at)?.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })}
                    </span>
                  )}
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </ModalDialog>
  );
}
