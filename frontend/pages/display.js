import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import StageDisplay from '../components/display/StageDisplay';
import TimetableStage from '../components/display/TimetableStage';
import { normalizeStageConfig, resolveLanguage } from '../components/display/stageModel';
import { apiDisplayMe, apiDisplayDashboard } from '../lib/api';
import { listLanguages, t as translate, tc } from '../lib/i18n';
import { useLocaleMessages } from '../hooks/useLocaleMessages';
import { localeForLang } from '../lib/dates';

const TOKEN_STORAGE_KEY = 'tribu_display_token';
// While nothing is on the wall yet, try again sooner than the refresh interval.
const LOADING_RETRY_MS = 15 * 1000;
const CACHE_STORAGE_KEY = 'tribu_display_cache';
const SUPPORTED_LANGUAGES = listLanguages().map((language) => language.key);

/**
 * Shared-home display page (issue #172, Home Family Display 2.0).
 *
 * Mounted at /display, this page deliberately does NOT mount the
 * normal AppShell, does NOT use AppContext (which would call
 * `/auth/me` and `/families/me`), and does NOT render the sidebar,
 * search overlay, notifications center, or any quick-add widgets.
 *
 * Pairing flow:
 *   1. Admin creates a device, copies the URL containing ?token=...
 *      to the wall tablet.
 *   2. The tablet visits /display?token=..., which strips the token
 *      from the URL bar and persists it in localStorage so subsequent
 *      visits to /display work without exposing the token in the
 *      browser's address bar.
 *   3. The token authenticates `/display/me` and `/display/dashboard`
 *      via the dedicated `tribu_display_` bearer flow. The display
 *      runtime never sends the user session cookie (see
 *      `apiDisplayDashboard`), so a revoked token cannot silently
 *      fall back to an admin's session.
 *
 * The last good payload is cached on the device, so the wall keeps
 * showing the family day (marked offline) when the network drops.
 */
export default function DisplayPage() {
  const router = useRouter();
  const [token, setToken] = useState(null);
  const [state, setState] = useState('loading'); // loading | missing | invalid | revoked | ready
  const [me, setMe] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [offlineSince, setOfflineSince] = useState(null);
  const [problem, setProblem] = useState(null); // { status } of the last failed load

  // Token bootstrap: prefer ?token=, fall back to localStorage. Once
  // captured from the URL, immediately persist + scrub the URL so the
  // wall tablet never displays the token in a visible address bar.
  const shownCachedCopy = useRef(false);
  useEffect(() => {
    if (!router.isReady) return;
    if (typeof window === 'undefined') return;
    const queryToken = typeof router.query.token === 'string' ? router.query.token : null;
    if (queryToken) {
      try {
        // The Tribu app reopens the page with the same token on every start;
        // only a new pairing drops the offline copy of the previous display.
        if (window.localStorage.getItem(TOKEN_STORAGE_KEY) !== queryToken) {
          window.localStorage.removeItem(CACHE_STORAGE_KEY);
        }
        window.localStorage.setItem(TOKEN_STORAGE_KEY, queryToken);
      } catch {}
      router.replace('/display', undefined, { shallow: true });
    }
    let stored = queryToken;
    if (!stored) {
      try { stored = window.localStorage.getItem(TOKEN_STORAGE_KEY); } catch {}
    }
    if (!stored) {
      setState('missing');
      return;
    }
    setToken(stored);
    // Show the last known day right away, but only once: the URL cleanup
    // above runs this effect again and must not cover fresh data.
    if (shownCachedCopy.current) return;
    shownCachedCopy.current = true;
    const cached = readCache();
    if (cached) {
      setMe(cached.me);
      setDashboard(cached.dashboard);
      setOfflineSince(new Date(cached.at));
      setState('ready');
    }
  }, [router.isReady, router.query.token, router]);

  const unpair = useCallback((code) => {
    const next = code === 'DISPLAY_TOKEN_REVOKED' ? 'revoked' : 'invalid';
    setState(next);
    try {
      window.localStorage.removeItem(CACHE_STORAGE_KEY);
      // Invalid (never seen) tokens get cleared so the device can be
      // re-paired without manual storage editing. Revoked tokens stay
      // so the wall tablet can show a clear message instead of looping
      // back to "missing".
      if (next !== 'revoked') window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {}
    setMe(null);
    setDashboard(null);
  }, []);

  const refreshing = useRef(false);
  const refresh = useCallback(async (activeToken) => {
    // A slow answer must not pile up further requests behind it.
    if (!activeToken || refreshing.current) return;
    refreshing.current = true;
    let meRes;
    let dashRes;
    try {
      [meRes, dashRes] = await Promise.all([apiDisplayMe(activeToken), apiDisplayDashboard(activeToken)]);
    } finally {
      refreshing.current = false;
    }
    if (meRes.status === 401) return unpair(meRes.data?.detail?.code);
    if (!meRes.ok) return markOffline(meRes.status);
    if (dashRes.status === 401) return unpair(dashRes.data?.detail?.code);
    if (!dashRes.ok) return markOffline(dashRes.status);
    setMe(meRes.data);
    setDashboard(dashRes.data);
    setOfflineSince(null);
    setProblem(null);
    setState('ready');
    writeCache({ me: meRes.data, dashboard: dashRes.data, at: Date.now() });

    function markOffline(status) {
      // Unreachable server or server error: keep what is on the wall.
      if (status === 0 || status >= 500) {
        setOfflineSince((current) => current || new Date());
        setProblem({ status });
        setState((current) => (current === 'ready' ? current : 'loading'));
        return;
      }
      setState('invalid');
    }
  }, [unpair]);

  const config = normalizeStageConfig(dashboard?.config || me?.config);
  const refreshIntervalMs = config.refreshSeconds * 1000;
  const pollMs = state === 'ready' ? refreshIntervalMs : Math.min(LOADING_RETRY_MS, refreshIntervalMs);
  useEffect(() => {
    if (token) refresh(token);
  }, [token, refresh]);
  // Hidden walls (screen off, other tab) skip refreshes and catch up as soon as they show again.
  useEffect(() => {
    if (!token) return undefined;
    const refreshIfVisible = () => { if (document.visibilityState === 'visible') refresh(token); };
    const id = setInterval(refreshIfVisible, pollMs);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [token, refresh, pollMs]);

  useScreenWakeLock(state === 'ready' && config.mode !== 'eink');

  // Read the device languages after mount so server and first client render agree.
  const [deviceLanguages, setDeviceLanguages] = useState([]);
  useEffect(() => {
    setDeviceLanguages(navigator.languages?.length ? [...navigator.languages] : [navigator.language]);
  }, []);
  const language = useMemo(
    () => resolveLanguage(config.language, deviceLanguages, SUPPORTED_LANGUAGES, dashboard?.default_language),
    [config.language, deviceLanguages, dashboard?.default_language]
  );
  const { messages, ready: localeReady } = useLocaleMessages(language);
  // Nothing shows until the wall's language is here, so it never starts in English first.
  const shownState = localeReady ? state : null;
  // With a count, t picks the counted form ("in 2 days").
  const t = useCallback((key, count) => (count === undefined ? translate(messages, key) : tc(messages, key, count)), [messages]);

  return (
    <>
      <Head>
        <title>Tribu Display</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
      </Head>
      <main className="display-root display-root--stage" data-testid="display-root" lang={language}>
        {shownState === 'loading' && (
          <div className="display-state" data-testid="display-state-loading" aria-busy="true" aria-label={t('display.state.loading')}>
            <p>{t('display.state.loading')}</p>
            {problem && (
              <p className="display-state-reason" role="status" data-testid="display-state-reason">
                {problem.status
                  ? t('display.state.server_error').replace('{status}', problem.status)
                  : t('display.state.unreachable')}
                {' '}
                {t('display.state.retrying')}
              </p>
            )}
          </div>
        )}
        {shownState === 'missing' && (
          <div className="display-state" data-testid="display-state-missing">
            <h1>Tribu Display</h1>
            <p>{t('display.state.missing')}</p>
          </div>
        )}
        {shownState === 'invalid' && (
          <div className="display-state" data-testid="display-state-invalid">
            <h1>Tribu Display</h1>
            <p>{t('display.state.invalid')}</p>
          </div>
        )}
        {shownState === 'revoked' && (
          <div className="display-state" data-testid="display-state-revoked">
            <h1>Tribu Display</h1>
            <p>{t('display.state.revoked')}</p>
          </div>
        )}
        {shownState === 'ready' && me && dashboard && (
          config.arrangement === 'timetable'
            ? <TimetableStage me={me} dashboard={dashboard} t={t} locale={localeForLang(language)} offlineSince={offlineSince} />
            : <StageDisplay me={me} dashboard={dashboard} t={t} locale={localeForLang(language)} offlineSince={offlineSince} />
        )}
      </main>
    </>
  );
}

function readCache() {
  try {
    const cached = JSON.parse(window.localStorage.getItem(CACHE_STORAGE_KEY) || 'null');
    return cached?.me && cached?.dashboard && Number.isFinite(cached.at) ? cached : null;
  } catch {
    return null;
  }
}

function writeCache(value) {
  try {
    window.localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Storage full or unavailable: the display still works, only without an offline copy.
  }
}

// Keep tablets awake while the family display is showing (Screen Wake Lock API).
function useScreenWakeLock(active) {
  useEffect(() => {
    if (!active || typeof navigator === 'undefined' || !navigator.wakeLock?.request) return undefined;
    let lock = null;
    let cancelled = false;
    const acquire = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (cancelled) lock.release().catch(() => {});
      } catch {
        lock = null;
      }
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', acquire);
      lock?.release().catch(() => {});
    };
  }, [active]);
}
