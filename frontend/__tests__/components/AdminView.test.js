import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import AdminView from '../../components/admin';
import * as api from '../../lib/api';
import en from '../../i18n/en.json';

let mockAppState = {};
const toastError = jest.fn();
const toastInfo = jest.fn();

jest.mock('../../contexts/AppContext', () => ({
  useApp: () => mockAppState,
}));

jest.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ error: toastError, info: toastInfo }),
}));

jest.mock('../../components/admin/SsoSection', () => () => <section aria-label="SSO panel">SSO panel</section>);
jest.mock('../../components/admin/BackupSection', () => () => <section aria-label="Backups panel">Backups panel</section>);
jest.mock('../../components/admin/AuditLogSection', () => () => <section aria-label="Audit log panel">Audit log panel</section>);
jest.mock('../../components/MemberAvatar', () => () => <span data-testid="member-avatar" />);
jest.mock('../../components/ConfirmDialog', () => () => <div role="dialog">Confirm dialog</div>);

jest.mock('../../lib/api', () => ({
  apiGetBaseUrl: jest.fn().mockResolvedValue({ ok: true, data: {} }),
  apiGetInvitations: jest.fn().mockResolvedValue({ ok: true, data: [] }),
  apiListDisplayDevices: jest.fn().mockResolvedValue({ ok: true, data: [] }),
  apiGetAuditLog: jest.fn().mockResolvedValue({ ok: true, data: { items: [], total: 0 } }),
  apiCreateMember: jest.fn(),
  apiRemoveMember: jest.fn(),
  apiResetMemberPassword: jest.fn(),
  apiSetAdult: jest.fn(),
  apiSetMemberAvatar: jest.fn(),
  apiSetMemberBirthdate: jest.fn(),
  apiSetRole: jest.fn(),
  apiSetTimeFormat: jest.fn(),
}));

function baseState(overrides = {}) {
  return {
    familyId: 1,
    members: [
      { user_id: 1, display_name: 'Dennis', email: 'dennis@example.test', role: 'admin', is_adult: true },
      { user_id: 2, display_name: 'Mia', email: 'mia@example.test', role: 'member', is_adult: false },
    ],
    messages: en,
    loadMembers: jest.fn(),
    me: { user_id: 1, display_name: 'Dennis' },
    demoMode: false,
    timeFormat: '24h',
    setTimeFormat: jest.fn(),
    ...overrides,
  };
}

describe('AdminView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAppState = baseState();
  });

  test('renders admin sections as a submenu instead of one long page', async () => {
    const { container } = render(<AdminView />);
    const primaryButtons = () => container.querySelectorAll('.fam-button.primary, .btn-primary');

    const nav = screen.getByRole('navigation', { name: en.admin_sections });
    expect(within(nav).getByRole('button', { name: en.admin_tab_members })).toHaveAttribute('aria-current', 'page');
    expect(primaryButtons()).toHaveLength(1);
    expect(primaryButtons()[0]).toHaveAccessibleName(en.add_member);
    expect(within(nav).getByRole('button', { name: en.invite_title })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: en.admin_tab_sign_in })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: en.backup_title })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: en.audit_log_title })).toBeInTheDocument();

    expect(screen.getByText(en.admin_layout_time_title)).toBeInTheDocument();
    expect(screen.queryByText(en.admin_layout_invitations_list)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('SSO panel')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Backups panel')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Audit log panel')).not.toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: en.invite_title }));
    expect(await screen.findByText(en.invite_no_invites)).toBeInTheDocument();
    expect(primaryButtons()).toHaveLength(1);
    expect(screen.getByRole('button', { name: en.add_member })).not.toHaveClass('primary');
    fireEvent.click(screen.getByRole('button', { name: en.admin_layout_expired }));
    expect(screen.getByText(en.invite_no_invites)).toBeInTheDocument();
    expect(screen.queryByText(en.invite_filter_empty)).not.toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: en.admin_tab_sign_in }));
    expect(within(nav).getByRole('button', { name: en.admin_tab_sign_in })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByLabelText('SSO panel')).toBeInTheDocument();
    expect(primaryButtons()).toHaveLength(0);
    expect(screen.queryByText(en.admin_layout_time_title)).not.toBeInTheDocument();

    const activeInvites = [
      { id: 1, role_preset: 'member', is_adult_preset: true, revoked: false, use_count: 0, max_uses: null, expires_at: '2099-01-01T00:00:00Z' },
      { id: 2, role_preset: 'admin', is_adult_preset: true, revoked: false, use_count: 0, max_uses: 1, expires_at: '2099-01-01T00:00:00Z' },
    ];
    api.apiGetInvitations.mockResolvedValueOnce({ ok: true, data: activeInvites });
    fireEvent.click(within(nav).getByRole('button', { name: en.invite_title }));
    expect(await screen.findAllByRole('button', { name: en.invite_revoke })).toHaveLength(2);
    expect(screen.queryByText(en.invite_no_invites)).not.toBeInTheDocument();
    expect(screen.queryByText(en.invite_filter_empty)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: en.admin_layout_expired }));
    expect(screen.getByText(en.invite_filter_empty)).toBeInTheDocument();
    expect(screen.queryByText(en.invite_no_invites)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: en.admin_layout_all }));
    expect(screen.getAllByRole('button', { name: en.invite_revoke })).toHaveLength(2);
    expect(screen.queryByText(en.invite_filter_empty)).not.toBeInTheDocument();
  });
});
