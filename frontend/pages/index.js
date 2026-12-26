import dynamic from 'next/dynamic';
import { useApp } from '../contexts/AppContext';
import AuthPage from '../components/AuthPage';
import AppShell from '../components/AppShell';
import RequiredStep from '../components/RequiredStep';
import ListPlaceholder from '../components/ListPlaceholder';

// Keeps the skip link's target in place; no text until the language is loaded.
function StartupPlaceholder() {
  const { localeReady, messages } = useApp();
  return (
    <main id="main-content" className="auth-page">
      {localeReady && <div className="auth-container"><ListPlaceholder messages={messages} /></div>}
    </main>
  );
}

// Needed once per installation, so it stays out of the first bundle.
const SetupWizard = dynamic(() => import('../components/SetupWizard'), { loading: StartupPlaceholder });

export default function Home() {
  const { loggedIn, needsSetup, loading, localeReady, me } = useApp();

  if (!localeReady || (loading && !me)) return <StartupPlaceholder />;
  if (me?.mfa_setup_required || (loggedIn && (!me || me.must_change_password || !me.has_completed_onboarding))) return <RequiredStep />;
  if (loggedIn) return <AppShell />;
  if (needsSetup) return <SetupWizard />;
  return <AuthPage />;
}
