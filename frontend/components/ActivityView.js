import HouseholdActivityFeed from './HouseholdActivityFeed';
import { useApp } from '../contexts/AppContext';
import { t } from '../lib/i18n';

export default function ActivityView() {
  const { activity, messages, lang, loadState = {}, loadActivity } = useApp();

  return (
    <div className="activity-page">
      <header className="list-header">
        <h1>{t(messages, 'module.activity.title')}</h1>
      </header>

      <div className="activity-history-layout">
        <HouseholdActivityFeed bare activity={activity} messages={messages} lang={lang} limit={0} loadStatus={loadState.activity} onRetry={() => loadActivity()} />
      </div>
    </div>
  );
}
