import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import CalendarView from '../../components/calendar';
import en from '../../i18n/en.json';
import { buildMessages } from '../../lib/i18n';
import { useApp } from '../../contexts/AppContext';
import * as api from '../../lib/api';
import { CALENDAR_FOCUS_HANDOFF } from '../../lib/reminderMute';
import { handOff, peekHandoff } from '../../lib/viewHandoff';

jest.mock('../../contexts/AppContext', () => ({ useApp: jest.fn() }));
const mockToastSuccess = jest.fn();
const mockToastError = jest.fn();
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ success: mockToastSuccess, error: mockToastError }) }));
jest.mock('../../lib/api', () => ({
  apiCreateEvent: jest.fn(), apiUpdateEvent: jest.fn(), apiDeleteEvent: jest.fn(), apiGetEvents: jest.fn(),
  apiMuteEventReminder: jest.fn((id, scope) => Promise.resolve({ ok: true, data: { reminder_muted: scope } })),
  apiUnmuteEventReminder: jest.fn(() => Promise.resolve({ ok: true, data: { reminder_muted: null } })),
}));

const member = { user_id: 1, display_name: 'Alex' };
const event = { id: 1, title: 'Piano lesson', starts_at: '2026-05-04T14:00:00', ends_at: '2026-05-04T15:00:00', assigned_to: [1], description: 'Bring music', color: '#8052a3' };
function Harness({ initialEvents = [event], createRequest = null, ...overrides }) {
  const [events, setEvents] = useState(initialEvents);
  const [summary, setSummary] = useState({ next_events: [] });
  useApp.mockReturnValue({ familyId: 1, me: member, members: [member, { user_id: 2, display_name: 'Sam' }], messages: en, lang: 'en', weekStart: 'monday', timeFormat: '24h', isChild: false, demoMode: true, birthdays: [], loadDashboard: jest.fn(), events, setEvents, setRangeEvents: setEvents, summary, setSummary, ...overrides });
  // New events come from the global "+" (createRequest), as in AppShell.
  return <CalendarView createRequest={createRequest} onCreateHandled={() => {}} />;
}
const openEvent = () => fireEvent.click(screen.getByRole('button', { name: /Piano lesson/ }));
const openEditor = () => { openEvent(); fireEvent.click(screen.getByRole('button', { name: 'Edit', exact: true })); };
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
beforeEach(() => {
  jest.clearAllMocks();
  handOff('tribu_calendar_focus', '2026-05-04T12:00:00');
  api.apiGetEvents.mockResolvedValue({ ok: true, data: [event] });
  api.apiCreateEvent.mockResolvedValue({ ok: true, data: {} });
  api.apiUpdateEvent.mockResolvedValue({ ok: true, data: {} });
});

describe('Mockup calendar and event overlays', () => {
  it.each([['monday','Monday'],['sunday','Sunday']])('uses complete week rows with the %s preference and clickable adjacent days', (weekStart, firstDay) => {
    const { container } = render(<Harness weekStart={weekStart} />);
    expect(container.querySelectorAll('.tc-calendar-day')).toHaveLength(weekStart==='monday'?35:42);
    expect(container.querySelector('.tc-weekday')).toHaveTextContent(firstDay);
    fireEvent.click(container.querySelector('.tc-calendar-day.outside .tc-day-number'));
    expect(screen.getByRole('dialog')).toBeVisible();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create event' })).toBeVisible();
  });
  it('shows separately named birthdays and event icons in the same day', () => {
    const birthdays = [{id:11, contact_id:21, person_name:'Twin',month:5,day:4},{id:12,contact_id:22,person_name:'Twin',month:5,day:4}];
    const { container } = render(<Harness birthdays={birthdays} initialEvents={[{...event, icon:'soccer'}]} />);
    expect(container.querySelectorAll('.tc-calendar-event')).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: /Twin/ })).toHaveLength(2);
    expect(container.querySelector('.tc-calendar-event svg')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Piano lesson/ })).toHaveTextContent('⚽');
  });
  it.each([['All day', true], ['14:00', false]])('says %s in the text and tooltip of a month event', (label, all_day) => {
    render(<Harness initialEvents={[{ ...event, all_day }]} />);
    const button = screen.getByRole('button', { name: /Piano lesson/ });
    expect(button).toHaveTextContent(`${label} Piano lesson`);
    expect(button).toHaveAttribute('title', `Piano lesson · ${label}`);
  });
  it('localizes calendar event icon labels in month cells and editor options', () => {
    render(<Harness lang="de" messages={buildMessages('de')} initialEvents={[{ ...event, icon: 'swimming' }]} />);
    expect(screen.getByLabelText('Schwimmen')).toHaveTextContent('🏊');
    openEvent();
    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten', exact: true }));
    expect(screen.getByRole('option', { name: '🏊 Schwimmen' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Swimming/ })).not.toBeInTheDocument();
  });
  it('names the day an overlap ends on when it runs past midnight', () => {
    const late = [['14:00:00', 'Piano lesson'], ['23:00:00', 'Night bus']]
      .map(([time, title], id) => ({ ...event, id, title, starts_at: `2026-05-04T${time}`, ends_at: '2026-05-05T01:30:00' }));
    render(<Harness initialEvents={late} />);
    fireEvent.click(screen.getByRole('button', { name: 'Agenda' }));
    expect(screen.getByText('Overlap from 23:00 to 5/5/2026 01:30')).toBeVisible();
  });
  it('gives every member their own colour in the agenda, the details and the editor', () => {
    render(<Harness initialEvents={[{ ...event, assigned_to: [2] }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Agenda' }));
    const colours = () => new Set(screen.getAllByTitle('Sam').map((avatar) => avatar.style.background));
    expect(colours()).toEqual(new Set(['var(--member-5)']));
    fireEvent.click(document.querySelector('.ui-event-content'));
    expect(colours()).toEqual(new Set(['var(--member-5)']));
    fireEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }));
    expect(colours()).toEqual(new Set(['var(--member-5)']));
  });
  it('names overlaps between events and offers actions apart from the details', () => {
    render(<Harness initialEvents={[event, { ...event, id: 2, title: 'Dentist', starts_at: '2026-05-04T14:30:00', ends_at: '2026-05-04T16:00:00' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Agenda' }));
    const day = document.querySelector('.ui-agenda-day');
    expect(day.textContent.indexOf('Overlap from 14:30 to 15:00')).toBeGreaterThan(day.textContent.indexOf('Piano lesson'));
    // The time belongs to the button that opens the details.
    fireEvent.click(within(day).getByText('14:00'));
    expect(screen.getByRole('dialog', { name: 'Event' })).toHaveTextContent('Piano lesson');
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Close' })[0]);

    fireEvent.click(within(day).getByRole('button', { name: 'Options for: Piano lesson' }));
    const sheet = screen.getByRole('dialog', { name: 'Piano lesson' });
    expect(within(sheet).getByRole('button', { name: 'Duplicate event' })).toBeVisible();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Edit' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByDisplayValue('Piano lesson')).toBeVisible();
  });
  it('gives children the details but no actions', () => {
    render(<Harness isChild />);
    fireEvent.click(screen.getByRole('button', { name: 'Agenda' }));
    expect(screen.getByRole('button', { name: /Piano lesson/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Options for/ })).not.toBeInTheDocument();
  });
  it('filters the calendar by member and restores all events when toggled off', () => {
    render(<Harness initialEvents={[event,{...event,id:2,title:'Sam appointment',assigned_to:[2]}]} />);
    fireEvent.click(screen.getByRole('button',{name:'Sam',exact:true}));
    expect(screen.queryByRole('button',{name:/Piano lesson/})).not.toBeInTheDocument();
    expect(screen.getByRole('button',{name:/Sam appointment/})).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Sam',exact:true}));
    expect(screen.getByRole('button',{name:/Piano lesson/})).toBeVisible();
  });
  it('creates a dated event through a modal and displays it in the calendar', async () => {
    render(<Harness initialEvents={[]} createRequest={{ kind: 'event', id: 1 }} />);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('What is happening?')).toHaveFocus();
    expect(within(dialog).getByLabelText('Date')).toHaveValue('2026-05-04');
    fireEvent.change(within(dialog).getByLabelText('What is happening?'),{target:{value:'New plan'}});
    fireEvent.change(within(dialog).getByLabelText('Notes'),{target:{value:'Remember this'}});
    fireEvent.click(within(dialog).getByRole('button',{name:'Save',exact:true}));
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button',{name:/New plan/}));
    expect(screen.getByRole('dialog')).toHaveTextContent('Remember this');
  });
  it('edits from the week view and retains notes and multi-day dates', async () => {
    render(<Harness initialEvents={[{...event, ends_at:'2026-05-06T15:00:00'}]} />);
    fireEvent.click(screen.getByRole('button',{name:'Week',exact:true}));
    expect(screen.getAllByRole('button',{name:/Piano lesson/})).toHaveLength(3);
    fireEvent.click(screen.getAllByRole('button',{name:/Piano lesson/})[0]);
    fireEvent.click(screen.getByRole('button',{name:'Edit',exact:true}));
    expect(screen.getByLabelText('Notes')).toHaveValue('Bring music');
    expect(screen.getByLabelText('End date')).toHaveValue('2026-05-06');
    fireEvent.change(screen.getByLabelText('Date'),{target:{value:'2026-05-05'}});
    expect(screen.getByLabelText('End date')).toHaveValue('2026-05-07');
    fireEvent.change(screen.getByLabelText('What is happening?'),{target:{value:'Updated lesson'}});
    fireEvent.click(screen.getByRole('button',{name:'Save',exact:true}));
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getAllByRole('button',{name:/Updated lesson/})).toHaveLength(3);
  });
  const typeDate = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const saveDates = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(api.apiUpdateEvent).toHaveBeenCalled());
    const { starts_at, ends_at } = api.apiUpdateEvent.mock.calls[0][1];
    return [starts_at, ends_at];
  };
  it('follows a year while it is typed and keeps the overnight end', async () => {
    render(<Harness demoMode={false} initialEvents={[{ ...event, ends_at: '2026-05-05T01:30:00' }]} />);
    fireEvent.click(screen.getAllByRole('button', { name: /Piano lesson/ })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }));
    for (const year of ['0002', '0020', '0202', '2027']) {
      typeDate('Date', `${year}-05-04`);
      expect(screen.getByLabelText('Date')).toHaveValue(`${year}-05-04`);
      expect(screen.getByLabelText('End date')).toHaveValue(`${year}-05-05`);
    }
    expect(await saveDates()).toEqual(['2027-05-04T14:00:00', '2027-05-05T01:30:00']);
  });
  it.each([
    ['Date', ['2026-05-06T14:00:00', '2026-05-06T16:30:00']],
    ['End date', ['2026-05-04T14:00:00', '2026-05-06T16:30:00']],
  ])('leaves a half-typed %s in the field and keeps both times', async (label, expected) => {
    render(<Harness demoMode={false} initialEvents={[{ ...event, ends_at: '2026-05-04T16:30:00' }]} />);
    openEditor();
    typeDate(label, '');
    expect(screen.getByLabelText(label)).toHaveValue('');
    typeDate(label, '2026-05-06');
    typeDate(label, '20266-05-06');
    expect(screen.getByLabelText(label)).toHaveValue('2026-05-06');
    expect(await saveDates()).toEqual(expected);
  });
  it('keeps an end before the start at its distance while the year is typed', () => {
    render(<Harness />);
    openEditor();
    typeDate('End date', '2024-05-04');
    for (const year of ['0001', '0019', '0199', '1999']) typeDate('Date', `${year}-05-04`);
    expect(screen.getByLabelText('Date')).toHaveValue('1999-05-04');
    expect(screen.getByLabelText('End date')).toHaveValue('1997-05-04');
  });
  it('needs a start date but lets the end be cleared', async () => {
    render(<Harness demoMode={false} />);
    openEditor();
    typeDate('End date', '');
    typeDate('Date', '');
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    expect(screen.getByLabelText('Date')).toBeInvalid();
    expect(api.apiUpdateEvent).not.toHaveBeenCalled();
    typeDate('Date', '2026-05-06');
    expect(await saveDates()).toEqual(['2026-05-06T14:00:00', null]);
  });
  it('keeps a failed save open with the draft and permits a retry', async () => {
    api.apiUpdateEvent.mockResolvedValueOnce({ok:false,data:{detail:'failed'}}).mockResolvedValueOnce({ok:true,data:{}});
    render(<Harness demoMode={false} />);
    openEditor();
    fireEvent.change(screen.getByLabelText('What is happening?'),{target:{value:'Keep my draft'}});
    fireEvent.click(screen.getByRole('button',{name:'Save',exact:true}));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('What is happening?')).toHaveValue('Keep my draft');
    fireEvent.click(screen.getByRole('button',{name:'Save',exact:true}));
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.apiUpdateEvent).toHaveBeenCalledTimes(2);
  });
  it('validates end time before submitting and keeps the editor open', async () => {
    render(<Harness demoMode={false} />);openEditor();
    fireEvent.change(screen.getByLabelText('Until'),{target:{value:'13:00'}});
    fireEvent.click(screen.getByRole('button',{name:'Save',exact:true}));
    expect(screen.getByRole('alert')).toHaveTextContent('The end must be after the start.');
    expect(api.apiUpdateEvent).not.toHaveBeenCalled();
  });
  it('requires confirmation before deleting an event', async () => {
    render(<Harness />);openEditor();
    fireEvent.click(screen.getByRole('button',{name:'Delete',exact:true}));
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Delete this event?');
    fireEvent.click(screen.getByRole('button',{name:'Delete event',exact:true}));
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('button',{name:/Piano lesson/})).not.toBeInTheDocument();
  });
  it('keeps subscribed feed events read-only but allows independent duplication', () => {
    render(<Harness initialEvents={[{...event,source_type:'subscription'}]} />);openEvent();
    expect(screen.queryByRole('button',{name:'Edit',exact:true})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Duplicate event',exact:true}));
    expect(screen.getByLabelText('What is happening?')).toHaveValue('Piano lesson');
    expect(screen.getByLabelText('Notes')).toHaveValue('Bring music');
    expect(screen.getByRole('button',{name:'Save',exact:true})).toBeVisible();
  });
  it.each([
    ['subscribed feed name', { source_type: 'subscription', source_name: 'School feed' }, 'School feed', true],
    ['subscribed fallback', { source_type: 'subscription', source_name: '  ' }, en['module.calendar.source_subscription'], true],
    ['imported feed name', { source_type: 'import', source_name: 'Club.ics' }, 'Club.ics', false],
    ['imported fallback', { source_type: 'import', source_name: null }, en['module.calendar.source_import'], false],
    ['local event', { source_type: 'local', source_name: 'Hidden' }, null, false],
    ['birthday', { _isBirthday: true, source_type: 'subscription', source_name: 'Hidden' }, null, true],
  ])('shows event source in agenda card and details dialog for %s', (_case, overrides, expected, isReadonly) => {
    render(<Harness initialEvents={[{ ...event, ...overrides }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Agenda', exact: true }));
    if (expected) expect(screen.getByText(expected)).toBeVisible();
    else expect(screen.queryByText(/Hidden|Subscribed|Imported/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Piano lesson'));
    const dialog = within(screen.getByRole('dialog'));
    if (expected) expect(dialog.getByText(expected)).toBeVisible();
    else expect(dialog.queryByText(/Hidden|Subscribed|Imported/)).not.toBeInTheDocument();
    expect(Boolean(dialog.queryByText(en['module.calendar.source_readonly_hint']))).toBe(Boolean(expected && isReadonly));
    expect(Boolean(dialog.queryByRole('button', { name: 'Edit', exact: true }))).toBe(!isReadonly);
  });
  it('does not expose mutations to children', () => {
    render(<Harness isChild />);openEvent();
    expect(screen.queryByRole('button',{name:'Create event'})).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Edit',exact:true})).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Duplicate event',exact:true})).not.toBeInTheDocument();
  });
  it.each(['import', 'subscription'])('lets adults assign (including all), clear and retry %s feed events in details', async (sourceType) => {
    const feedEvent = { ...event, source_type: sourceType, source_name: 'School feed' };
    api.apiGetEvents.mockResolvedValue({ ok: true, data: [feedEvent] });
    render(<Harness demoMode={false} initialEvents={[feedEvent]} />);
    await waitFor(() => expect(api.apiGetEvents).toHaveBeenCalled());
    openEvent();
    const dialog = within(screen.getByRole('dialog'));
    const group = dialog.getByRole('group', { name: en['module.calendar.assign_to'] });
    const save = dialog.getByRole('button', { name: 'Save', exact: true });
    expect(save).toBeDisabled();

    fireEvent.click(within(group).getByRole('button', { name: 'Everyone', exact: true }));
    expect(save).toBeEnabled();
    await act(async () => { fireEvent.click(save); });
    expect(api.apiUpdateEvent).toHaveBeenLastCalledWith(1, { assigned_to: 'all' });
    expect(save).toBeDisabled();

    // Removing everyone sends an empty list and clears assignment.
    fireEvent.click(within(group).getByRole('button', { name: 'Everyone', exact: true }));
    await act(async () => { fireEvent.click(save); });
    expect(api.apiUpdateEvent).toHaveBeenLastCalledWith(1, { assigned_to: [] });
    expect(save).toBeDisabled();

    // Failed save (network error for import, HTTP error for subscription) surfaces alert and allows retry.
    if (sourceType === 'import') api.apiUpdateEvent.mockRejectedValueOnce(new Error('offline'));
    else api.apiUpdateEvent.mockResolvedValueOnce({ ok: false, data: { detail: 'Update failed' } });
    fireEvent.click(within(group).getByRole('button', { name: 'Sam', exact: true }));
    await act(async () => { fireEvent.click(save); });
    expect(dialog.getByRole('alert')).toHaveTextContent(sourceType === 'import' ? en['toast.error'] : 'Update failed');
    expect(within(group).getByRole('button', { name: 'Sam', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await act(async () => { fireEvent.click(save); });
    expect(api.apiUpdateEvent).toHaveBeenLastCalledWith(1, { assigned_to: [2] });
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('asks before people chosen for a feed event but not saved are lost', async () => {
    const feedEvent = { ...event, source_type: 'subscription', source_name: 'School feed' };
    render(<Harness initialEvents={[feedEvent]} />);
    openEvent();
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Sam', exact: true }));
    fireEvent.click(dialog.getAllByRole('button', { name: 'Close', exact: true }).at(-1));
    fireEvent.click(dialog.getByRole('button', { name: en.discard_changes_keep }));
    await act(async () => { fireEvent.click(dialog.getByRole('button', { name: 'Save', exact: true })); });
    fireEvent.click(dialog.getAllByRole('button', { name: 'Close', exact: true })[0]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it.each([
    ['children on feed events', { isChild: true }, { source_type: 'subscription', source_name: 'School feed' }],
    ['children on imported events', { isChild: true }, { source_type: 'import', source_name: 'Waste.ics' }],
    ['adults on local events', { isChild: false }, { source_type: 'local' }],
  ])('keeps assignment display read-only for %s', (_label, harnessProps, overrides) => {
    render(<Harness {...harnessProps} initialEvents={[{ ...event, ...overrides }]} />);
    openEvent();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('group', { name: en['module.calendar.assign_to'] })).not.toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: 'Save', exact: true })).not.toBeInTheDocument();
    expect(dialog.getByText('Alex')).toBeVisible();
  });
  it('lets adults edit imported recurring series via the editor', async () => {
    const importedSeries = {
      ...event, source_type: 'import', source_name: 'Waste.ics', is_recurring: true, recurrence: 'weekly',
      series_starts_at: '2026-04-27T14:00:00', series_ends_at: '2026-04-27T15:00:00', occurrence_date: '2026-05-04',
    };
    api.apiGetEvents.mockResolvedValue({ ok: true, data: [importedSeries] });
    render(<Harness demoMode={false} initialEvents={[importedSeries]} />);
    await waitFor(() => expect(api.apiGetEvents).toHaveBeenCalled());
    openEditor();
    fireEvent.click(screen.getByRole('button', { name: en['module.calendar.delete_all'], exact: true }));
    expect(screen.getByLabelText('Date')).toHaveValue('2026-04-27');
    fireEvent.change(screen.getByLabelText('What is happening?'), { target: { value: 'Bin collection' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(api.apiUpdateEvent).toHaveBeenCalledWith(1, expect.objectContaining({ title: 'Bin collection' })));
  });
  it('does not submit twice while a save is pending', async () => {
    let resolve;
    api.apiUpdateEvent.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    render(<Harness demoMode={false} />);openEditor();
    const form = screen.getByLabelText('What is happening?').closest('form');
    fireEvent.submit(form);fireEvent.submit(form);
    expect(api.apiUpdateEvent).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
    resolve({ok:true,data:{}});
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
  it('offers separate occurrence and series deletion for recurring events', async () => {
    const recurring = {...event, is_recurring:true, recurrence:'weekly', occurrence_date:'2026-05-04'};
    api.apiDeleteEvent.mockResolvedValue({ok:true});
    api.apiGetEvents.mockResolvedValue({ok:true,data:[recurring]});
    render(<Harness demoMode={false} initialEvents={[recurring]} />);openEditor();
    fireEvent.click(screen.getByRole('button',{name:en['module.calendar.delete_all'],exact:true}));
    fireEvent.click(screen.getByRole('button',{name:'Delete',exact:true}));
    fireEvent.click(screen.getByRole('button',{name:en['module.calendar.delete_this_only'],exact:true}));
    await waitFor(()=>expect(api.apiDeleteEvent).toHaveBeenCalledWith(1,'2026-05-04'));
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('asks single vs all for recurring edits, keeps A1 for all, and skips scope for exceptions/splits', async () => {
    const recurring = {
      ...event, source_type: 'local', is_recurring: true, recurrence: 'weekly', location: 'Hall 1',
      series_starts_at: '2026-04-27T14:00:00', series_ends_at: '2026-04-27T15:00:00',
      created_by_user_id: 1, occurrence_date: '2026-05-04',
    };
    const exception = { ...event, id: 55, title: 'Moved lesson', source_type: 'local', is_recurring: false, recurrence: null, recurrence_id: '2026-05-04T14:00:00' };
    const split = { ...recurring, id: 66, title: 'Split lesson', recurrence_id: '2026-05-04T14:00:00' };
    api.apiGetEvents.mockResolvedValue({ ok: true, data: [recurring, exception, split] });
    render(<Harness demoMode={false} initialEvents={[recurring, exception, split]} />);
    await waitFor(() => expect(api.apiGetEvents).toHaveBeenCalled());

    // Scope dialog has only Cancel / Only this event / All events.
    openEditor();
    const scopeDialog = screen.getByRole('dialog');
    expect(within(scopeDialog).getAllByRole('button').map((b) => b.textContent).filter(Boolean)).toEqual([
      en.cancel, en['module.calendar.delete_this_only'], en['module.calendar.delete_all'],
    ]);

    // Single occurrence: uses occurrence date, hides series warning, recurrence and remind_only_me.
    fireEvent.click(within(scopeDialog).getByRole('button', { name: en['module.calendar.delete_this_only'], exact: true }));
    expect(screen.getByLabelText('Date')).toHaveValue('2026-05-04');
    expect(screen.queryByText(en['module.calendar.edit_recurring_warning'])).not.toBeInTheDocument();
    expect(screen.queryByLabelText(en['module.calendar.recurring'])).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: en['module.calendar.remind_only_me'] })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'Hall 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(api.apiUpdateEvent).toHaveBeenCalledWith(1, expect.objectContaining({ occurrence_start: '2026-05-04T14:00:00', location: 'Hall 2' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // All events: keeps A1 series_starts_at, warning and recurrence.
    openEditor();
    fireEvent.click(screen.getByRole('button', { name: en['module.calendar.delete_all'], exact: true }));
    expect(screen.getByLabelText('Date')).toHaveValue('2026-04-27');
    expect(screen.getByText(en['module.calendar.edit_recurring_warning'])).toBeVisible();
    expect(screen.getByLabelText(en['module.calendar.recurring'])).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }));

    // Existing exception and THISANDFUTURE split skip scope dialog; exception hides recurrence.
    for (const [label, hasRecurrence] of [['Moved lesson', false], ['Split lesson', true]]) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(label) }));
      fireEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }));
      expect(screen.getByLabelText('What is happening?')).toHaveValue(label);
      expect(Boolean(screen.queryByLabelText(en['module.calendar.recurring']))).toBe(hasRecurrence);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
    }
  });

  it('uses the same member color in month, week and day details and respects overrides', () => {
    const coloredMembers = [{...member, color:'#06b6d4'}, {user_id:2,display_name:'Sam',color:'#f43f5e'}];
    const { container } = render(<Harness members={coloredMembers} initialEvents={[{...event,color:null}]} />);
    expect(screen.getByRole('button',{name:/Piano lesson/}).style.getPropertyValue('--event-color')).toBe('#06b6d4');
    fireEvent.click(screen.getByRole('button',{name:'Week',exact:true}));
    expect(screen.getByRole('button',{name:/Piano lesson/}).style.getPropertyValue('--event-color')).toBe('#06b6d4');
    fireEvent.click(screen.getByRole('button',{name:'Month',exact:true}));
    fireEvent.click(screen.getByRole('button',{name:'Monday, May 4, 2026',exact:true}));
    expect(container.querySelector('.tc-event-dot').style.getPropertyValue('--event-color')).toBe('#06b6d4');
  });
  it('creates automatic member colors by default and allows a manual override', async () => {
    render(<Harness demoMode={false} createRequest={{ kind: 'event', id: 1 }} />);
    expect(screen.getByRole('button',{name:'Family colors',exact:true})).toHaveAttribute('aria-pressed','true');
    fireEvent.change(screen.getByLabelText('What is happening?'),{target:{value:'Automatic plan'}});
    fireEvent.click(screen.getByRole('checkbox',{name:'Sam',exact:true}));
    fireEvent.click(screen.getByRole('button',{name:'Save',exact:true}));
    await waitFor(()=>expect(api.apiCreateEvent).toHaveBeenCalledWith(expect.objectContaining({color:null,assigned_to:[1,2]})));
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    openEditor();
    expect(screen.getByRole('button',{name:'Family colors',exact:true})).toHaveAttribute('aria-pressed','false');
    fireEvent.click(screen.getByRole('button',{name:'Green',exact:true}));
    fireEvent.click(screen.getByRole('button',{name:'Save',exact:true}));
    await waitFor(()=>expect(api.apiUpdateEvent).toHaveBeenCalledWith(1,expect.objectContaining({color:'#759c5d'})));
  });

});

it('shows a multi-day event on each intersecting day, excluding its midnight end', () => {
  const { container } = render(<Harness initialEvents={[{...event, ends_at:'2026-05-07T00:00:00'}]} />);
  expect(container.querySelectorAll('.tc-calendar-event')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button',{name:'Week',exact:true}));
  expect(container.querySelectorAll('.tc-week-item')).toHaveLength(3);
});

describe('My reminder in the calendar', () => {
  const swim = {
    ...event, id: 7, family_id: 1, title: 'Swimming', all_day: false, recurrence: 'weekly', is_recurring: true,
    created_by_user_id: 1, remind_only_creator: false, reminder_muted: null,
  };
  const link = { eventId: 7, familyId: 1, at: '2026-05-04T14:00:00', repeats: true, choose: true };
  const loaded = async (events = [swim], props = {}) => {
    api.apiGetEvents.mockResolvedValue({ ok: true, data: events });
    render(<Harness initialEvents={events} demoMode={false} {...props} />);
    await waitFor(() => expect(api.apiGetEvents).toHaveBeenCalled());
  };
  const openSwim = () => {
    fireEvent.click(screen.getAllByRole('button', { name: /Swimming/ })[0]);
    return within(screen.getByRole('dialog'));
  };
  const choiceFocused = async () => {
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Swimming' })).toBeInTheDocument();
    await waitFor(() => expect(dialog.getByRole('radio', { name: 'On' })).toHaveFocus());
  };

  it('lets a child without edit rights take themselves off all repetitions and back on', async () => {
    await loaded([swim], { isChild: true, me: { user_id: 3, display_name: 'Cleo' } });
    const dialog = openSwim();
    expect(dialog.queryByRole('button', { name: 'Edit', exact: true })).not.toBeInTheDocument();
    // Opening the event does not land on the choice.
    expect(dialog.getByRole('radio', { name: 'On' })).not.toHaveFocus();

    await act(async () => { fireEvent.click(dialog.getByRole('radio', { name: 'Off for all repetitions' })); });
    expect(api.apiMuteEventReminder).toHaveBeenCalledWith(7, 'series', '2026-05-04T14:00:00');
    expect(dialog.getByRole('radio', { name: 'Off for all repetitions' })).toBeChecked();
    expect(mockToastSuccess).toHaveBeenCalledWith('Reminder off for all repetitions');
    // The other occurrences change too, so the range is loaded again.
    await waitFor(() => expect(api.apiGetEvents.mock.calls.length).toBeGreaterThan(1));

    await act(async () => { fireEvent.click(dialog.getByRole('radio', { name: 'On' })); });
    expect(api.apiUnmuteEventReminder).toHaveBeenCalledWith(7, '2026-05-04T14:00:00');
  });

  it('says that leaving "all repetitions off" brings the others back', async () => {
    await loaded([{ ...swim, reminder_muted: 'series' }]);
    const group = openSwim().getByRole('group', { name: 'My reminder' });
    expect(group).toHaveAccessibleDescription(
      'Only your own reminder changes, not who takes part. On and Off for this one both bring back the reminders for the other repetitions.',
    );
    await act(async () => { fireEvent.click(within(group).getByRole('radio', { name: 'Off for this one' })); });
    expect(group).toHaveAccessibleDescription('Only your own reminder changes, not who takes part.');
  });

  it('shows a mute made in the notification panel', async () => {
    await loaded();
    act(() => {
      window.dispatchEvent(new CustomEvent('tribu:reminder-mute-changed', {
        detail: { eventId: 7, at: '2026-05-04T14:00:00', state: 'series', repeats: false },
      }));
    });
    expect(openSwim().getByRole('radio', { name: 'Off for all repetitions' })).toBeChecked();
  });

  const sendLink = (target, focusAt = null) => act(() => {
    if (focusAt) handOff(CALENDAR_FOCUS_HANDOFF, focusAt);
    handOff('tribu_calendar_event', JSON.stringify(target));
    window.dispatchEvent(new Event('tribu:open-event'));
  });

  it.each([
    ['when the calendar opens', true],
    ['when it arrives while the calendar is open', false],
  ])('opens a reminder link with the choice in focus %s', async (_, early) => {
    const otherOccurrence = { ...swim, starts_at: '2026-05-11T14:00:00', ends_at: '2026-05-11T15:00:00' };
    if (early) handOff('tribu_calendar_event', JSON.stringify(link));
    await loaded([otherOccurrence, swim]);
    if (!early) sendLink(link, '2026-05-04T14:00:00');
    await choiceFocused();
    expect(within(screen.getByRole('dialog')).getByText(/May 4, 2026/)).toBeInTheDocument();
    expect(peekHandoff(CALENDAR_FOCUS_HANDOFF)).toBeNull();
    if (early) expect(api.apiGetEvents).toHaveBeenCalledTimes(1);
  });

  it('reloads an already-loaded day before reporting a deleted event and ignores range errors', async () => {
    let resolveReload;
    await loaded([swim]);
    api.apiGetEvents.mockImplementationOnce(() => new Promise((resolve) => { resolveReload = resolve; }));

    sendLink({ ...link, choose: false });
    await waitFor(() => expect(resolveReload).toBeDefined());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();

    await act(async () => { resolveReload({ ok: true, data: [] }); });
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(en['error.EVENT_NOT_FOUND']));

    mockToastError.mockClear();
    api.apiGetEvents.mockResolvedValueOnce({ ok: false, data: null });
    sendLink({ ...link, choose: false });
    await screen.findByRole('alert');
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('cancels a pending event link if the user navigates away while loading', async () => {
    let resolveTarget;
    await loaded([swim]);
    api.apiGetEvents.mockImplementationOnce(() => new Promise((resolve) => { resolveTarget = resolve; }));

    sendLink({ ...link, at: '2027-03-16T14:00:00', choose: false });
    await waitFor(() => expect(resolveTarget).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: en['aria.next_month'] }));
    await act(async () => { resolveTarget({ ok: true, data: [] }); });
    expect(mockToastError).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('leaves a link of another family alone (opening it switches family first)', async () => {
    handOff('tribu_calendar_event', JSON.stringify({ ...link, familyId: 2 }));
    await loaded();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('optional display context control', () => {
  const holiday = { ...event, all_day: true, starts_at: '2026-05-04T00:00:00', ends_at: '2026-05-05T00:00:00' };
  const label = en['module.calendar.display_as_context'];
  it('allows an adult to opt in on an existing all-day event, without changing its schedule', async () => {
    api.apiGetEvents.mockResolvedValue({ ok: true, data: [holiday] });
    render(<Harness initialEvents={[holiday]} demoMode={false} />);
    openEditor();
    const check = screen.getByRole('checkbox', { name: label });
    expect(check).not.toBeChecked();
    fireEvent.click(check);
    expect(check).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(api.apiUpdateEvent).toHaveBeenCalledWith(1, expect.objectContaining({ display_as_context: true })));
    expect(api.apiUpdateEvent.mock.calls[0][1]).not.toHaveProperty('all_day');
  });
  it('keeps the option hidden for timed events', () => {
    render(<Harness />);
    openEditor();
    expect(screen.queryByRole('checkbox', { name: label })).not.toBeInTheDocument();
  });
  it('allows the local context preference on a read-only subscription without editing the feed', async () => {
    const feed = { ...holiday, source_type: 'subscription', source_name: 'School feed' };
    api.apiGetEvents.mockResolvedValue({ ok: true, data: [feed] });
    render(<Harness initialEvents={[feed]} demoMode={false} />);
    openEvent();
    fireEvent.click(screen.getByRole('checkbox', { name: label }));
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(api.apiUpdateEvent).toHaveBeenCalledWith(1, { display_as_context: true }));
  });
});
