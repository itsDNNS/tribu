import { t } from '../lib/i18n';

// In place of a list that is not there yet: its rows while it loads, or what
// went wrong and a way to try again. An empty list says so itself.
export default function ListPlaceholder({ failed = false, error = 'view_load_error', onRetry, messages }) {
  if (failed) {
    return (
      <div className="list-notice" role="alert">
        <span>{t(messages, error)}</span>
        <button type="button" className="bento-empty-action" onClick={onRetry}>{t(messages, 'view_load_retry')}</button>
      </div>
    );
  }
  return (
    <div className="today-list" role="status" aria-label={t(messages, 'loading')} aria-busy="true">
      {[0, 1, 2, 3, 4].map((row) => <div key={row} className="today-row"><div className="skeleton skeleton-text" /></div>)}
    </div>
  );
}
