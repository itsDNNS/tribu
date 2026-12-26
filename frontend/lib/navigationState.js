import { useCallback, useState } from 'react';

const DEFAULT_SHORTCUT_VIEWS = ['dashboard', 'calendar', 'tasks', 'shopping'];

const POSITIVE_INT = (value) => (/^[1-9]\d*$/.test(value) ? value : null);
const ISO_DATE = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? value : null;
};
const oneOf = (...allowed) => {
  const set = new Set(allowed);
  return (value) => (set.has(value) ? value : null);
};

const VIEW_PARAM_VALIDATORS = {
  shopping: POSITIVE_INT,
  recipes: POSITIVE_INT,
  contacts: POSITIVE_INT,
  weekly_plan: ISO_DATE,
  gifts: oneOf('occasions', 'people', 'mine'),
  rewards: oneOf('overview', 'wishes', 'history'),
  admin: oneOf('members', 'invites', 'displays', 'sso', 'backups', 'system', 'audit'),
  settings: oneOf(
    'account', 'notifications', 'navigation', 'phone_sync', 'tokens',
    'areas', 'data', 'store_links', 'webhooks', 'notification_destinations', 'about',
  ),
};

export function validateViewParam(view, param) {
  if (param == null || param === '') return null;
  const validator = VIEW_PARAM_VALIDATORS[view];
  return validator ? validator(String(param)) : null;
}

export function parseHashRoute(hash = '', validViews = []) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return null;
  const slash = raw.indexOf('/');
  const view = slash === -1 ? raw : raw.slice(0, slash);
  const valid = validViews instanceof Set ? validViews : new Set(validViews);
  if (!valid.has(view)) return null;
  const rawParam = slash === -1 ? null : raw.slice(slash + 1);
  return { view, param: validateViewParam(view, rawParam) };
}

export function formatHashRoute(view, param = null) {
  const validParam = validateViewParam(view, param);
  return validParam ? `#${view}/${validParam}` : `#${view}`;
}

export function resolveInitialRoute({
  hash = '',
  search = '',
  storedView = null,
  validViews = [],
  shortcutViews = DEFAULT_SHORTCUT_VIEWS,
} = {}) {
  const valid = validViews instanceof Set ? validViews : new Set(validViews);
  const shortcuts = shortcutViews instanceof Set ? shortcutViews : new Set(shortcutViews);
  const hashRoute = parseHashRoute(hash, valid);
  if (hashRoute) return hashRoute;

  const normalize = (value) => (value && valid.has(value) ? value : null);
  try {
    const params = new URLSearchParams(search || '');
    const queryView = normalize(params.get('view'));
    if (queryView && shortcuts.has(queryView)) return { view: queryView, param: null };
  } catch {
    // Ignore malformed search strings and fall back to stored state.
  }

  const fallback = normalize(storedView);
  return fallback ? { view: fallback, param: null } : null;
}

export function resolveInitialView(options) {
  return resolveInitialRoute(options)?.view ?? null;
}

export function useViewParam(viewParam, setViewParam, fallback = null) {
  const [local, setLocal] = useState(fallback);
  const update = useCallback((value) => setLocal(value == null ? fallback : String(value)), [fallback]);
  return setViewParam ? [viewParam ?? fallback, setViewParam] : [local, update];
}

// What a home screen shortcut asks for (manifest `?action=`, Tribu 2.0 N-3).
export const LAUNCH_ACTIONS = ['shopping-trip', 'new-shopping', 'new-event'];

// Text or a link shared into Tribu from another app (manifest
// `share_target`, Tribu 2.0 N-5): the page title, the text and the link,
// each once, or null.
export const SHARED_TEXT_LIMIT = 2000;

export function resolveSharedText(search = '') {
  try {
    const params = new URLSearchParams(search || '');
    const values = [...new Set(['share_title', 'share_text', 'share_url']
      .map((key) => (params.get(key) || '').trim())
      .filter(Boolean))];
    // A title or link already inside the text is not repeated.
    const parts = values.filter((value) => !values.some((other) => other !== value && other.includes(value)));
    const text = parts.join('\n');
    return text ? text.slice(0, SHARED_TEXT_LIMIT) : null;
  } catch {
    return null;
  }
}

export function resolveLaunchAction(search = '') {
  try {
    const action = new URLSearchParams(search || '').get('action');
    return LAUNCH_ACTIONS.includes(action) ? action : null;
  } catch {
    return null;
  }
}
