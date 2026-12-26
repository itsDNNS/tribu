import { Globe } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { t } from '../lib/i18n';

export default function LanguagePicker() {
  const { lang, setLang, availableLanguages, messages } = useApp();
  return (
    <div className="setup-lang-toggle">
      <Globe size={14} aria-hidden="true" />
      <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label={t(messages, 'language')}>
        {availableLanguages.map(({ key }) => <option key={key} value={key}>{key.toUpperCase()}</option>)}
      </select>
    </div>
  );
}
