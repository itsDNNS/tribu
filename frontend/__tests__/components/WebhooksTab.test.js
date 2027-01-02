import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import WebhooksTab from '../../components/settings/WebhooksTab';
import { buildMessages } from '../../lib/i18n';
import * as api from '../../lib/api';

let mockAppState = {};
const toastSuccess = jest.fn();
const toastError = jest.fn();

jest.mock('../../lib/api');
jest.mock('../../contexts/AppContext', () => ({
  useApp: () => mockAppState,
}));
jest.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ success: toastSuccess, error: toastError }),
}));

describe('WebhooksTab', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAppState = { familyId: 1, messages: buildMessages('en') };
    api.apiListWebhooks.mockResolvedValue({ ok: true, data: [] });
    api.apiCreateWebhook.mockResolvedValue({ ok: true, data: { id: 1 } });
    api.apiUpdateWebhook.mockResolvedValue({ ok: true, data: { id: 1 } });
    api.apiDeleteWebhook.mockResolvedValue({ ok: true, data: { status: 'deleted' } });
    api.apiTestWebhook.mockResolvedValue({ ok: true, data: { status: 'delivered' } });
  });

  it('lists configured webhooks with redacted target URLs only', async () => {
    api.apiListWebhooks.mockResolvedValue({
      ok: true,
      data: [{
        id: 42,
        name: 'Home Assistant',
        url_redacted: 'https://ha.example/hooks/[redacted]',
        url: 'https://ha.example/hooks/?token=synthetic-private-url',
        secret_header_value: 'synthetic-private-header',
        events: ['calendar.event.created', 'task.created'],
        active: true,
        has_secret: true,
        secret_header_name: 'X-Tribu-Secret',
      }],
    });

    const { container } = render(<WebhooksTab />);

    expect(await screen.findByText('Home Assistant')).toBeInTheDocument();
    expect(screen.getByText('https://ha.example/hooks/[redacted]')).toBeInTheDocument();
    expect(container.innerHTML).not.toMatch(/synthetic-private-(url|header)/);
    expect(screen.getByText('Secret header: X-Tribu-Secret')).toBeInTheDocument();
  });

  it.each([true, false])('deletes a webhook only after a question (ok: %s)', async (ok) => {
    api.apiListWebhooks.mockResolvedValue({ ok: true, data: [{ id: 42, name: 'Home Assistant', events: [] }] });
    api.apiDeleteWebhook.mockResolvedValue({ ok });
    render(<WebhooksTab />);
    const open = async () => fireEvent.click(await screen.findByRole('button', { name: 'Delete Home Assistant' }));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.apiDeleteWebhook).not.toHaveBeenCalled();
    await open();
    expect(screen.getByRole('dialog', { name: 'Really delete "Home Assistant"?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.apiDeleteWebhook).toHaveBeenCalledWith(42));
    await waitFor(() => expect(ok ? toastSuccess : toastError).toHaveBeenCalledWith(ok ? 'Webhook deleted' : 'Not deleted: Home Assistant. It is still there.'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('creates a webhook for the active family', async () => {
    render(<WebhooksTab />);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Node-RED' } });
    fireEvent.change(screen.getByLabelText('Webhook URL'), { target: { value: 'https://node-red.example/webhook/abc?token=private' } });
    fireEvent.change(screen.getByLabelText('Optional secret header'), { target: { value: 'X-Tribu-Secret' } });
    fireEvent.change(screen.getByPlaceholderText('Secret value'), { target: { value: 'super-secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add webhook' }));

    await waitFor(() => expect(api.apiCreateWebhook).toHaveBeenCalledTimes(1));
    expect(api.apiCreateWebhook).toHaveBeenCalledWith(expect.objectContaining({
      family_id: 1,
      name: 'Node-RED',
      url: 'https://node-red.example/webhook/abc?token=private',
      secret_header_name: 'X-Tribu-Secret',
      secret_header_value: 'super-secret',
    }));
    expect(toastSuccess).toHaveBeenCalledWith('Webhook saved');
  });

  it('renders webhook copy from the selected language bundle', async () => {
    mockAppState = { familyId: 1, messages: buildMessages('de') };

    render(<WebhooksTab />);

    expect(await screen.findByText(/Sende Tribu-Ereignisse an Home Assistant/)).toBeInTheDocument();
    expect(screen.getByLabelText('Optionaler Secret-Header')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Secret-Wert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Webhook hinzufügen' })).toBeInTheDocument();
    expect(screen.queryByText('Optional secret header')).not.toBeInTheDocument();
  });

  it('sends a test webhook without showing secret values', async () => {
    api.apiListWebhooks.mockResolvedValue({
      ok: true,
      data: [{
        id: 7,
        name: 'Gotify',
        url_redacted: 'https://gotify.example/message?[redacted]',
        events: ['shopping.item.created'],
        active: true,
        has_secret: false,
      }],
    });

    render(<WebhooksTab />);

    const testButton = await screen.findByRole('button', { name: 'Send test' });
    fireEvent.click(testButton);

    await waitFor(() => expect(api.apiTestWebhook).toHaveBeenCalledWith(7));
    expect(toastSuccess).toHaveBeenCalledWith('Test webhook sent');
    expect(screen.queryByText(/super-secret/i)).not.toBeInTheDocument();
  });
});
