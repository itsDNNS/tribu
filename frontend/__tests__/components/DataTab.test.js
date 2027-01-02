import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import DataTab from '../../components/settings/DataTab';
import { buildMessages } from '../../lib/i18n';
import * as api from '../../lib/api';

let mockAppState = {};

jest.mock('../../contexts/AppContext', () => ({
  useApp: () => mockAppState,
}));

jest.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ error: jest.fn() }),
}));

jest.mock('../../lib/helpers', () => ({
  ...jest.requireActual('../../lib/helpers'),
  copyTextToClipboard: jest.fn(async () => true),
  downloadBlob: jest.fn(),
}));

jest.mock('../../lib/api', () => ({
  apiCreateToken: jest.fn(),
  apiExportCalendarIcs: jest.fn(),
  apiImportCalendarIcs: jest.fn(),
  apiPreviewImportCalendarIcs: jest.fn(),
  apiSubscribeCalendarIcs: jest.fn(),
  apiPreviewSubscribeCalendarIcs: jest.fn(),
  apiGetCalendarSubscriptions: jest.fn(),
  apiCreateCalendarSubscription: jest.fn(),
  apiUpdateCalendarSubscription: jest.fn(),
  apiRefreshCalendarSubscription: jest.fn(),
  apiDeleteCalendarSubscription: jest.fn(),
  apiExportContactsCsv: jest.fn(),
  apiImportContactsCsv: jest.fn(),
}));

function baseState(overrides = {}) {
  return {
    messages: buildMessages('en'),
    familyId: 42,
    loadContacts: jest.fn(),
    loadDashboard: jest.fn(async () => {}),
    loadEvents: jest.fn(async () => {}),
    ...overrides,
  };
}

const MANAGED_SUB = {
  id: 7,
  name: 'School',
  source_url: 'https://school.example.com/calendar.ics',
  color: null,
  last_sync_status: 'success',
  last_created: 1,
  last_updated: 0,
  last_skipped: 0,
  sync_history: [{ id: 1, status: 'success', created: 1, updated: 0, skipped: 0 }],
};

function fillSubscriptionForm() {
  fireEvent.change(screen.getByPlaceholderText('https://example.com/calendar.ics'), { target: { value: MANAGED_SUB.source_url } });
  fireEvent.change(screen.getByPlaceholderText('Feed name (optional)'), { target: { value: MANAGED_SUB.name } });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAppState = baseState();
  api.apiGetCalendarSubscriptions.mockResolvedValue({ ok: true, data: [] });
});

describe('DataTab calendar subscriptions', () => {

  test('subscribes to an external ICS URL with a chosen color and renders the refresh summary', async () => {
    api.apiCreateCalendarSubscription.mockResolvedValue({
      ok: true,
      data: { id: 7, name: 'School', color: '#759c5d', last_created: 1, last_updated: 2, last_skipped: 0, sync_history: [] },
    });

    render(<DataTab />);

    fillSubscriptionForm();
    const createColors = within(screen.getByRole('group', { name: 'Color' }));
    fireEvent.click(createColors.getByRole('button', { name: 'Green' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save and refresh feed' }));

    await waitFor(() => {
      expect(api.apiCreateCalendarSubscription).toHaveBeenCalledWith(42, MANAGED_SUB.source_url, 'School', '#759c5d');
    });
    expect(await screen.findByText('Created 1, updated 2, skipped 0.')).toBeInTheDocument();
    expect(createColors.getByRole('button', { name: 'Family colors' })).toHaveAttribute('aria-pressed', 'true');
    expect(mockAppState.loadEvents).toHaveBeenCalled();
    expect(mockAppState.loadDashboard).toHaveBeenCalled();
  });

  test('renders managed feeds and refreshes one', async () => {
    api.apiGetCalendarSubscriptions.mockResolvedValue({ ok: true, data: [MANAGED_SUB] });
    api.apiRefreshCalendarSubscription.mockResolvedValue({
      ok: true,
      data: { id: 7, name: 'School', last_created: 0, last_updated: 1, last_skipped: 0, sync_history: [] },
    });

    render(<DataTab />);

    expect(await screen.findByText('School')).toBeInTheDocument();
    expect(screen.getByText(MANAGED_SUB.source_url)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));

    await waitFor(() => {
      expect(api.apiRefreshCalendarSubscription).toHaveBeenCalledWith(7);
    });
    expect(await screen.findByText('Created 0, updated 1, skipped 0.')).toBeInTheDocument();
    expect(mockAppState.loadEvents).toHaveBeenCalled();
  });

  test('changes and resets a saved feed color without refreshing, and reloads on delete', async () => {
    api.apiGetCalendarSubscriptions.mockResolvedValue({ ok: true, data: [MANAGED_SUB] });
    api.apiUpdateCalendarSubscription
      .mockResolvedValueOnce({ ok: true, data: { ...MANAGED_SUB, color: '#759c5d' } })
      .mockResolvedValueOnce({ ok: true, data: { ...MANAGED_SUB, color: null } })
      .mockResolvedValueOnce({ ok: false, data: { detail: 'Invalid color' } });
    api.apiDeleteCalendarSubscription.mockResolvedValue({ ok: true, data: {} });

    render(<DataTab />);

    const feedColors = within(await screen.findByRole('group', { name: 'School Color' }));
    expect(feedColors.getByRole('button', { name: 'Family colors' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(feedColors.getByRole('button', { name: 'Green' }));
    await waitFor(() => expect(feedColors.getByRole('button', { name: 'Green' })).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(feedColors.getByRole('button', { name: 'Family colors' })).toBeEnabled());
    expect(api.apiUpdateCalendarSubscription).toHaveBeenCalledWith(7, { color: '#759c5d' });
    expect(api.apiRefreshCalendarSubscription).not.toHaveBeenCalled();
    expect(mockAppState.loadEvents).toHaveBeenCalledTimes(1);
    expect(mockAppState.loadDashboard).toHaveBeenCalledTimes(1);

    fireEvent.click(feedColors.getByRole('button', { name: 'Family colors' }));
    await waitFor(() => expect(feedColors.getByRole('button', { name: 'Family colors' })).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(feedColors.getByRole('button', { name: 'Blue' })).toBeEnabled());
    expect(api.apiUpdateCalendarSubscription).toHaveBeenLastCalledWith(7, { color: null });

    fireEvent.click(feedColors.getByRole('button', { name: 'Blue' }));
    expect(await screen.findByText('Subscription failed: Invalid color')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /Delete/ })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: /Delete/ }));
    await waitFor(() => expect(mockAppState.loadEvents).toHaveBeenCalledTimes(3));
    expect(api.apiDeleteCalendarSubscription).toHaveBeenCalledWith(7);
    expect(mockAppState.loadDashboard).toHaveBeenCalledTimes(3);
  });

  test('omits color on automatic create and locks subscription controls while busy', async () => {
    let resolveCreate;
    api.apiGetCalendarSubscriptions.mockResolvedValue({ ok: true, data: [MANAGED_SUB] });
    api.apiCreateCalendarSubscription.mockReturnValue(new Promise((resolve) => { resolveCreate = resolve; }));

    render(<DataTab />);
    const feedColors = within(await screen.findByRole('group', { name: 'School Color' }));

    fillSubscriptionForm();
    fireEvent.click(screen.getByRole('button', { name: 'Save and refresh feed' }));

    expect(api.apiCreateCalendarSubscription).toHaveBeenCalledWith(42, MANAGED_SUB.source_url, 'School', undefined);
    expect(screen.getByRole('button', { name: 'Save and refresh feed' })).toBeDisabled();
    expect(feedColors.getByRole('button', { name: 'Green' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Rename School' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Delete/ })).toBeDisabled();

    resolveCreate({ ok: true, data: { id: 8, name: 'School', last_created: 1, last_updated: 0, last_skipped: 0, sync_history: [] } });
    await waitFor(() => expect(feedColors.getByRole('button', { name: 'Green' })).toBeEnabled());
  });

  test('renames a saved feed inline, blocks blank/unchanged names and cancel, and sends only name', async () => {
    api.apiGetCalendarSubscriptions.mockResolvedValue({ ok: true, data: [{ ...MANAGED_SUB, color: '#759c5d' }] });
    api.apiUpdateCalendarSubscription.mockResolvedValue({ ok: true, data: { ...MANAGED_SUB, name: 'Varsity', color: '#759c5d' } });

    render(<DataTab />);

    fireEvent.click(await screen.findByRole('button', { name: 'Rename School' }));
    const input = screen.getByRole('textbox', { name: 'New name' });
    expect(input).toHaveValue('School');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.submit(input.closest('form'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('School')).toBeInTheDocument();
    expect(api.apiUpdateCalendarSubscription).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Rename School' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'New name' }), { target: { value: '  Varsity  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Varsity')).toBeInTheDocument();
    expect(api.apiUpdateCalendarSubscription).toHaveBeenCalledWith(7, { name: 'Varsity' });
    expect(api.apiRefreshCalendarSubscription).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: 'Varsity Color' })).toBeInTheDocument();
  });
});


describe('DataTab imports', () => {

  test.each([
    ['plain', null, { source_name: undefined, color: undefined, icon: undefined }],
    ['styled', { name: '  Waste 2026  ', colorLabel: 'Green', icon: 'trash' }, { source_name: 'Waste 2026', color: '#759c5d', icon: 'trash' }],
  ])('previews and imports %s ICS, reloads calendar data, and resets form', async (_kind, input, expectedOptions) => {
    const ics = 'BEGIN:VCALENDAR\nEND:VCALENDAR';
    api.apiPreviewImportCalendarIcs.mockResolvedValue({ ok: true, data: { would_create: 1, would_update: 2, would_skip: 0, errors: [] } });
    api.apiImportCalendarIcs.mockResolvedValue({ ok: true, data: { created: 0, updated: 1, skipped: 2, errors: [] } });

    render(<DataTab />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Import' })[0]);
    fireEvent.change(screen.getAllByRole('textbox')[2], { target: { value: ics } });
    const importColors = within(screen.getByRole('group', { name: 'Import Color' }));
    if (input) {
      fireEvent.change(screen.getByPlaceholderText('Name (Optional)'), { target: { value: input.name } });
      fireEvent.click(importColors.getByRole('button', { name: input.colorLabel }));
      fireEvent.change(screen.getByRole('combobox', { name: 'Event icon' }), { target: { value: input.icon } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Preview import' }));

    expect(api.apiPreviewImportCalendarIcs).toHaveBeenCalledWith(42, ics, expectedOptions);
    expect(await screen.findByText('Preview: would create 1, update 2, skip 0. No calendar changes yet.')).toBeInTheDocument();
    expect(api.apiImportCalendarIcs).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Import ICS' }));

    expect(api.apiImportCalendarIcs).toHaveBeenCalledWith(42, ics, expectedOptions);
    expect(await screen.findByText('Created 0, updated 1, skipped 2.')).toBeInTheDocument();
    await waitFor(() => expect(mockAppState.loadEvents).toHaveBeenCalledTimes(1));
    expect(mockAppState.loadDashboard).toHaveBeenCalledTimes(1);
    expect(api.apiGetCalendarSubscriptions).toHaveBeenCalledTimes(1);
    expect(screen.getByPlaceholderText('Name (Optional)')).toHaveValue('');
    expect(importColors.getByRole('button', { name: 'Family colors' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: 'Event icon' })).toHaveValue('');
  });

  test('previews subscription URL before refreshing the feed', async () => {
    api.apiPreviewSubscribeCalendarIcs.mockResolvedValue({
      ok: true,
      data: { would_create: 3, would_update: 0, would_skip: 1, errors: [{ index: 1, summary: 'Dup', error: 'Skipped' }] },
    });

    render(<DataTab />);
    fillSubscriptionForm();
    fireEvent.click(screen.getByRole('button', { name: 'Preview feed' }));

    await waitFor(() => {
      expect(api.apiPreviewSubscribeCalendarIcs).toHaveBeenCalledWith(
        42,
        'https://school.example.com/calendar.ics',
        'School',
      );
    });
    expect(api.apiCreateCalendarSubscription).not.toHaveBeenCalled();
    expect(await screen.findByText('Preview: would create 3, update 0, skip 1. No calendar changes yet.')).toBeInTheDocument();
    expect(await screen.findByText(/Dup/)).toBeInTheDocument();
    api.apiPreviewSubscribeCalendarIcs.mockResolvedValue({ ok: false, data: { detail: 'Invalid feed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview feed' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Preview failed: Invalid feed');
    expect(api.apiCreateCalendarSubscription).not.toHaveBeenCalled();
  });

  test('states the 500-contact CSV limit, keeps input on overflow, and localizes birthday row warnings', async () => {
    const csv = 'full_name,birthday_month,birthday_day\nApril Fool,4,31\n';
    api.apiImportContactsCsv
      .mockResolvedValueOnce({ ok: false, data: { detail: { code: 'CSV_TOO_MANY_ROWS', params: { limit: '500' } } } })
      .mockResolvedValueOnce({ ok: true, data: { created: 1, merged: 0, row_errors: [{ row: 3, name: 'April Fool', errors: ['INVALID_BIRTHDAY'] }] } });

    const { container } = render(<DataTab />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Import' })[1]);
    expect(screen.getByText(/500/)).toBeInTheDocument();

    const textarea = screen.getByLabelText(/CSV/i);
    expect(textarea).toHaveAttribute('placeholder', 'full_name,email,phone,birthday_month,birthday_day,birthday_year');
    fireEvent.change(textarea, { target: { value: csv } });
    fireEvent.click(screen.getByRole('button', { name: 'Import contacts' }));
    await waitFor(() => expect(container.querySelector('.set-data-msg')).toHaveTextContent(/no contacts were saved.*500/i));
    expect(textarea).toHaveValue(csv);
    expect(mockAppState.loadContacts).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Import contacts' }));
    expect(await screen.findByText(/Row 3 \(April Fool\): Birthday is not a valid calendar date/)).toBeInTheDocument();
    expect(api.apiImportContactsCsv.mock.calls).toEqual([[42, csv], [42, csv]]);
  });

  test('localizes CSV missing name, empty name placeholder and invalid email while preserving input values', async () => {
    mockAppState = baseState({ messages: buildMessages('de') });
    api.apiImportContactsCsv.mockResolvedValueOnce({
      ok: true,
      data: {
        created: 1,
        merged: 0,
        row_errors: [
          { row: 2, name: '(empty)', errors: ['Missing full_name'] },
          { row: 3, name: 'Anna', errors: ['INVALID_BIRTHDAY', 'Invalid email: anna-invalid'] },
          { row: 4, name: '(empty)', errors: ['Invalid email: a$&b'] },
        ],
      },
    });

    render(<DataTab />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Importieren' })[1]);
    fireEvent.change(screen.getByLabelText(/CSV/i), { target: { value: 'full_name,email\n,x\nAnna,anna-invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kontakte importieren' }));

    expect(await screen.findByText('Zeile 2 (leer): full_name fehlt')).toBeInTheDocument();
    expect(screen.getByText('Zeile 3 (Anna): Der Geburtstag ist kein gültiges Datum, Ungültige E-Mail: anna-invalid')).toBeInTheDocument();
    expect(screen.getByText('Zeile 4 ((empty)): Ungültige E-Mail: a$&b')).toBeInTheDocument();
  });
});
