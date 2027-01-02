/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';

// AppContext mock — AuthPage destructures several values; only the
// ones touched by the SSO branch need realistic returns.
const mockSetLoggedIn = jest.fn();
const mockEnterDemo = jest.fn();
jest.mock('../../contexts/AppContext', () => ({
  useApp: () => ({
    messages: {},
    setLoggedIn: mockSetLoggedIn,
    enterDemo: mockEnterDemo,
    lang: 'en',
    setLang: jest.fn(),
    availableLanguages: [{ key: 'en' }, { key: 'de' }],
  }),
}));

jest.mock('../../lib/i18n', () => ({
  t: (_m, key) => key,
}));

jest.mock('../../lib/helpers', () => ({
  ...jest.requireActual('../../lib/helpers'),
  errorText: (_d, fallback) => fallback,
}));

jest.mock('../../lib/api', () => ({
  apiGetOidcPublicConfig: jest.fn(),
  apiLogin: jest.fn(),
  apiRegister: jest.fn(),
}));

import * as api from '../../lib/api';
import AuthPage from '../../components/AuthPage';

describe('AuthPage OIDC integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.apiGetOidcPublicConfig.mockResolvedValue({
      ok: true,
      data: { enabled: false, ready: false, button_label: '', password_login_disabled: false },
    });
    window.history.replaceState({}, '', '/');
  });

  it('shows the sign-in card beside a preview of a day, with one demo button', async () => {

    const { container } = render(<AuthPage />);
    await waitFor(() => expect(api.apiGetOidcPublicConfig).toHaveBeenCalled());

    expect(container.querySelector('.welcome-intro')).toBeInTheDocument();
    expect(container.querySelector('.welcome-auth .auth-card--warm')).toBeInTheDocument();
    expect(container.querySelector('.welcome-preview')).toBeInTheDocument();
    expect(container.querySelector('.landing-paper-stack')).not.toBeInTheDocument();
    expect(container.querySelector('.landing-page .glass')).not.toBeInTheDocument();
    expect(container.querySelector('.landing-page [class*="glow-"]')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /demo_try|try demo/i })).toHaveLength(1);
  });

  it('shows and hides the password', async () => {
    render(<AuthPage />);
    await waitFor(() => expect(api.apiGetOidcPublicConfig).toHaveBeenCalled());

    const input = document.getElementById('login-password');
    expect(input).toHaveAttribute('type', 'password');
    const toggle = screen.getByRole('button', { name: /show_password|show password/i });
    fireEvent.click(toggle);
    expect(input).toHaveAttribute('type', 'text');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveAccessibleName(/hide_password|hide password/i);
    fireEvent.click(toggle);
    expect(input).toHaveAttribute('type', 'password');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });

  it('does not render the SSO button when public-config says not ready', async () => {
    render(<AuthPage />);
    await waitFor(() => expect(api.apiGetOidcPublicConfig).toHaveBeenCalled());
    expect(screen.queryByTestId('sso-login-button')).not.toBeInTheDocument();
    // Password form still present
    expect(document.querySelector('input[type="password"]')).toBeInTheDocument();
  });

  it('renders the SSO button with the configured label when ready', async () => {
    api.apiGetOidcPublicConfig.mockResolvedValue({
      ok: true,
      data: { enabled: true, ready: true, button_label: 'Sign in with Home', password_login_disabled: false },
    });
    render(<AuthPage />);
    const btn = await screen.findByTestId('sso-login-button');
    expect(btn).toHaveAttribute('href', '/auth/oidc/login');
    expect(btn).toHaveTextContent('Sign in with Home');
  });

  it('hides the tabs and password form when password_login_disabled', async () => {
    api.apiGetOidcPublicConfig.mockResolvedValue({
      ok: true,
      data: { enabled: true, ready: true, button_label: 'Sign in', password_login_disabled: true },
    });
    render(<AuthPage />);
    await screen.findByTestId('sso-login-button');
    // Sign-in/register switch hidden when password login disabled
    expect(screen.queryByRole('button', { name: 'auth_register' })).not.toBeInTheDocument();
    // No password inputs rendered
    expect(document.querySelector('input[type="password"]')).not.toBeInTheDocument();
  });

  it('shows the error inline and preserves history.state when scrubbing ?sso_error', async () => {
    // Seed a non-empty history.state the way Next.js would on a client
    // navigation, then mount with the error tag present.
    const sentinel = { __N: true, idx: 7, tribuProbe: 'keep-me' };
    window.history.replaceState(sentinel, '', '/?sso_error=state_mismatch');

    render(<AuthPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('sso.error.state_mismatch');
    // scrubbed URL + preserved state
    expect(window.location.search).toBe('');
    expect(window.history.state).toEqual(sentinel);
  });

  it('leaves the password form visible when ready=false even if the server mistakenly sets password_login_disabled=true', async () => {
    api.apiGetOidcPublicConfig.mockResolvedValue({
      ok: true,
      data: { enabled: true, ready: false, button_label: '', password_login_disabled: true },
    });
    render(<AuthPage />);
    await waitFor(() => expect(api.apiGetOidcPublicConfig).toHaveBeenCalled());
    // SSO button should NOT render (not ready)
    expect(screen.queryByTestId('sso-login-button')).not.toBeInTheDocument();
    // Password form must still be visible — the flag only bites when
    // OIDC is genuinely ready to serve logins.
    expect(document.querySelector('input[type="password"]')).toBeInTheDocument();
    // Sign-in/register switch still rendered
    expect(screen.getByRole('button', { name: 'auth_login' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('falls back to generic error message for unknown ?sso_error tags', async () => {
    window.history.replaceState({}, '', '/?sso_error=<script>alert(1)</script>');

    render(<AuthPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('sso.error.generic');
  });
});
