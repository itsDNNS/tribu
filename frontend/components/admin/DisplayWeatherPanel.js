import { useRef, useState } from 'react';
import { CloudSun, Hourglass, MapPin, Search } from 'lucide-react';
import { isImeComposing } from '../../lib/helpers';
import { t } from '../../lib/i18n';
import * as api from '../../lib/api';

// Family-wide place for the weather shown on every shared display. The place is
// loaded by the displays admin page and shared with the display editor, which
// embeds this panel when a weather card has no place yet.
export default function DisplayWeatherPanel({ familyId, messages, lang, place, onPlaceChange, startSearching = false, testIdPrefix = 'display-weather' }) {
  const [searching, setSearching] = useState(startSearching);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [status, setStatus] = useState(null); // searching | busy | unavailable | error
  const pending = status === 'busy' || status === 'searching';
  const searchSeq = useRef(0);

  function resetSearch(text = '') {
    searchSeq.current += 1;
    setResults(null);
    setQuery(text);
    setStatus(null);
  }

  async function search() {
    if (pending || query.trim().length < 2) return;
    const seq = ++searchSeq.current;
    setStatus('searching');
    setResults(null);
    const { ok, data } = await api.apiSearchWeatherLocation(familyId, query.trim(), lang || 'en').catch(api.formFailure);
    if (seq !== searchSeq.current) return;
    if (!ok || !Array.isArray(data)) return setStatus('unavailable');
    setStatus(null);
    setResults(data);
  }

  async function choose(result) {
    setStatus('busy');
    const name = [result.name, result.region && result.region !== result.name ? result.region : null].filter(Boolean).join(', ');
    const { ok, data } = await api.apiSetWeatherLocation(familyId, { name, latitude: result.latitude, longitude: result.longitude }).catch(api.formFailure);
    if (!ok) return setStatus('error');
    onPlaceChange(data);
    setSearching(false);
    resetSearch();
  }

  async function clear() {
    setStatus('busy');
    const { ok } = await api.apiClearWeatherLocation(familyId).catch(api.formFailure);
    if (!ok) return setStatus('error');
    onPlaceChange(null);
    setStatus(null);
  }

  return (
    <section className="fam-weather-panel" data-testid={`${testIdPrefix}-panel`} aria-labelledby={`${testIdPrefix}-title`}>
      <div className="fam-weather-head">
        <span className="fam-weather-icon" aria-hidden="true"><CloudSun size={20} /></span>
        <div>
          <h3 id={`${testIdPrefix}-title`}>{t(messages, 'display_weather_title')}</h3>
          <p role={place === false ? 'alert' : undefined} data-testid={`${testIdPrefix}-place`}>
            {place ? (
              <>
                <MapPin size={14} aria-hidden="true" /> {place.name}
              </>
            ) : (
              t(messages, place === undefined ? 'loading' : place === false ? 'toast.error' : 'display_weather_off')
            )}
          </p>
        </div>
        <div className="fam-weather-actions">
          <button
            type="button"
            className="fam-button"
            aria-expanded={searching}
            disabled={place === undefined || status === 'busy'}
            onClick={() => { resetSearch(); setSearching(!searching); }}
            data-testid={`${testIdPrefix}-choose`}
          >
            {t(messages, searching ? 'cancel' : place ? 'display_weather_change' : 'display_weather_choose')}
          </button>
          {place === false && !searching && (
            <button type="button" className="fam-button" onClick={() => onPlaceChange(undefined)} data-testid={`${testIdPrefix}-retry`}>
              {t(messages, 'view_load_retry')}
            </button>
          )}
          {place && (
            <button type="button" className="fam-button" disabled={pending} onClick={clear} data-testid={`${testIdPrefix}-remove`}>
              {t(messages, 'display_weather_remove')}
            </button>
          )}
        </div>
      </div>
      {searching && (
        // Not a <form>: the panel also sits inside the display editor's form.
        <div className="fam-weather-search" role="search">
          <label className="form-field">
            <span>{t(messages, 'display_weather_search_label')}</span>
            <input
              className="form-input"
              value={query}
              minLength={2}
              maxLength={80}
              readOnly={status === 'busy'}
              onChange={(event) => resetSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (!isImeComposing(event)) search();
                }
              }}
              data-testid={`${testIdPrefix}-query`}
              autoComplete="off"
            />
          </label>
          <button type="button" onClick={search} className="fam-button" disabled={status === 'busy' || query.trim().length < 2} aria-busy={status === 'searching'} data-testid={`${testIdPrefix}-search`}>
            {status === 'searching' ? <Hourglass size={15} aria-hidden="true" /> : <Search size={15} aria-hidden="true" />} {t(messages, 'display_weather_search')}
          </button>
          {results?.length > 0 && (
            <ul className="fam-weather-results">
              {results.map((result) => (
                <li key={`${result.latitude},${result.longitude}`}>
                  <button type="button" onClick={() => choose(result)} disabled={status === 'busy'}>
                    <b>{result.name}</b>
                    <span>{[result.region, result.country].filter(Boolean).join(', ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <span className={results?.length === 0 ? 'fam-weather-empty' : 'sr-only'} role="status">
        {status === 'searching' && t(messages, 'search.searching')}
        {results?.length === 0 && t(messages, 'display_weather_no_results')}
      </span>
      {status === 'unavailable' && <p className="fam-weather-error" role="alert">{t(messages, 'display_weather_unavailable')}</p>}
      {status === 'error' && <p className="fam-weather-error" role="alert">{t(messages, 'toast.error')}</p>}
      <p className="fam-weather-privacy">{t(messages, 'display_weather_privacy')}</p>
    </section>
  );
}
