import { LogOut, Users } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { t } from '../lib/i18n';
import ListPlaceholder from './ListPlaceholder';
import TwoStepSection from './settings/TwoStepSection';
import LanguagePicker from './LanguagePicker';
import ForcePasswordChange from './ForcePasswordChange';
import OnboardingWizard from './OnboardingWizard';

// Finish mandatory steps before mounting navigation or processing shortcuts.
export default function RequiredStep() {
  const { me, messages, loading, logout } = useApp();
  return (
    <div className="auth-page">
      <div className="account-step-actions">
        <LanguagePicker />
        <button type="button" className="btn-ghost" onClick={logout}>
          <LogOut size={15} aria-hidden="true" /> {t(messages, 'aria.logout')}
        </button>
      </div>
      <main id="main-content" className="auth-container">
        <div className="auth-brand">
          <div className="auth-logo"><Users size={32} color="var(--color-text-on-accent)" aria-hidden="true" /></div>
          <h1>Tribu</h1>
        </div>
        {!me ? <ListPlaceholder failed messages={messages} onRetry={() => window.location.reload()} /> : me.mfa_setup_required ? (
          <div className="auth-card glass" data-testid="required-two-step">
            <p style={{ marginBottom: 16 }}>{t(messages, 'two_step.required_desc')}</p>
            <TwoStepSection onEnabled={() => window.location.reload()} />
          </div>
        ) : me.must_change_password ? <ForcePasswordChange />
          // Onboarding needs the family and role, which are still loading.
          : loading ? <ListPlaceholder messages={messages} /> : <OnboardingWizard />}
      </main>
    </div>
  );
}
