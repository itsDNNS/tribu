import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import SecuritySection from '../../components/settings/SecuritySection';
import ForcePasswordChange from '../../components/ForcePasswordChange';

const mockToastSuccess = jest.fn();
const mockToastError = jest.fn();
const mockLogout = jest.fn();
const mockSetMe = jest.fn();

jest.mock('../../contexts/AppContext', () => ({
  useApp: () => ({
    messages: {},
    me: { must_change_password: true, has_completed_onboarding: false },
    setMe: mockSetMe,
    logout: mockLogout,
  }),
}));

jest.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ success: mockToastSuccess, error: mockToastError }),
}));

jest.mock('../../lib/api', () => ({
  apiChangePassword: jest.fn(),
}));

jest.mock('../../lib/i18n', () => ({
  t: (_messages, key) => key,
}));

jest.mock('../../lib/helpers', () => ({
  ...jest.requireActual('../../lib/helpers'),
  errorText: (_detail, fallback) => fallback,
}));

const PASSWORD_FORMS = [
  { name: 'SecuritySection', Component: SecuritySection, toastsOnError: true },
  { name: 'ForcePasswordChange', Component: ForcePasswordChange, toastsOnError: false },
];

function fillForm({ oldPw = 'old1', newPw = 'Newpass1', confirm = 'Newpass1' } = {}) {
  fireEvent.change(screen.getByLabelText('old_password'), { target: { value: oldPw } });
  fireEvent.change(screen.getByLabelText('new_password'), { target: { value: newPw } });
  const confirmInput = screen.queryByLabelText('confirm_password');
  if (confirmInput) fireEvent.change(confirmInput, { target: { value: confirm } });
}

describe('SecuritySection', () => {
  beforeEach(() => jest.clearAllMocks());

  it('disables the submit button until all three fields are filled', () => {
    render(<SecuritySection />);
    const button = screen.getByRole('button', { name: 'change_password' });
    expect(button).toBeDisabled();

    fillForm();
    expect(button).not.toBeDisabled();
  });

  it('blocks submit and shows password_mismatch when new and confirm differ', async () => {
    const api = require('../../lib/api');
    render(<SecuritySection />);
    fillForm({ oldPw: 'old1', newPw: 'Newpass1', confirm: 'Different1' });

    fireEvent.click(screen.getByRole('button', { name: 'change_password' }));

    expect(await screen.findByText('password_mismatch')).toBeInTheDocument();
    expect(api.apiChangePassword).not.toHaveBeenCalled();
  });

  it.each(PASSWORD_FORMS)('$name calls apiChangePassword and resets the ended session on valid submit', async ({ Component }) => {
    const api = require('../../lib/api');
    api.apiChangePassword.mockResolvedValueOnce({ ok: true, data: {} });

    render(<Component />);
    fillForm({ oldPw: 'currentpw', newPw: 'fresh and long', confirm: 'fresh and long' });

    fireEvent.click(screen.getByRole('button', { name: 'change_password' }));

    await waitFor(() => {
      expect(api.apiChangePassword).toHaveBeenCalledWith('currentpw', 'fresh and long');
      expect(mockLogout).toHaveBeenCalledWith({ sessionEnded: true });
    });
    expect(mockToastSuccess).toHaveBeenCalledWith('password_changed');
    expect(mockSetMe).not.toHaveBeenCalled();
  });

  it.each(PASSWORD_FORMS)('$name shows a field error and keeps the session on backend failure (wrong old password)', async ({ Component, toastsOnError }) => {
    const api = require('../../lib/api');
    api.apiChangePassword.mockResolvedValueOnce({
      ok: false,
      data: { detail: { code: 'OLD_PASSWORD_INCORRECT' } },
    });

    render(<Component />);
    fillForm({ oldPw: 'wrongpw', newPw: 'fresh and long', confirm: 'fresh and long' });

    fireEvent.click(screen.getByRole('button', { name: 'change_password' }));

    expect(await screen.findByText('toast.password_change_failed')).toBeInTheDocument();
    if (toastsOnError) expect(mockToastError).toHaveBeenCalledWith('toast.password_change_failed');
    const oldField = screen.getByLabelText('old_password');
    expect(oldField).toHaveAttribute('aria-invalid', 'true');
    expect(oldField).toHaveAccessibleDescription('toast.password_change_failed');
    expect(oldField).toHaveFocus();
    expect(screen.getByLabelText('new_password')).toHaveAttribute('aria-invalid', 'false');
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('checks the length rule before sending the request', async () => {
    const api = require('../../lib/api');
    render(<SecuritySection />);
    fillForm({ oldPw: 'currentpw', newPw: 'too short', confirm: 'too short' });

    fireEvent.click(screen.getByRole('button', { name: 'change_password' }));

    const newField = screen.getByLabelText('new_password');
    expect(await screen.findByText('password_hint', { selector: '.set-password-error' })).toBeInTheDocument();
    expect(newField).toHaveAttribute('aria-invalid', 'true');
    expect(newField).toHaveAccessibleDescription('password_hint password_hint');
    expect(newField).toHaveFocus();
    expect(api.apiChangePassword).not.toHaveBeenCalled();

    fireEvent.change(newField, { target: { value: 'long enough now' } });
    expect(newField).toHaveAttribute('aria-invalid', 'false');
    expect(newField).toHaveAccessibleDescription('password_hint');
  });

  it('recovers from a thrown network error (offline / CORS) with a visible error and a usable form', async () => {
    const api = require('../../lib/api');
    api.apiChangePassword.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    render(<SecuritySection />);
    fillForm({ oldPw: 'a', newPw: 'twelve chars', confirm: 'twelve chars' });

    fireEvent.click(screen.getByRole('button', { name: 'change_password' }));

    expect(await screen.findByText('toast.password_change_failed')).toBeInTheDocument();
    expect(mockToastError).toHaveBeenCalledWith('toast.password_change_failed');
    // Button re-enables so the user can retry without reloading.
    expect(screen.getByRole('button', { name: 'change_password' })).not.toBeDisabled();
    expect(mockLogout).not.toHaveBeenCalled();
  });
});
