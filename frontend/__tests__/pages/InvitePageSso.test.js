/**
 * @jest-environment jsdom
 */
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('next/router', () => ({
  useRouter: () => ({ isReady: true, query: { token: 'inv/123 with space' }, push: jest.fn() }),
}));

jest.mock('../../contexts/AppContext', () => ({
  useApp: () => ({
    messages: {},
    localeReady: true,
    setLoggedIn: jest.fn(),
    lang: 'en',
    setLang: jest.fn(),
    availableLanguages: [{ key: 'en' }, { key: 'de' }],
  }),
}));

jest.mock('../../lib/i18n', () => ({ t: (_m, k) => k === 'invite_page_title' ? 'Join {family}' : k }));
jest.mock('../../lib/helpers', () => ({ errorText: (_d, f) => f }));

jest.mock('../../lib/api', () => ({
  apiGetInviteInfo: jest.fn(),
  apiRegisterWithInvite: jest.fn(),
  apiGetOidcPublicConfig: jest.fn(),
}));

import InvitePage from '../../pages/invite/[token]';

describe('InvitePage OIDC integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const api = require('../../lib/api');
    api.apiGetInviteInfo.mockResolvedValue({
      ok: true,
      data: { valid: true, family_name: 'Mueller Family', role_preset: 'member', is_adult_preset: true },
    });
  });

  it.each([
    ['password only', false, false],
    ['SSO and password', true, false],
    ['SSO only', true, true],
  ])('shows the available sign-up paths for %s', async (_label, ready, passwordDisabled) => {
    const api = require('../../lib/api');
    api.apiGetOidcPublicConfig.mockResolvedValue({
      ok: true,
      data: { enabled: ready, ready, button_label: 'Sign in with Home', password_login_disabled: passwordDisabled },
    });
    render(<InvitePage />);
    expect(screen.getByRole('status')).toHaveTextContent('invite_page_checking');
    await screen.findByRole('heading', { name: 'Join Mueller Family' });
    const btn = screen.queryByTestId('sso-invite-button');
    if (ready) {
      expect(btn).toHaveAttribute('href', '/auth/oidc/login?invite=inv%2F123%20with%20space');
      expect(btn).toHaveTextContent('Sign in with Home');
    } else {
      expect(btn).not.toBeInTheDocument();
    }
    expect(Boolean(document.querySelector('input[type="password"]'))).toBe(!passwordDisabled);
    expect(screen.queryAllByText('auth.or')).toHaveLength(ready && !passwordDisabled ? 1 : 0);
    expect(screen.queryByText('auth_selfhosted')).not.toBeInTheDocument();
  });
});
