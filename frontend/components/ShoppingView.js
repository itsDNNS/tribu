import { useShoppingText } from "./shopping/useShoppingText";
import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Check, X, ShoppingCart, Search, Heart, Coffee, ShoppingBag, House, MoreVertical, Upload, ArrowRight, Grid2X2, List, SlidersHorizontal, CheckCircle, ChevronDown, BookOpen, Copy, Download } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { useShopping } from '../hooks/useShopping';
import { useShoppingListRefresh } from '../hooks/useShoppingListRefresh';
import { useCurrentMinute } from '../hooks/useCurrentMinute';
import { useToast } from '../contexts/ToastContext';
import { t, tc } from '../lib/i18n';
import { isNetworkFailure } from '../lib/offline';
import * as api from '../lib/api';
import MemberAvatar from './MemberAvatar';
import StoreSearchMenu from './StoreSearchMenu';
import { buildStoreSearchUrl } from '../lib/storeSearch';
import ShoppingDialog from './shopping/ShoppingDialog';
import { requestClose } from './ModalDialog';
import ProductEditor from './shopping/ProductEditor';
import ProductTile, { WaitingNote } from './shopping/ProductTile';
import OnceHint from './OnceHint';
import ListPlaceholder from './ListPlaceholder';
import { ShoppingTemplateForm, ShoppingTemplateCard } from './shopping/ShoppingTemplates';
import { CATEGORIES, GroceryArt, catalogFor, categoryLabel, fold, parseProduct, productKey, groupShoppingItems } from './shopping/catalog';
import CategoriesSheet from './shopping/CategoriesSheet';
import { isImeComposing } from '../lib/helpers';
// Stable, so it scrolls once when the message appears and not on every render.
const reveal = node => node?.scrollIntoView?.();
// The dock grows with text size and language; the page, focus and toasts keep clear of it.
const trackDockHeight = node => {
  if (typeof ResizeObserver === 'undefined') return undefined;
  const { style } = document.documentElement;
  const observer = new ResizeObserver(() => style.setProperty('--shop-dock-height', `${node.offsetHeight}px`));
  observer.observe(node);
  return () => {
    observer.disconnect();
    style.removeProperty('--shop-dock-height');
  };
};
const ICONS = {
  cart: ShoppingCart,
  heart: Heart,
  coffee: Coffee,
  bag: ShoppingBag,
  home: House
};
const DEFAULT_PREFS = {
  layout: 'list',
  doneOpen: false,
  favorites: ['milch', 'bananen', 'kaffee', 'mineralwasser', 'orangen', 'kase', 'brot', 'zahnpasta', 'avocado'],
  tab: 'favorites',
  favoriteNames: {}
};
function ListIcon({
  name = 'cart',
  ...props
}) {
  const Icon = ICONS[name] || ShoppingCart;
  return <Icon className="icon" {...props} />;
}
export default function ShoppingView(props) {
  const tr = useShoppingText();
  const {
    members = [],
    messages = {},
    isChild,
    isMobile,
    demoMode,
    familyId,
    me,
    lang,
    setActiveView,
    shoppingCategories = true,
    loadState = {},
    loadShoppingLists
  } = useApp();
  const sh = useShopping();
  const today = useCurrentMinute().toLocaleDateString('en-CA');
  const toast = useToast();
  const [prefs, setPrefs] = useState(DEFAULT_PREFS),
    // Today's "Start shopping" opens the list in shopping mode.
    [trip, setTrip] = useState(() => {
      try {
        const start = sessionStorage.getItem('tribu_shopping_trip') === '1';
        sessionStorage.removeItem('tribu_shopping_trip');
        return start;
      } catch {
        return false;
      }
    }),
    [urgent, setUrgent] = useState(false),
    [query, setQuery] = useState(''),
    [focused, setFocused] = useState(false),
    [suggestion, setSuggestion] = useState(-1),
    [category, setCategory] = useState('all'),
    [limit, setLimit] = useState(12),
    [modal, setModal] = useState(null),
    [draft, setDraft] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [recipes, setRecipes] = useState([]),
    [selectedRecipe, setSelectedRecipe] = useState(null),
    [storeItem, setStoreItem] = useState(null);
  // v2: compact rows became the default (Tribu 2.0); the layout saved
  // under the old key was usually never chosen on purpose, so it is dropped.
  const key = `tribu_shopping_ui_v2:${demoMode ? 'demo' : familyId}:${me?.id || 'user'}`;
  const legacyKey = `tribu_shopping_ui:${demoMode ? 'demo' : familyId}:${me?.id || 'user'}`;
  useEffect(() => {
    try {
      const stored = localStorage.getItem(key);
      let saved = JSON.parse(stored || '{}');
      if (stored === null) {
        saved = JSON.parse(localStorage.getItem(legacyKey) || '{}');
        delete saved.layout;
      }
      setPrefs({
        ...DEFAULT_PREFS,
        ...saved,
        favorites: Array.isArray(saved.favorites) ? saved.favorites : DEFAULT_PREFS.favorites
      });
    } catch {
      setPrefs(DEFAULT_PREFS);
    }
  }, [key, legacyKey]);
  const preference = patch => setPrefs(previous => {
    const next = {
      ...previous,
      ...patch
    };
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    return next;
  });
  const scope = useRef(null);
  // Where a dialog starts: the name to enter, or the safe choice of a question.
  const dialogFocusRef = useRef(null);
  if (!scope.current || scope.current.key !== key || scope.current.listId !== sh.activeListId) {
    scope.current = {key, listId:sh.activeListId};
  }
  const currentScope = scope.current;
  useEffect(() => () => { scope.current = null; }, []);
  useEffect(() => {
    setDraft(null);
    setStoreItem(null);
    setBusy(false);
    setModal(null);
    setUrgent(false);
    setQuery('');
    setError('');
  }, [sh.activeListId, key]);
  // Another family or account ends shopping mode; the first render keeps
  // a trip started from Today or a home screen shortcut.
  const tripKey = useRef(key);
  useEffect(() => {
    if (tripKey.current === key) return;
    tripKey.current = key;
    setTrip(false);
  }, [key]);
  // The family sees who is out shopping (Tribu 2.0, L4).
  const activeTab = useRef(null);
  useEffect(() => {
    const tab = activeTab.current;
    if (!tab || trip) return;
    const bar = tab.parentElement;
    if (bar.scrollWidth <= bar.clientWidth) return;
    const { left, right } = tab.getBoundingClientRect();
    const bounds = bar.getBoundingClientRect();
    const end = bounds.right - (parseFloat(getComputedStyle(bar).scrollPaddingRight) || 0);
    if (left < bounds.left || right > end) {
      bar.scrollLeft += left - bounds.left - 4;
    }
  }, [sh.activeListId, trip]);

  const tripListId = trip ? sh.activeListId : null;
  useEffect(() => {
    if (!tripListId || demoMode) return undefined;
    api.apiSetShoppingTrip(tripListId, true);
    return () => { api.apiSetShoppingTrip(tripListId, false); };
  }, [tripListId, demoMode]);
  const listReady = Boolean(sh.activeListId) || !(sh.shoppingLists?.length);
  useShoppingListRefresh(!demoMode && familyId && listReady ? sh.loadShoppingLists : null);
  // The shopping mode keeps the screen on, where the browser allows it.
  useEffect(() => {
    if (!trip || !navigator.wakeLock?.request) return undefined;
    let lock = null;
    let released = false;
    const acquire = () => navigator.wakeLock.request('screen').then(sentinel => {
      if (released) sentinel.release();
      else lock = sentinel;
    }).catch(() => {});
    acquire();
    const onVisible = () => { if (document.visibilityState === 'visible' && !released) acquire(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      released = true;
      document.removeEventListener('visibilitychange', onVisible);
      lock?.release().catch(() => {});
    };
  }, [trip]);
  useEffect(() => {
    let cancelled = false;
    setRecipes([]);
    setSelectedRecipe(null);
    if (demoMode || !familyId) return;
    Promise.all([api.apiListRecipes(familyId), api.apiListMealPlans(familyId, today, today)]).then(([r, m]) => {
      if (cancelled) return;
      const all = Array.isArray(r.data) ? r.data : r.data?.items || [];
      setRecipes(all);
      const plans = Array.isArray(m.data) ? m.data : m.data?.items || [];
      setSelectedRecipe(all.find(recipe => plans.some(plan => fold(plan.meal_name) === fold(recipe.title))) || null);
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [familyId, demoMode, today]);
  const open = sh.uncheckedItems || [],
    done = sh.checkedItems || [],
    items = sh.items || [],
    list = sh.activeList;
  // Someone else out shopping with this list right now.
  const otherShopper = list?.shopper && Number(list.shopper.user_id) !== Number(me?.user_id)
    ? list.shopper.display_name?.split(' ')[0] || list.shopper.display_name
    : null;
  // Phones show the list itself, without the board's head; shopping mode keeps it.
  const compact = isMobile && !trip;
  const loading = sh.shoppingLists.length ? sh.itemsState : loadState.shoppingLists;
  const missing = loading === 'loading' || loading === 'failed';
  // Without recipes the button only opens the recipes page, which needs no list.
  const recipesLocked = loading === 'loading' || (missing && recipes.length > 0);
  const noList = !list && !missing;
  const urgentCount = open.filter(i => i.priority === 'urgent').length;
  const pct = open.length + done.length ? Math.round(done.length / (open.length + done.length) * 100) : 0;
  const shown = urgent ? open.filter(i => i.priority === 'urgent') : open;
  // Without categories (#512) the list is one flat section.
  const groups = shoppingCategories ? groupShoppingItems(shown, list?.category_order || []).map(g => ({ ...g, label: categoryLabel(g.label, tr) })) : shown.length ? [{ key: 'all', label: list?.name || '', items: shown, flat: true }] : [];
  const products = useMemo(() => {
    const all = catalogFor(lang);
    const seen = new Set(all.map(p => productKey(p.name)));
    for (const item of items) {
      if (!seen.has(productKey(item.name))) {
        all.push({
          id: `custom-${item.id}`,
          name: item.name,
          category: item.category
        });
        seen.add(productKey(item.name));
      }
    }
    for (const [id, name] of Object.entries(prefs.favoriteNames || {})) {
      if (prefs.favorites.includes(id) && typeof name === 'string' && !seen.has(productKey(name))) {
        all.push({id:`favorite-${id}`, name});
        seen.add(productKey(name));
      }
    }
    return all;
  }, [items, prefs.favorites, prefs.favoriteNames, lang]);
  const parsed = useMemo(() => parseProduct(query, lang), [query, lang]);
  const suggestions = query.trim() ? products.filter(p => fold(p.name).includes(fold(parsed.name)) || fold(p.aliases).includes(fold(parsed.name))).slice(0, 7) : [];
  const stores = (sh.storeLinks || []).filter(link => buildStoreSearchUrl(link.url_template, 'x'));
  const recent = [...items.filter(i => i.checked)].sort((a, b) => String(b.checked_at || '').localeCompare(String(a.checked_at || ''))).filter((item, index, array) => array.findIndex(p => fold(p.name) === fold(item.name)) === index);
  const available = prefs.tab === 'favorites' ? products.filter(p => prefs.favorites.includes(productKey(p.name))) : prefs.tab === 'recent' ? recent : products.filter(p => !shoppingCategories || category === 'all' || p.category === category);
  const close = () => {
    setModal(null);
    setDraft(null);
    setError('');
  };
  const show = (name, value) => {
    setError('');
    setModal(name);
    setDraft(value);
  };
  const favorite = name => {
    const id = productKey(name);
    if (!id) return;
    const favoriteNames = {...prefs.favoriteNames};
    if (prefs.favorites.includes(id)) delete favoriteNames[id];
    else favoriteNames[id] = name;
    preference({
      favorites: prefs.favorites.includes(id) ? prefs.favorites.filter(p => p !== id) : [...prefs.favorites, id],
      favoriteNames,
    });
  };
  const edit = item => show('product', item);
  async function run(action, after = close) {
    if (busy || scope.current !== currentScope) return;
    setBusy(true);
    setError('');
    try {
      const ok = await action();
      if (scope.current !== currentScope) return;
      if (ok !== false) after();else setError(tr("module.shopping.visual.das_hat_nicht_geklappt_bitte_erneut_versuchen"));
    } catch (error) {
      if (scope.current !== currentScope) return;
      setError(isNetworkFailure(error) ? t(messages, 'error.NO_CONNECTION') : tr("module.shopping.visual.das_hat_nicht_geklappt_bitte_erneut_versuchen"));
    } finally {
      if (scope.current === currentScope) setBusy(false);
    }
  }
  async function add(product, fromSearch = false) {
    if (isChild || !list || busy || !product.name.trim()) return;
    if (product.invalid || (fromSearch && parsed.invalid)) {setError(tr("module.shopping.visual.invalid_quantity"));return;}
    const existing = open.find(i => productKey(i.name) === productKey(product.name));
    if (existing && !fromSearch) {
      edit(existing);
      return;
    }
    const payload = {
      name: product.name,
      spec: product.spec || `${product.qty || 1}${product.unit ? ' ' + product.unit : ''}`,
      category: product.category || 'Sonstiges',
      ...(product.notes ? {
        notes: product.notes
      } : {}),
      ...(product.photo ? {
        photo: product.photo
      } : {}),
      ...(product.priority ? {
        priority: product.priority
      } : {})
    };
    await run(() => product.checked && !fromSearch ? sh.restoreItem(product.id) : sh.addProduct(payload), () => {
      setQuery('');
      setFocused(false);
      setSuggestion(-1);
      toast.success(tr("module.shopping.visual.0_ist_auf_eurer_liste", [product.name]), null, 'shopping.added');
    });
  }
  const canRemove = !isChild && !trip;
  const views = [['tiles', tr("module.shopping.visual.kachelansicht"), Grid2X2], ['list', tr("module.shopping.visual.listenansicht"), List]];
  const viewToggle = <div className="shop-view-toggle" role="group" aria-label={tr("module.shopping.visual.darstellung")}>{views.filter(([name]) => !compact || name !== prefs.layout).map(([name, label, Icon]) => <button key={compact ? 'switch' : name} className={prefs.layout === name ? 'active' : ''} aria-label={label} aria-pressed={compact ? undefined : prefs.layout === name} onClick={() => preference({
      layout: name
    })}><Icon className="icon sm" /></button>)}</div>;
  const progress = <><span className="shop-progress-track" role="progressbar" aria-label={tr("module.shopping.visual.einkaufsfortschritt")} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{
      width: `${pct}%`
    }} /></span>{done.length} {tr("module.shopping.visual.von")} {open.length + done.length} {tr("module.shopping.visual.im_korb")}</>;
  const swipeHint = canRemove && !missing && groups.length > 0 && prefs.layout === 'list' && <OnceHint id="shopping_swipe" text={tr('module.hints.shopping_swipe')} touchOnly />;
  const layout = prefs.layout === 'list' ? 'shop-line-list' : 'shop-tile-grid';
  const tiles = entries => <div className={layout}>{entries.map(item => <ProductTile key={item.id} item={item} pending={sh.pendingItemIds?.has(item.id)} waiting={sh.waitingItemIds?.has(item.id)} onToggle={sh.toggleItem} onEdit={isChild ? null : edit} onRemove={canRemove ? item => sh.deleteItem(item.id) : null} swipe={prefs.layout === 'list'} />)}</div>;
  function discovery() {
    return <>
 <div className="shop-discovery-tabs" role="group" aria-label={tr("module.shopping.visual.artikel_entdecken")}>{[['favorites', tr("module.shopping.visual.favoriten")], ['catalog', tr("module.shopping.visual.katalog")], ['recent', tr("module.shopping.visual.zuletzt")]].map(([tab, label]) => <button key={tab} className={prefs.tab === tab ? 'active' : ''} aria-pressed={prefs.tab === tab} onClick={() => {
          preference({
            tab
          });
          setLimit(12);
        }}>{label}</button>)}</div>
 {prefs.tab === 'catalog' && shoppingCategories && <select className="shop-catalog-filter" aria-label={tr("module.shopping.visual.artikelkategorie")} value={category} onChange={e => {
        setCategory(e.target.value);
        setLimit(12);
      }}><option value="all">{tr("module.shopping.visual.alle_kategorien")} {products.length} {tr("module.shopping.visual.artikel")}</option>{[...new Set([...CATEGORIES, ...products.map(p => p.category).filter(Boolean)])].map(c => <option key={c} value={c}>{categoryLabel(c, tr)}</option>)}</select>}
 <div className="shop-catalog-grid">{available.slice(0, limit).map(product => {
          const on = open.some(i => productKey(i.name) === productKey(product.name));
          return <button key={product.id} className={`shop-catalog-item ${on ? 'on-list' : ''}`} disabled={busy || !list || isChild} onClick={() => add(product)} aria-label={`${product.name}${on ? tr("module.shopping.visual.bereits_auf_der_liste") : tr("module.shopping.visual.hinzufugen")}`}><span className="catalog-mark">{on ? <Check size={12} /> : '+'}</span><GroceryArt name={product.name} art={product.art} /><span className="catalog-name">{product.name}</span>{on && <small>{tr("module.shopping.visual.auf_der_liste")}</small>}</button>;
        })}</div>
 {!available.length && <div className="shop-catalog-empty">{prefs.tab === 'favorites' ? tr("module.shopping.visual.markiert_lieblingsartikel_uber_das_herz_in_den_artikeld") : prefs.tab === 'recent' ? tr("module.shopping.visual.gekaufte_artikel_erscheinen_hier_zum_schnellen_wiederve") : tr("module.shopping.visual.in_dieser_kategorie_gibt_es_noch_keine_artikel")}</div>}
 {available.length > limit && <button className="shop-catalog-more" onClick={() => setLimit(limit + 12)}>{tr("module.shopping.visual.weitere")} {Math.min(12, available.length - limit)} {tr("module.shopping.visual.anzeigen")}</button>}
 <div className="shop-catalog-bottom"><span>{prefs.tab === 'favorites' ? tr("module.shopping.visual.eure_gespeicherten_lieblingsartikel") : prefs.tab === 'recent' ? tr("module.shopping.visual.wiederverwenden_statt_neu_schreiben") : tr("module.shopping.visual.0_artikel_im_katalog", [available.length])}</span>{!isChild && <button disabled={!list} onClick={() => edit({})}>{tr("module.shopping.visual.eigener_artikel")} <Plus className="icon xs" /></button>}</div></>;
  }
  function openCategories() {
    show('categories', [...new Set([...(list?.category_order || []), ...groupShoppingItems(open, list?.category_order || []).map(g => g.label), ...CATEGORIES])]);
  }
  const snapshot = () => `${list?.name || tr("module.shopping.visual.einkauf")}\n\n${(shoppingCategories ? groupShoppingItems(open, list?.category_order) : [{ label: '', items: open }]).map(g => `${g.label ? categoryLabel(g.label, tr) + '\n' : ''}${g.items.map(i => `☐ ${i.name} · ${i.spec || '1'}${i.notes ? ' · ' + i.notes : ''}${i.priority === 'urgent' ? ' · ' + tr('module.shopping.visual.dringend') : ''}`).join('\n')}`).join('\n\n')}`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([snapshot()], {
      type: 'text/plain;charset=utf-8'
    }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(list?.name || tr("module.shopping.visual.einkauf")).replace(/[^\p{L}\p{N} _-]/gu, '')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const copy = () => run(async () => {
    await navigator.clipboard.writeText(snapshot());
    toast.success(tr("module.shopping.visual.liste_kopiert"));
  }, () => {});
  const chooseRecipe = recipe => show('recipe', {
    recipe,
    selected: (recipe.ingredients || []).filter(i => !items.some(p => !p.archived && productKey(p.name) === productKey(i.name))).map(i => i.name),
    list_id: sh.activeListId
  });
  return <div className={`shopping-page dashboard-today-page shop-page ${trip ? 'shopping-trip' : ''}${compact ? 'shop-compact' : ''}`}>
 {trip && <div className="shop-trip-banner"><div className="shop-trip-copy"><span className="badge-icon"><ShoppingCart size={21} /></span><div><h1>{tr("module.shopping.visual.einkaufsmodus")}</h1>{list && !missing && <small>{list.name} · {open.length ? tc(messages, "module.shopping.visual.0_artikel_fehlen_noch", open.length) : tr("module.shopping.visual.alles_im_korb")}</small>}</div></div><button className="btn soft" onClick={() => setTrip(false)}><X className="icon sm" />{tr("module.shopping.visual.beenden")}</button></div>}
 {!trip && <header className={`list-header shop-list-header${compact ? ' sr-only' : ''}`}><h1>{t(messages, 'module.shopping.name')}</h1></header>}
 {(!isChild || !noList) && <nav className="shop-listbar" aria-label={tr("module.shopping.visual.einkaufslisten")}>{sh.shoppingLists.map(l => <button key={l.id} ref={l.id === sh.activeListId ? activeTab : null} className={`shop-list-tab ${l.id === sh.activeListId ? 'active' : ''}`} aria-pressed={l.id === sh.activeListId} onClick={() => sh.setActiveListId(l.id)}><ListIcon name={l.icon} />{l.name}<span className="shop-list-count">{l.id === sh.activeListId && !missing ? open.length : Math.max(0, (l.item_count || 0) - (l.checked_count || 0))}</span></button>)}{!isChild && !(loadState.shoppingLists === 'loading' && !sh.shoppingLists.length) && <button className={noList ? 'btn primary' : 'shop-list-new'} aria-label={tr("module.shopping.visual.neue_einkaufsliste")} onClick={() => {
        sh.setNewListName('');
        show('new-list');
      }}><Plus className="icon sm" />{tr("module.shopping.visual.neue_liste")}</button>}{!noList && (compact ? viewToggle : <div className="shop-list-extra"><button className="btn small shop-copy-button" disabled={!list || missing} onClick={() => show('share')}><Upload className="icon sm" />{tr("module.shopping.visual.liste_weitergeben")}</button><button className="btn primary small shop-mode-button" disabled={!list || missing} onClick={() => setTrip(true)}><ShoppingCart className="icon sm" />{tr("module.shopping.visual.einkaufen")}</button><button className="icon-button bare" disabled={!list} aria-label={tr("module.shopping.visual.listenoptionen")} onClick={() => show('list-menu')}><MoreVertical className="icon sm" /></button></div>)}</nav>}
 {!isChild && !noList && <div className="shop-addbar"><form className="shop-add-form" onSubmit={e => {
        e.preventDefault();
        add(parsed, true);
      }}><Search className="icon sm" /><input ref={sh.itemInputRef} value={query} maxLength={180} disabled={!list || busy} onChange={e => {
          setQuery(e.target.value);
          setSuggestion(-1);
          setFocused(true);
        }} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onKeyDown={e => {
          if (isImeComposing(e)) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSuggestion(i => Math.min(i + 1, suggestions.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSuggestion(i => Math.max(0, i - 1));
          } else if (e.key === 'Escape') {
            setFocused(false);
            setSuggestion(-1);
          } else if (e.key === 'Enter' && suggestion >= 0 && suggestions[suggestion]) {
            e.preventDefault();
            add({
              ...suggestions[suggestion],
              ...(parsed.explicit ? {
                spec: parsed.spec
              } : {})
            }, true);
          }
        }} placeholder={tr("module.shopping.visual.was_fehlt_noch_zum_beispiel_2_kg_apfel")} autoComplete="off" role="combobox" aria-label={tr("module.shopping.visual.artikel_suchen_oder_mit_menge_hinzufugen")} aria-expanded={focused && suggestions.length > 0} aria-controls="shop-search-results" aria-autocomplete="list" aria-activedescendant={focused && suggestion >= 0 ? `shop-suggestion-${suggestion}` : undefined} /><span className="shop-enter" aria-hidden="true">↵</span><button className="btn" type="submit" aria-label={tr("module.shopping.visual.artikel_hinzufugen")} disabled={!list || busy}><Plus className="icon sm" /><span className="shop-add-word">{tr("module.shopping.visual.hinzufugen_45")}</span></button></form>
 {focused && suggestions.length > 0 && <div className="shop-autocomplete" id="shop-search-results" role="listbox" aria-label={tr("module.shopping.visual.artikelvorschlage")}>{suggestions.map((p, i) => <button key={p.id} id={`shop-suggestion-${i}`} className="shop-search-result" role="option" aria-selected={suggestion === i} onMouseDown={e => e.preventDefault()} onClick={() => add({
          ...p,
          ...(parsed.explicit ? {
            spec: parsed.spec
          } : {})
        }, true)}><GroceryArt name={p.name} art={p.art} /><span className="grow">{p.name}{shoppingCategories && p.category && <small>{categoryLabel(p.category, tr)}</small>}</span><Plus size={15} /></button>)}</div>}</div>}
 {error && !modal && <p className="shop-error" role="alert">{error}</p>}
 <div className="shop-layout"><div className="shop-main"><section className="panel shop-board">{!compact && !noList && <div className="shop-board-head">{!trip && <div className="shop-board-name"><ListIcon name={list?.icon} /><h3>{list?.name || tr("module.shopping.visual.eure_einkaufslisten")}</h3></div>}<div className="shop-board-tools">{!isChild && <button className="shop-sort shop-catalog-mobile" aria-label={tr("module.shopping.visual.artikelkatalog_offnen")} onClick={() => show('catalog')}><Plus className="icon sm" /></button>}{!isChild && <button className="shop-sort" disabled={!list || missing} onClick={openCategories}><SlidersHorizontal className="icon sm" /><span>{tr("module.shopping.categories.title")}</span></button>}{viewToggle}</div></div>}
 {otherShopper && <p className="shop-shopper" role="status"><ShoppingCart className="icon sm" aria-hidden="true" />{t(messages, 'module.shopping.shopper_now').replace('{name}', otherShopper)}</p>}
 {list && !missing && (!compact || urgentCount > 0) && <div className="shop-board-status">{!compact && !trip && <span className="shop-open-count"><span className="shop-open-dot" /><strong>{open.length}</strong> {tr("module.shopping.visual.noch_besorgen")}</span>}{urgentCount > 0 && <button className={`shop-priority-filter ${urgent ? 'active' : ''}`} aria-pressed={urgent} onClick={() => setUrgent(!urgent)}>{tr("module.shopping.visual.dringend")} {urgentCount}</button>}{!compact && <span className="shop-board-progress">{progress}</span>}</div>}
 {!compact && swipeHint}{missing ? <ListPlaceholder failed={loading === 'failed'} onRetry={sh.shoppingLists.length ? sh.reloadItems : () => loadShoppingLists()} messages={messages} /> : groups.length ? <div className="shop-sections">{groups.map(group => <section key={group.key} className={`shop-section ${group.items.length <= 2 && prefs.layout === 'tiles' && !group.flat ? 'shop-section-half' : ''}`} aria-label={group.label}>{!group.flat && <h4 className={`shop-category-title${compact && prefs.layout === 'list' ? ' sr-only' : ''}`}><GroceryArt name={group.items[0].name} />{group.label}<span className="category-count">{group.items.length}</span></h4>}{tiles(group.items)}</section>)}</div> : <div className="shop-empty"><ShoppingCart className="icon" /><h4>{!list ? tr("module.shopping.visual.platz_fur_eure_einkaufslisten") : urgent ? tr("module.shopping.visual.nichts_dringendes_mehr") : done.length ? tr("module.shopping.visual.alles_im_korb_gut_gemacht") : tr("module.shopping.visual.platz_fur_eure_lieblingsdinge")}</h4>{!isChild && <p>{list ? tr("module.shopping.visual.fugt_artikel_uber_die_suche_hinzu_oder_tippt_im_katalog") : tr("module.shopping.visual.legt_eure_erste_liste_an_und_sammelt_gemeinsam_was_fehl")}</p>}{list && (urgent || !isChild) && <button className="btn small soft" onClick={() => urgent ? setUrgent(false) : show('catalog')}><Plus className="icon sm" />{urgent ? tr("module.shopping.visual.alle_artikel_anzeigen") : tr("module.shopping.visual.artikel_auswahlen")}</button>}</div>}
 {!missing && done.length > 0 && <details className="shop-done" open={prefs.doneOpen} onToggle={e => {
            if (e.currentTarget.open !== prefs.doneOpen) preference({
              doneOpen: e.currentTarget.open
            });
          }}><summary>{compact ? progress : <><CheckCircle className="icon sm" /><strong>{tr("module.shopping.visual.schon_im_korb")}</strong><span>· {done.length}</span></>}{!prefs.doneOpen && done.some(item => sh.waitingItemIds?.has(item.id)) && <WaitingNote />}<ChevronDown className="icon sm" /></summary>{tiles(done)}<div className="shop-done-info"><span>{tr("module.shopping.visual.ein_tipp_setzt_einen_artikel_wieder_auf_die_liste")}</span>{!isChild && <button onClick={() => show('complete')}>{tr("module.shopping.visual.einkauf_abschlie_en")}</button>}</div></details>}
 {!missing && compact && !done.length && open.length > 0 && <div className="shop-basket-row">{progress}</div>}
 </section>{compact && swipeHint}</div>
 {!isChild && !noList && <aside className="shop-rail" aria-label={tr("module.shopping.visual.artikelkatalog_und_essensplan")}><section className="panel shop-catalog-panel"><div className="shop-catalog-heading"><Plus className="icon sm" /><h3>{tr("module.shopping.visual.schnell_hinzufugen")}</h3></div>{discovery()}</section>
 <section className="panel shop-recipe-card"><div className="eyebrow">{selectedRecipe ? tr("module.shopping.visual.aus_eurem_essensplan") : tr("module.shopping.visual.aus_euren_rezepten")}</div>{selectedRecipe ? <><div className="shop-recipe-content">{/nudel|pasta/i.test(selectedRecipe.title) ? <img className="meal-photo" src="/illustrations/meal-lunch.jpg" alt="" /> : <span className="shop-recipe-art"><BookOpen size={28} /></span>}<div><h3>{selectedRecipe.title}</h3><p>{selectedRecipe.servings} {tr("module.shopping.visual.portionen")}</p></div></div><button className="btn" disabled={missing} onClick={() => chooseRecipe(selectedRecipe)}><BookOpen className="icon sm" />{tr("module.shopping.visual.zutaten_auswahlen")}<ArrowRight className="icon xs" /></button></> : <><p>{tr("module.shopping.visual.was_kommt_bei_euch_auf_den_tisch")}</p><button className="btn" disabled={recipesLocked} onClick={() => recipes.length ? show('recipes') : setActiveView('recipes')}><BookOpen className="icon sm" />{tr("module.shopping.visual.rezepte_auswahlen")}<ArrowRight className="icon xs" /></button></>}</section>
</aside>}</div>
 {compact && !noList && <div ref={trackDockHeight} className="shop-mobile-dock">{!isChild && <button className="btn" onClick={() => show('catalog')}><BookOpen className="icon sm" />{tr("module.shopping.visual.katalog")}</button>}<button className="btn primary shop-mode-button" disabled={!list || missing} onClick={() => setTrip(true)}><ShoppingCart className="icon sm" />{tr("module.shopping.visual.einkaufen")}</button><button className="btn shop-dock-more" aria-label={tr("module.shopping.visual.listenoptionen")} disabled={!list} onClick={() => show('list-menu')}><MoreVertical className="icon sm" /></button></div>}
 {modal === 'product' && <ProductEditor showCategory={shoppingCategories} item={draft} lists={sh.shoppingLists} activeListId={sh.activeListId} categories={sh.categories || []} onClose={close} favorites={prefs.favorites} onStoreSearch={stores.length ? () => {
      setStoreItem(draft);
      close();
    } : undefined} onFavorite={favorite} onSave={payload => draft.id ? sh.editItem(draft.id, payload) : sh.addProduct(payload)} onDelete={() => { close(); sh.deleteItem(draft.id); }} />}
 {modal && modal !== 'product' && (list || ['new-list', 'members', 'info'].includes(modal)) && <ShoppingDialog title={{
      catalog: tr("module.shopping.visual.schnell_hinzufugen"),
      share: tr("module.shopping.visual.liste_weitergeben"),
      categories: tr("module.shopping.categories.title"),
      'new-list': tr("module.shopping.visual.neue_liste"),
      'edit-list': tr("module.shopping.visual.liste_bearbeiten"),
      'list-menu': list?.name || tr("module.shopping.visual.listenoptionen"),
      complete: tr("module.shopping.visual.einkauf_abschlie_en_93"),
      'delete-list': tr("module.shopping.visual.liste_loschen"),
      'delete-template': tr("module.shopping.visual.einkaufsvorlage"),
      members: tr("module.shopping.visual.eure_familienliste"),
      info: t(messages, 'module.shopping.help'),
      templates: tr("module.shopping.visual.eure_einkaufsvorlagen"),
      'template-edit': tr("module.shopping.visual.einkaufsvorlage"),
      recipes: tr("module.shopping.visual.aus_euren_rezepten"),
      recipe: tr("module.shopping.visual.was_fehlt_fur_dieses_rezept")
    }[modal]} key={modal} busy={busy && modal !== 'catalog'} initialFocusRef={dialogFocusRef} onClose={['template-edit', 'delete-template'].includes(modal) ? () => show('templates') : close} guardInput={['new-list', 'edit-list', 'categories', 'template-edit', 'recipe'].includes(modal)} wide={modal === 'template-edit'} anchored={modal === 'list-menu'} actions={modal === 'categories' && shoppingCategories ? (
      <button className="btn primary" type="submit" form="shop-category-order" disabled={busy}>
        {tr("module.shopping.visual.reihenfolge_speichern")}
      </button>
    ) : modal === 'template-edit' && (
      <>
        <button className="btn" disabled={busy} onClick={requestClose}>{tr("module.shopping.cancel_template")}</button>
        <button className="btn primary" type="submit" form="shop-template-form" disabled={busy}>
          {tr("module.shopping.save_template")}
        </button>
      </>
    )}>
 {modal === 'catalog' && <div className="shop-bottom-sheet">{discovery()}</div>}
 {modal === 'share' && <><p>{tr("module.shopping.visual.eine_text_momentaufnahme_eurer_offenen_artikel_die_geme")}</p><textarea readOnly value={snapshot()} aria-label={tr("module.shopping.visual.einkaufsliste_als_text")} /><div className="shop-modal-actions"><button className="btn" onClick={download}><Download size={15} />{tr("module.shopping.visual.textdatei")}</button><button className="btn primary" onClick={copy}><Copy size={15} />{tr("module.shopping.visual.kopieren")}</button></div></>}
 {modal === 'members' && <><p>{demoMode ? tr("module.shopping.visual.ihr_entdeckt_gerade_die_demo") : tr("module.shopping.visual.alle_mitglieder_eurer_familie_sehen_diese_liste_anderun")}</p><div className="shop-members">{members.map((m, i) => <div key={m.id || m.user_id}><MemberAvatar member={m} index={i} size={32} />{m.display_name}</div>)}</div></>}
 {modal === 'info' && <div className="shop-help"><p>{tr("module.shopping.visual.ein_tipp_legt_einen_artikel_in_den_korb_ein_weiterer_ho")}</p><p>{tr("module.shopping.visual.uber_die_drei_punkte_oder_langes_drucken_offnet_ihr_men")}</p><p>{tr("module.shopping.visual.die_abteilungsreihenfolge_wird_pro_liste_gespeichert_li")}</p></div>}
 {modal === 'list-menu' && <div className="shop-menu">{!isChild && <><button onClick={() => show('edit-list', {
            name: list.name,
            icon: list.icon || 'cart'
          })}>{tr("module.shopping.visual.liste_bearbeiten")}</button><button disabled={missing} onClick={openCategories}>{tr("module.shopping.categories.title")}</button><button onClick={() => show('templates')}>{tr("module.shopping.visual.einkaufsvorlagen")}</button><button disabled={recipesLocked} onClick={() => recipes.length ? show('recipes') : setActiveView('recipes')}>{tr("module.shopping.visual.zutaten_aus_rezepten")}</button><button disabled={missing || !done.length} onClick={() => show('complete')}>{tr("module.shopping.visual.einkauf_abschlie_en")}</button></>}<button disabled={missing} onClick={() => show('share')}>{tr("module.shopping.visual.liste_weitergeben")}</button><button onClick={() => show('info')}>{t(messages, 'module.shopping.help')}</button>{!isChild && <button className="shop-danger" onClick={() => show('delete-list')}>{tr("module.shopping.visual.liste_loschen_113")}</button>}</div>}
 {(modal === 'new-list' || modal === 'edit-list') && <form className="shop-fields" onSubmit={e => {
        e.preventDefault();
        run(() => modal === 'new-list' ? sh.createList(e) : sh.updateListDetails(draft));
      }}><label className="field full">{tr("module.shopping.visual.listenname")}<input ref={dialogFocusRef} required maxLength={100} value={modal === 'new-list' ? sh.newListName : draft.name} onChange={e => modal === 'new-list' ? sh.setNewListName(e.target.value) : setDraft({
            ...draft,
            name: e.target.value
          })} /></label>{modal === 'edit-list' && <div className="shop-list-icons full">{Object.keys(ICONS).map(icon => <button key={icon} type="button" className={`btn ${draft.icon === icon ? 'soft' : ''}`} aria-label={tr(`module.shopping.list_icon.${icon}`)} aria-pressed={draft.icon === icon} onClick={() => setDraft({
            ...draft,
            icon
          })}><ListIcon name={icon} /></button>)}</div>}<button className="btn primary" disabled={busy}>{tr("module.shopping.visual.speichern")}</button></form>}
 {modal === 'categories' && <CategoriesSheet order={draft} busy={busy} run={run} onSaveOrder={order => run(() => sh.updateListDetails({
          category_order: order
        }))} onChanged={() => sh.refreshCategories()} />}
 {['complete', 'delete-list', 'delete-template'].includes(modal) && <><p>{modal === 'delete-template' ? tr("module.shopping.visual.0_endgultig_loschen", [draft.name]) : modal === 'complete' ? tr("module.shopping.visual.0_gekaufte_artikel_werden_aus_1_entfernt_unter_zuletzt_", [done.length, list.name]) : tr("module.shopping.visual.0_und_alle_zugehorigen_artikel_endgultig_loschen", [list.name])}</p><div className="shop-modal-actions"><button ref={dialogFocusRef} className="btn" disabled={busy} onClick={requestClose}>{tr("module.shopping.visual.abbrechen")}</button><button className={`btn ${modal === 'complete' ? 'primary' : 'danger'}`} disabled={busy} onClick={() => (modal === 'delete-template' ? run(() => sh.deleteTemplate(draft.id), () => show('templates')) : run(() => modal === 'complete' ? sh.completeTrip() : sh.deleteList(list.id)))}>{modal === 'complete' ? tr("module.shopping.visual.einkauf_abschlie_en") : modal === 'delete-template' ? tr("module.shopping.delete_template") : tr("module.shopping.visual.liste_loschen_113")}</button></div></>}
 {modal === 'templates' && <><button className="btn" onClick={() => show('template-edit', null)}><Plus size={15} />{tr("module.shopping.visual.neue_vorlage")}</button>{(sh.templates || []).map(template => <ShoppingTemplateCard key={template.id} template={template} messages={messages} showCategory={shoppingCategories} onApply={() => run(() => sh.applyTemplate(template.id))} onEdit={t => show('template-edit', t)} onDelete={() => show('delete-template', template)} />)}</>}
 {modal === 'template-edit' && <ShoppingTemplateForm messages={messages} showCategory={shoppingCategories} initialTemplate={draft} onSubmit={payload => run(() => draft ? sh.updateTemplate(draft.id, payload) : sh.createTemplate(payload), () => show('templates'))} />}
 {modal === 'recipes' && <div className="shop-menu">{recipes.map(recipe => <button key={recipe.id} disabled={missing} onClick={() => chooseRecipe(recipe)}>{recipe.title}<ArrowRight size={15} /></button>)}</div>}
 {modal === 'recipe' && <><h3>{draft.recipe.title}</h3><p>{tr("module.shopping.visual.bereits_notierte_zutaten_sind_abgewahlt_entfernt_zusatz")}</p><div className="shop-ingredients">{(draft.recipe.ingredients || []).map((ingredient, index) => <label key={index}><input type="checkbox" checked={draft.selected.includes(ingredient.name)} onChange={e => setDraft({
              ...draft,
              selected: e.target.checked ? [...draft.selected, ingredient.name] : draft.selected.filter(name => name !== ingredient.name)
            })} /><span>{ingredient.name}</span><small>{ingredient.amount} {ingredient.unit}</small></label>)}</div><button className="btn primary" disabled={busy || !draft.selected.length || !list} onClick={() => run(async () => {
          return sh.addRecipeIngredients(draft.recipe.id, draft.selected);
        })}>{tr("module.shopping.visual.ausgewahlte_zutaten_hinzufugen")}</button></>}
 {error && <p ref={reveal} className="shop-error" role="alert">{error}</p>}
 </ShoppingDialog>}
 {storeItem && <StoreSearchMenu item={storeItem} stores={stores} messages={messages} onClose={() => setStoreItem(null)} />}
 </div>;
}
