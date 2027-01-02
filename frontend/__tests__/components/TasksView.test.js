import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import TasksView from '../../components/TasksView';

const mockToggleTask = jest.fn();
const mockDeleteTask = jest.fn();
const mockPostponeTask = jest.fn();
const mockOpenEdit = jest.fn();
const mockOpenCreate = jest.fn();
const mockSetAssigneeFilter = jest.fn();
const mockSetHighPriorityOnly = jest.fn();
let mockIsChild = false;
let mockTaskOverrides = {};
let mockAppOverrides = {};

jest.mock('../../contexts/AppContext', () => ({
  useApp: () => ({
    members: [{ user_id: 10, display_name: 'Max' }, { user_id: 11, display_name: 'Anna' }],
    messages: {
      'module.tasks.name': 'Aufgaben',
      'module.tasks.all': 'Alle',
      'module.tasks.done': 'Erledigt',
      'module.tasks.overdue': 'Überfällig',
      'module.tasks.group_today': 'Heute',
      'module.tasks.group_upcoming': 'Demnächst',
      'module.tasks.group_no_date': 'Ohne Datum',
      'module.tasks.priority.high': 'Hoch',
      'module.tasks.recurrence.weekly': 'Wöchentlich',
      'module.tasks.new_task': 'Neue Aufgabe',
      'module.tasks.postpone': 'Verschieben',
      'module.tasks.postpone_tomorrow': 'Morgen',
      'module.tasks.actions': 'Aktionen für {title}',
      'module.tasks.edit': 'Bearbeiten',
      'module.tasks.delete_task': 'Aufgabe löschen',
      'module.tasks.delete_recurring_task': 'Aufgabe und künftige Wiederholungen löschen',
      'module.tasks.filter_assignee': 'Nach Person filtern',
      'module.tasks.since': 'Seit {date}',
      'module.tasks.more': '{count} weitere Aufgaben',
      'module.rewards.less': 'Weniger',
      'module.duties.title': 'Wochendienste',
      'view_load_error': 'Konnte nicht geladen werden.',
      'view_load_retry': 'Erneut versuchen',
      loading: 'Wird geladen',
      'module.tasks.filter_high_priority': 'Nur hohe Priorität',
      'module.tasks.no_high_priority': 'Keine offenen Aufgaben mit hoher Priorität',
      'module.tasks.all_done': 'Alles erledigt.',
      'module.tasks.add_first': 'Erste Aufgabe erstellen',
      'aria.mark_task': 'Aufgabe abhaken: {title}',
      'aria.edit_task': 'Aufgabe bearbeiten: {title}',
    },
    lang: 'de',
    timeFormat: '24h',
    isChild: mockIsChild,
    ...mockAppOverrides,
  }),
}));

jest.mock('../../hooks/useTasks', () => ({
  useTasks: () => ({
    assigneeFilter: '',
    setAssigneeFilter: mockSetAssigneeFilter,
    highPriorityOnly: false,
    setHighPriorityOnly: mockSetHighPriorityOnly,
    visibleTasks: [
      { id: 1, title: 'Buy milk', status: 'open', priority: 'normal', description: 'From the store' },
      { id: 2, title: 'Clean house', status: 'done', priority: 'high', recurrence: 'weekly', assigned_to_user_id: 10 },
      { id: 3, title: 'Date only', status: 'open', priority: 'low', due_date: '2099-12-31T00:00:00', due_is_date: true },
      { id: 4, title: 'Late one', status: 'open', priority: 'high', due_date: '2000-01-01T18:00:00', recurrence: 'weekly', assigned_to_user_id: 11 },
    ],
    toggleTask: mockToggleTask,
    deleteTask: mockDeleteTask,
    postponeTask: mockPostponeTask,
    editingTask: null,
    creating: false,
    editForm: {},
    setEditForm: jest.fn(),
    openCreate: mockOpenCreate,
    openEdit: mockOpenEdit,
    closeEdit: jest.fn(),
    createTask: jest.fn(),
    updateTask: jest.fn(),
    ...mockTaskOverrides,
  }),
}));

// The action sheet uses <dialog>, which jsdom does not implement.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
});

describe('TasksView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsChild = false;
    mockTaskOverrides = {};
    mockAppOverrides = {};
  });

  it('groups open tasks by due date and folds the done ones away', () => {
    render(<TasksView />);
    const groups = screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'));
    expect(groups).toEqual(['Überfällig', 'Demnächst', 'Ohne Datum', 'Erledigt']);
    expect(screen.getByText('Buy milk')).toBeInTheDocument();
    expect(screen.queryByText('Clean house')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Erledigt/ }));
    expect(screen.getByText('Clean house')).toBeInTheDocument();
  });

  it('keeps rows calm: priority only when high, dates without midnight, no description', () => {
    render(<TasksView />);
    const late = screen.getByText('Late one').closest('.task-row');
    expect(late).toHaveTextContent('Hoch');
    expect(late).toHaveTextContent('Wöchentlich');
    expect(within(late).getByRole('img', { name: 'Anna' })).toBeInTheDocument();
    expect(late.querySelector('.task-row-due.overdue')).toBeInTheDocument();
    const dateOnly = screen.getByText('Date only').closest('.task-row');
    expect(dateOnly).not.toHaveTextContent(/Niedrig|Low/);
    expect(dateOnly.querySelector('.task-row-due')).not.toHaveTextContent(/00:00|12:00 AM/);
    expect(screen.queryByText('From the store')).not.toBeInTheDocument();
    expect(document.querySelector('.task-edit-btn, .task-delete-btn')).toBeNull();
  });

  it('checks a task, opens it for editing and offers postpone, edit and delete', () => {
    render(<TasksView />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Aufgabe abhaken: Buy milk' }));
    expect(mockToggleTask).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));

    fireEvent.click(screen.getByRole('button', { name: 'Aufgabe bearbeiten: Buy milk' }));
    expect(mockOpenEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));

    fireEvent.click(screen.getByRole('button', { name: 'Aktionen für Buy milk' }));
    const sheet = screen.getByRole('dialog');
    fireEvent.click(within(sheet).getByRole('button', { name: /Morgen/ }));
    expect(mockPostponeTask).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 'tomorrow');

    fireEvent.click(screen.getByRole('button', { name: 'Aktionen für Buy milk' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Aufgabe löschen/ }));
    expect(mockDeleteTask).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Aufgabe löschen/ }));
    expect(mockDeleteTask).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    fireEvent.click(screen.getByRole('button', { name: 'Aktionen für Late one' }));
    expect(screen.getByRole('button', { name: 'Aufgabe und künftige Wiederholungen löschen' })).toBeVisible();
  });

  it('filters by person and creates tasks from one button', () => {
    render(<TasksView />);
    fireEvent.click(screen.getByRole('button', { name: /Anna/ }));
    expect(mockSetAssigneeFilter).toHaveBeenCalledWith('11');
    const highToggle = screen.getByRole('button', { name: 'Nur hohe Priorität' });
    expect(highToggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(highToggle);
    expect(mockSetHighPriorityOnly).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: /Neue Aufgabe/ }));
    expect(mockOpenCreate).toHaveBeenCalled();
    expect(document.querySelector('.quick-add-input')).toBeNull();
  });

  it('lets children tick off tasks but not edit, postpone or create', () => {
    mockIsChild = true;
    render(<TasksView />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Aufgabe abhaken: Buy milk' }));
    expect(mockToggleTask).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    expect(screen.getByRole('button', { name: 'Nur hohe Priorität' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('button', { name: 'Aufgabe bearbeiten: Buy milk' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aktionen für Buy milk' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Neue Aufgabe/ })).not.toBeInTheDocument();
  });

  it.each([
    ['no matching tasks', []],
    ['only done high-priority tasks', [{ id: 2, title: 'Clean house', status: 'done', priority: 'high' }]],
  ])('shows priority empty state for %s and lets users turn the filter off', (_, visibleTasks) => {
    mockTaskOverrides = { highPriorityOnly: true, visibleTasks };
    render(<TasksView />);
    expect(screen.getByText('Keine offenen Aufgaben mit hoher Priorität')).toBeInTheDocument();
    expect(screen.queryByText('Alles erledigt.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Erste Aufgabe erstellen' })).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Nur hohe Priorität' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    expect(mockSetHighPriorityOnly).toHaveBeenCalledWith(false);
  });

  it('opens the task dialog when "New task" comes from the + sheet', () => {
    const handled = jest.fn();
    render(<TasksView createRequest={{ kind: 'task', id: 1 }} onCreateHandled={handled} />);
    expect(mockOpenCreate).toHaveBeenCalled();
    expect(handled).toHaveBeenCalled();
  });

  // Demo tasks carry a time zone, the API sends local wall times.
  it('shows the local time of a task due today, whatever its notation', () => {
    const due = new Date();
    due.setHours(23, 58, 0, 0);
    const local = `${due.toLocaleDateString('en-CA')}T23:58:00`;
    const task = { status: 'open', priority: 'normal' };
    mockTaskOverrides = { visibleTasks: [
      { ...task, id: 1, title: 'Zoned', due_date: due.toISOString() },
      { ...task, id: 2, title: 'Local', due_date: local },
    ] };
    render(<TasksView />);
    for (const title of ['Zoned', 'Local']) {
      expect(screen.getByText(title).closest('.task-row').querySelector('.task-row-due')).toHaveTextContent(/^23:58$/);
    }
  });

  it('on phones shows the next four upcoming tasks and the rest on request', () => {
    mockAppOverrides = { isMobile: true };
    mockTaskOverrides = { visibleTasks: Array.from({ length: 7 }, (_, index) => (
      { id: index, title: `Task ${index}`, status: 'open', priority: 'normal', due_date: `2099-01-0${index + 1}T09:00:00` }
    )).reverse() };
    render(<TasksView />);
    const group = screen.getByRole('region', { name: 'Demnächst' });
    expect(group.querySelector('.task-group-count')).toHaveTextContent('7');
    expect(within(group).getAllByRole('checkbox').map((item) => item.getAttribute('aria-label'))).toEqual(
      [0, 1, 2, 3].map((id) => `Aufgabe abhaken: Task ${id}`),
    );
    const more = within(group).getByRole('button', { name: '3 weitere Aufgaben' });
    fireEvent.click(more);
    expect(within(group).getAllByRole('checkbox')).toHaveLength(7);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(more).toHaveAccessibleName('Weniger');
    fireEvent.click(more);
    expect(within(group).getAllByRole('checkbox')).toHaveLength(4);
  });

  it('on phones keeps every filter, the person picker and creating in one bar', () => {
    mockAppOverrides = { isMobile: true };
    render(<TasksView />);
    const picker = screen.getByRole('combobox', { name: 'Nach Person filtern' });
    expect(within(picker).getAllByRole('option').map((option) => option.textContent)).toEqual(['Alle', 'Max', 'Anna']);
    fireEvent.change(picker, { target: { value: '11' } });
    expect(mockSetAssigneeFilter).toHaveBeenCalledWith('11');
    fireEvent.change(picker, { target: { value: '' } });
    expect(mockSetAssigneeFilter).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: 'Neue Aufgabe' }));
    expect(mockOpenCreate).toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('sr-only');
  });

  it.each([
    ['loading', 'status', 'Wird geladen'],
    ['failed', 'alert', null],
  ])('does not call the list empty while it is %s', (state, role, name) => {
    const loadTasks = jest.fn();
    mockAppOverrides = { loadState: { tasks: state }, loadTasks };
    mockTaskOverrides = { visibleTasks: [] };
    render(<TasksView />);
    expect(screen.getByRole(role, name ? { name } : undefined)).toBeInTheDocument();
    expect(screen.queryByText('Alles erledigt.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Erste Aufgabe erstellen' })).not.toBeInTheDocument();
    if (state === 'failed') {
      fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
      expect(loadTasks).toHaveBeenCalled();
    }
  });
});
