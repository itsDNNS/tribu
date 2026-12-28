import { useCallback, useState } from 'react';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import MealPlansView from '../../components/MealPlansView';
import RecipesView from '../../components/RecipesView';
import NewSheet from '../../components/responsive/NewSheet';
import ShoppingView from '../../components/ShoppingView';
import TasksView from '../../components/TasksView';
import TodayView from '../../components/today/TodayView';
import { formatIsoDate } from '../../hooks/useMealPlans';
import { useRewards } from '../../hooks/useRewards';
import { UNDO_WINDOW_MS } from '../../lib/undo';
import * as api from '../../lib/api';
import { ActionProviders, buildMockAppState, buildTestMessages, setMockAppState } from '../test-utils';

jest.mock('../../lib/api');
jest.mock('../../contexts/AppContext', () => ({ useApp: () => require('../test-utils').getMockAppState() }));
jest.mock('../../hooks/useWebSocket', () => ({ useWebSocket: () => ({ connected: true }) }));

const VIEWS = {
  shopping: ShoppingView, tasks: TasksView, meals: MealPlansView, recipes: RecipesView, today: TodayView,
  capture: () => <NewSheet onClose={() => {}} onCreate={() => {}} />, other: () => <h1>Elsewhere</h1>,
};
const messages = buildTestMessages();
let app;
let server;

// Real views, hooks and toasts on top of app state that outlives the view.
function Harness({ demoMode }) {
  const [view, setView] = useState('shopping');
  const [familyId, setFamilyId] = useState('1');
  const [me, setMe] = useState({ id: 1, user_id: 1, display_name: 'Dana' });
  const [tasks, setTasks] = useState(server.tasks);
  const [shoppingLists, setShoppingLists] = useState(server.lists);
  const loadTasks = useCallback(async () => { if (!demoMode) setTasks(server.tasks); }, [demoMode]);
  const loadShoppingLists = useCallback(async () => { if (!demoMode) setShoppingLists(server.lists); }, [demoMode]);
  app = setMockAppState(buildMockAppState({
    messages, me, familyId, demoMode, tasks, setTasks, shoppingLists, setShoppingLists, loadTasks, loadShoppingLists,
    setView, setFamilyId, setMe, members: [], mealPlans: server.mealPlans, loadState: {},
    quickCaptureInbox: server.notes, beforeLogoutRef: server.beforeLogoutRef,
  }));
  const View = VIEWS[view];
  return <ActionProviders><View /></ActionProviders>;
}

const go = (view) => act(async () => app.setView(view));
const wait = (ms) => act(async () => { jest.advanceTimersByTime(ms); });
const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const product = (name) => screen.queryAllByRole('checkbox', { name: new RegExp(`^${name},`) });
const removals = () => api.apiDeleteShoppingItem.mock.calls.map(([id]) => id);
const task = (title) => screen.queryByRole('checkbox', { name: `Mark task: ${title}` });

async function removeProduct(name) {
  await press(`Details for ${name}`);
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' })); });
}

async function removeTask(title) {
  await press(`Actions for ${title}`);
  await press('Delete task');
  await press('Delete task');
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  const items = [['Bananas', 11], ['Milk', 12]].map(([name, id]) => ({ id, list_id: 10, name, spec: null, notes: null, checked: false }));
  server = {
    items,
    mealPlans: [],
    notes: [{ id: 7, text: 'Bananas' }],
    beforeLogoutRef: { current: null },
    lists: [{ id: 10, name: 'Weekly', item_count: 2, checked_count: 0, items }, { id: 20, name: 'Drugstore', item_count: 0, checked_count: 0, items: [] }],
    tasks: ['Bins', 'Taxes', 'Bath', 'Car'].map((title, index) => ({ id: index + 1, title, status: 'open', priority: 'normal' })),
  };
  Object.values(api).forEach((call) => call.mockResolvedValue?.({ ok: true, data: [] }));
  api.apiGetShoppingItems.mockImplementation(async (listId) => ({ ok: true, data: server.items.filter((item) => item.list_id === listId) }));
  api.apiGetShoppingLists.mockImplementation(async () => ({ ok: true, data: server.lists }));
  // Like the server: an article that no longer is as it was seen stays. Only what survives JSON is compared.
  api.apiDeleteShoppingItem.mockImplementation(async (id, body) => {
    const item = server.items.find((entry) => entry.id === id);
    const seen = JSON.parse(JSON.stringify(body)).expected_state;
    if (Object.keys(seen).some((key) => seen[key] !== item[key])) return { ok: false, status: 409 };
    server.items = server.items.filter((entry) => entry !== item);
    return { ok: true };
  });
  api.apiDeleteTask.mockImplementation(async (id) => {
    server.tasks = server.tasks.filter((entry) => entry.id !== id);
    return { ok: true };
  });
  api.apiUpdateTask.mockImplementation(async (id, change) => {
    server.tasks = server.tasks.map((entry) => (entry.id === id ? { ...entry, ...change } : entry));
    return { ok: true };
  });
});
afterEach(() => jest.useRealTimers());

async function open(view, demoMode = false) {
  render(<Harness demoMode={demoMode} />);
  await go(view);
}

describe.each([['demo', true], ['server', false]])('shopping deletion, %s', (_name, demoMode) => {
  test.each([[1000], [UNDO_WINDOW_MS + 1000]])('stays deleted when the view changes after %i ms', async (delay) => {
    await open('shopping', demoMode);
    await removeProduct('Bananas');
    await wait(delay);
    await go('other');
    await go('shopping');
    expect(product('Bananas')).toHaveLength(0);

    await wait(UNDO_WINDOW_MS);
    await go('other');
    await go('shopping');
    expect(product('Bananas')).toHaveLength(0);
    expect(product('Milk')).toHaveLength(1);
    expect(removals()).toEqual(demoMode ? [] : [11]);
  });

  test('can be undone from another view and brings the item back once', async () => {
    await open('shopping', demoMode);
    await removeProduct('Bananas');
    await go('other');
    await press('Undo');
    await wait(UNDO_WINDOW_MS * 2);
    await go('shopping');
    expect(product('Bananas')).toHaveLength(1);
    expect(api.apiDeleteShoppingItem).not.toHaveBeenCalled();
  });
});

describe.each([['demo', true], ['server', false]])('tasks, %s', (_name, demoMode) => {
  test('reopening inside the undo window wins over the completion', async () => {
    await open('tasks', demoMode);
    await act(async () => { fireEvent.click(task('Bins')); });
    await press(/^Done/);
    await act(async () => { fireEvent.click(task('Bins')); });
    await wait(UNDO_WINDOW_MS * 2);
    expect(task('Bins')).toHaveAttribute('aria-checked', 'false');
    expect(api.apiUpdateTask.mock.calls.filter(([, change]) => change.status === 'done')).toEqual([]);
  });

  test('four quick deletions all come back with one Undo, nothing else changes', async () => {
    await open('tasks', demoMode);
    for (const title of ['Bins', 'Taxes', 'Bath', 'Car']) await removeTask(title);
    const undo = screen.getAllByRole('button', { name: /^Undo/ });
    expect(undo).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Notifications' })).toHaveTextContent('4 tasks deleted');
    // An unrelated change meanwhile survives the Undo.
    act(() => app.setTasks((current) => [...current, { id: 9, title: 'New one', status: 'open', priority: 'normal' }]));

    await act(async () => { fireEvent.click(undo[0]); });
    await wait(400);
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
    for (const title of ['Bins', 'Taxes', 'Bath', 'Car', 'New one']) expect(task(title)).toBeInTheDocument();
    await wait(UNDO_WINDOW_MS * 2);
    expect(api.apiDeleteTask).not.toHaveBeenCalled();
  });
});

test('a task deleted right after its completion is deleted after its own undo window, not earlier', async () => {
  await open('tasks');
  await act(async () => { fireEvent.click(task('Bins')); });
  await wait(6000);
  await press(/^Done/);
  await removeTask('Bins');
  await wait(6000);
  expect(api.apiDeleteTask).not.toHaveBeenCalled();
  await wait(4000);
  expect(api.apiDeleteTask.mock.calls).toEqual([[1]]);
  expect(api.apiUpdateTask).not.toHaveBeenCalled();
});

const offline = () => Promise.reject(new TypeError('Failed to fetch'));
const toasts = () => screen.getByRole('region', { name: 'Notifications' });
const LOST = 'A change from before the switch was not saved.';

describe('a waiting deletion belongs to its account and family', () => {
  test('another family: sent once at once, never retried there, told without a name', async () => {
    api.apiDeleteShoppingItem.mockImplementation(offline);
    await open('shopping');
    await removeProduct('Bananas');
    await act(async () => { app.setShoppingLists([]); app.setFamilyId('2'); });
    expect(removals()).toEqual([11]);
    await wait(400);
    expect(toasts()).toHaveTextContent(LOST);
    expect(toasts()).not.toHaveTextContent('Bananas');
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await wait(UNDO_WINDOW_MS * 2);
    expect(api.apiDeleteShoppingItem).toHaveBeenCalledTimes(1);
  });

  test('waiting for the network when the family changes: not sent later', async () => {
    api.apiDeleteShoppingItem.mockImplementation(offline);
    await open('shopping');
    await removeProduct('Bananas');
    await wait(UNDO_WINDOW_MS);
    expect(api.apiDeleteShoppingItem).toHaveBeenCalledTimes(1);
    await act(async () => { app.setShoppingLists([]); app.setFamilyId('2'); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(api.apiDeleteShoppingItem).toHaveBeenCalledTimes(1);
    expect(toasts()).toHaveTextContent(LOST);
  });

  test('another account: never sent', async () => {
    await open('shopping');
    await removeProduct('Bananas');
    await act(async () => app.setMe({ id: 2, user_id: 2 }));
    await wait(UNDO_WINDOW_MS * 2);
    expect(api.apiDeleteShoppingItem).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
});

test('leaving the page sends the deletion with keepalive; a late failure brings the item back and names it', async () => {
  let answer;
  api.apiDeleteShoppingItem.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  await open('shopping');
  await removeProduct('Bananas');
  await act(async () => { window.dispatchEvent(new Event('pagehide')); });
  expect(api.apiDeleteShoppingItem.mock.calls).toEqual([[11, { expected_state: { list_id: 10, name: 'Bananas', spec: null, notes: null, checked: false } }, { keepalive: true }]]);
  expect(product('Bananas')).toHaveLength(0);
  await go('other');
  await act(async () => answer({ ok: false, status: 500 }));
  expect(toasts()).toHaveTextContent('Not deleted: Bananas');
  await go('shopping');
  expect(product('Bananas')).toHaveLength(1);
});

const leavePage = () => act(async () => { window.dispatchEvent(new Event('pagehide')); });
test.each([
  ['someone else added more of it during the undo window', {}, { spec: '5' }, () => wait(UNDO_WINDOW_MS)],
  ['someone else put it back on the list during the undo window', { checked: true }, { checked: false }, () => wait(UNDO_WINDOW_MS)],
  ['someone else wrote a note before the page was left', {}, { notes: 'Ripe ones' }, leavePage],
  ['someone else wrote a note while the removal waited for the network', {}, { notes: 'Ripe ones' }, async () => {
    api.apiDeleteShoppingItem.mockImplementationOnce(offline);
    await wait(UNDO_WINDOW_MS);
    await act(async () => { window.dispatchEvent(new Event('online')); });
  }, 2],
  ['the server cannot delete it', {}, {}, async () => {
    api.apiDeleteShoppingItem.mockResolvedValueOnce({ ok: false, status: 500 });
    await wait(UNDO_WINDOW_MS);
  }],
])('an article stays when %s', async (_name, before, after, send, attempts = 1) => {
  const change = (fields) => { server.items = server.items.map((item) => (item.id === 11 ? { ...item, ...fields } : item)); };
  change(before);
  await open('shopping');
  await removeProduct('Bananas');
  await go('other');
  change(after);
  await send();
  expect(toasts()).toHaveTextContent('Not deleted: Bananas');
  await go('shopping');
  expect(product('Bananas')).toHaveLength(1);
  // Never sent again on its own.
  await wait(UNDO_WINDOW_MS * 2);
  expect(removals()).toEqual(Array(attempts).fill(11));
});

test.each([[true, ['delete', 'rename']], [false, ['delete']]])('deleting an article and then renaming its category: the deletion goes first, saved: %s', async (ok, expected) => {
  const calls = [];
  server.items[0].category = 'Party';
  const usage = { ok: true, data: [{ name: 'Party', builtin: null, items: 1 }] };
  api.apiGetShoppingCategoryUsage.mockResolvedValue(usage);
  api.apiRenameShoppingCategory.mockImplementation(async () => { calls.push('rename'); return usage; });
  api.apiDeleteShoppingItem.mockImplementationOnce(async () => { calls.push('delete'); if (!ok) throw new TypeError('Failed to fetch'); return { ok }; });
  await open('shopping');
  await removeProduct('Bananas');
  await press('Categories');
  await press('Rename Party');
  await press('Save');
  expect(calls).toEqual(expected);
  expect(screen.getByRole('button', { name: ok ? 'Rename Party' : 'Save' })).toBeEnabled();
});

test('several failures share one message that names each task', async () => {
  const works = api.apiDeleteTask.getMockImplementation();
  api.apiDeleteTask.mockImplementation((id) => (id <= 2 ? Promise.resolve({ ok: false, status: 500 }) : works(id)));
  await open('tasks');
  for (const title of ['Bins', 'Taxes', 'Bath']) await removeTask(title);
  await wait(UNDO_WINDOW_MS + 400);
  expect(within(toasts()).getAllByRole('button', { name: 'Dismiss' })).toHaveLength(1);
  expect(toasts()).toHaveTextContent('Not deleted: Bins, Taxes');
  expect(task('Bins')).toBeInTheDocument();
  expect(task('Taxes')).toBeInTheDocument();
  expect(task('Bath')).toBeNull();
});

test.each([
  ['praise', 'praise', (rw, row) => rw.deletePraise(row), 'apiDeletePraise', { id: 3, message: 'Thanks', amount: 2 }, 'Not deleted: Thanks'],
  ['praise preset', 'rules', (rw, row) => rw.deleteRule(row), 'apiDeleteEarningRule', { id: 3, name: 'Table', amount: 1 }, 'Not deleted: Table'],
  ['wish rejection', 'pendingTxns', (rw, row) => rw.rejectTxn(row.id), 'apiRejectTransaction', { id: 3, kind: 'redeem', note: 'Ice cream', amount: 5, status: 'pending' }, 'Not saved: Ice cream'],
])('%s can be undone, is sent after its window, and restores on failure', async (_name, list, action, request, row, errorMsg) => {
  setMockAppState(buildMockAppState({ messages, me: { id: 1 }, familyId: '1' }));
  api.apiGetPraise.mockResolvedValue({ ok: true, data: [row] });
  api.apiGetEarningRules.mockResolvedValue({ ok: true, data: [row] });
  api.apiGetRewardTransactions.mockResolvedValue({ ok: true, data: { items: [row] } });
  const { result } = renderHook(() => useRewards(), { wrapper: ActionProviders });
  await act(async () => {});
  act(() => action(result.current, row));
  expect(result.current[list]).toEqual([]);
  await press('Undo');
  expect(result.current[list]).toEqual([row]);
  await wait(UNDO_WINDOW_MS * 2);
  expect(api[request]).not.toHaveBeenCalled();

  api[request].mockResolvedValueOnce({ ok: false, status: 500 });
  act(() => action(result.current, row));
  await wait(UNDO_WINDOW_MS);
  expect(api[request].mock.calls).toEqual([[3]]);
  expect(toasts()).toHaveTextContent(errorMsg);
  expect(result.current[list]).toEqual([row]);

  api[request].mockClear();
  api.apiGetPraise.mockResolvedValue({ ok: true, data: [] });
  act(() => action(result.current, row));
  await wait(UNDO_WINDOW_MS);
  expect(api[request].mock.calls).toEqual([[3]]);
  expect(result.current[list]).toEqual([]);
});

test('a deletion waiting for the completion on its way is not sent for the next account', async () => {
  let answer;
  api.apiUpdateTask.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  await open('tasks');
  await act(async () => { fireEvent.click(task('Bins')); });
  await wait(UNDO_WINDOW_MS);
  await press(/^Done/);
  await removeTask('Bins');
  await wait(UNDO_WINDOW_MS);
  await act(async () => app.setMe({ id: 2, user_id: 2 }));
  await act(async () => answer({ ok: true }));
  expect(api.apiDeleteTask).not.toHaveBeenCalled();
  await wait(400);
  expect(toasts()).toHaveTextContent(LOST);
});

test.each([
  ['waits for a deletion already on its way', false],
  ['does not wait for a deletion that has no network', true],
])('signing out %s', async (_name, noNetwork) => {
  let answer;
  api.apiDeleteShoppingItem.mockImplementation(noNetwork ? offline : () => new Promise((resolve) => { answer = resolve; }));
  await open('shopping');
  await removeProduct('Bananas');
  await wait(UNDO_WINDOW_MS);
  const left = jest.fn();
  await act(async () => { app.beforeLogoutRef.current().then(left); });
  expect(left).toHaveBeenCalledTimes(noNetwork ? 1 : 0);
  await act(async () => answer?.({ ok: true }));
  expect(removals()).toEqual([11]);
  expect(left).toHaveBeenCalledTimes(1);
});

test('a removed product added again in the demo stays on the list', async () => {
  await open('shopping', true);
  await removeProduct('Bananas');
  await act(async () => { fireEvent.change(screen.getByRole('combobox', { name: /quantity/i }), { target: { value: 'Bananas' } }); });
  await press('Add item');
  await wait(UNDO_WINDOW_MS);
  expect(product('Bananas')).toHaveLength(1);
});

describe('a removed product added again', () => {
  const meal = { id: 5, slot: 'noon', meal_name: 'Banana bread', notes: '', ingredients: [{ name: 'Bananas', amount: 3, unit: null }] };
  const onList = (listId) => server.items.filter((item) => item.list_id === listId && item.name === 'Bananas');
  const type = (role, name, value) => fireEvent.change(screen.getByRole(role, { name }), { target: { value } });
  // Notes always go to the list of this name.
  const nameQuickList = (id) => { server.lists = server.lists.map((list) => ({ ...list, name: list.id === id ? 'Quick capture' : 'Other' })); };
  // Like the server: an article of the same name on the list keeps its row.
  const put = jest.fn(async (listId) => {
    if (!onList(listId).length) server.items = [...server.items, { id: 13, list_id: listId, name: 'Bananas', checked: false }];
    return { ok: true, data: { added_count: 1 } };
  });
  // The server gets to a removal only when the test says so.
  const slowRemoval = () => {
    const works = api.apiDeleteShoppingItem.getMockImplementation();
    let answer;
    api.apiDeleteShoppingItem.mockImplementation((id, seen) => new Promise((resolve) => {
      answer = (ok) => act(async () => resolve(ok ? works(id, seen) : { ok: false, status: 500 }));
    }));
    return (ok = true) => answer(ok);
  };

  beforeEach(() => {
    const plan = { ...meal, plan_date: formatIsoDate(new Date()) };
    api.apiListMealPlans.mockResolvedValue({ ok: true, data: [plan] });
    api.apiListRecipes.mockResolvedValue({ ok: true, data: [{ ...meal, title: meal.meal_name }] });
    api.apiGetShoppingTemplates.mockResolvedValue({ ok: true, data: [{ id: 6, name: 'Banana bread', items: [{ name: 'Bananas' }] }] });
    api.apiAddShoppingItem.mockImplementation(put);
    api.apiAddMealIngredientsToShopping.mockImplementation((_id, listId) => put(listId));
    api.apiAddWeekMealIngredientsToShopping.mockImplementation((_family, _week, listId) => put(listId));
    api.apiAddRecipeIngredientsToShopping.mockImplementation((_id, listId) => put(listId));
    api.apiApplyShoppingTemplate.mockImplementation((_id, { list_id }) => put(list_id));
    api.apiConvertQuickCapture.mockImplementation(() => put(server.lists.find((list) => list.name === 'Quick capture').id));
    nameQuickList(10);
  });

  describe.each([
    ['the Shopping page', 'shopping', async () => {
      type('combobox', /quantity/i, 'Bananas');
      await press('Add item');
    }],
    ['a recipe on the Shopping page', 'shopping', async () => {
      await press('Choose ingredients');
      await press('Add selected ingredients');
    }],
    // The server decides what a template adds, so every removal on its list goes first.
    ['a shopping template', 'shopping', async () => {
      await press('List options');
      await press('Shopping templates');
      await press('Add to list: Banana bread');
    }, true],
    ['"+"', 'capture', async () => {
      type('textbox', 'Quick capture', '3 Bananas');
      await press('Add');
    }],
    ['a meal', 'meals', async () => {
      await press(/^Edit.*Banana bread/);
      await press('To shopping list');
    }],
    ['the meal week', 'meals', async () => {
      await press('Review and add');
      await press('Add to the list');
    }],
    ['a recipe', 'recipes', async () => {
      await press('Banana bread');
      await press('To shopping list (1)');
    }],
    ['a note', 'today', async () => {
      await press(/^Notes/);
      await act(async () => { fireEvent.click(within(screen.getByRole('region', { name: 'Notes' })).getByRole('button', { name: 'Shopping' })); });
    }],
  ])('from %s', (_name, view, add, wholeList = false) => {
    // Each entry proves that it asks for the right products and heeds the
    // answer, with the first row of a table. What the answer rests on is the
    // same for all, so the other rows run once, for "+".
    const once = view === 'capture';
    const addFrom = async () => {
      await go('other');
      await go(view);
      await add();
    };

    test(`is still on the list after the undo window and ${wholeList ? 'sends the other removals of the list too' : 'leaves the Undo of another product alone'}`, async () => {
      await open('shopping');
      await removeProduct('Milk');
      await removeProduct('Bananas');
      await addFrom();
      await wait(400);
      const undo = screen.queryByRole('button', { name: 'Undo' });
      expect(Boolean(undo)).toBe(!wholeList);
      if (undo) fireEvent.click(undo);
      await wait(UNDO_WINDOW_MS);
      expect(removals()).toEqual(wholeList ? [12, 11] : [11]);
      expect(onList(10)).toHaveLength(1);
      await go('other');
      await go('shopping');
      expect(product('Bananas')).toHaveLength(1);
    });

    test('stays on another list while its removal here goes through', async () => {
      await open('shopping');
      await removeProduct('Bananas');
      await go('other');
      nameQuickList(20);
      server.lists = [...server.lists].reverse();
      await act(async () => app.loadShoppingLists());
      await addFrom();
      expect(api.apiDeleteShoppingItem).not.toHaveBeenCalled();
      await wait(UNDO_WINDOW_MS);
      expect([onList(10).length, onList(20).length]).toEqual([0, 1]);
    });

    if (once) test('is there once and nothing is deleted when the removal was undone first', async () => {
      await open('shopping');
      await removeProduct('Bananas');
      await press('Undo');
      await addFrom();
      await wait(UNDO_WINDOW_MS * 2);
      expect(onList(10)).toHaveLength(1);
      expect(api.apiDeleteShoppingItem).not.toHaveBeenCalled();
    });

    test.each([['goes through', true], ['fails', false]].slice(0, once ? 2 : 1))('waits for a removal on its way that %s, even if the view is left', async (_result, ok) => {
      const answer = slowRemoval();
      await open('shopping');
      await removeProduct('Bananas');
      await wait(UNDO_WINDOW_MS);
      await addFrom();
      await go('other');
      expect(put).not.toHaveBeenCalled();
      await answer(ok);
      expect(put).toHaveBeenCalledTimes(1);
      await go('shopping');
      expect(onList(10)).toHaveLength(1);
      expect(product('Bananas')).toHaveLength(1);
    });

    test('is refused at once while the removal waits for the network, and works afterwards', async () => {
      api.apiDeleteShoppingItem.mockImplementationOnce(offline);
      await open('shopping');
      await removeProduct('Bananas');
      await addFrom();
      expect(put).not.toHaveBeenCalled();
      expect(toasts()).toHaveTextContent('Not saved: Banana');
      await act(async () => { window.dispatchEvent(new Event('online')); });
      await addFrom();
      await wait(UNDO_WINDOW_MS);
      expect(onList(10)).toHaveLength(1);
      expect(put).toHaveBeenCalledTimes(1);
    });

    // An entry that reports the refusal itself would name the product here.
    test.each([
      ['another account', () => app.setMe({ id: 2, user_id: 2 })],
      ['another family', () => { app.setShoppingLists([]); app.setFamilyId('2'); }],
      ['signing out', () => app.beforeLogoutRef.current()],
    ].slice(0, once ? 3 : 1))('is not sent any more after %s', async (_change, change) => {
      const answer = slowRemoval();
      await open('shopping');
      await removeProduct('Bananas');
      await wait(UNDO_WINDOW_MS);
      await addFrom();
      await act(async () => { change(); });
      await answer();
      await wait(400);
      expect(toasts()).toHaveTextContent(LOST);
      expect(toasts()).not.toHaveTextContent('Banana');
      await wait(UNDO_WINDOW_MS * 2);
      expect(put).not.toHaveBeenCalled();
    });
  });

  test('leaves the countdown of another removal as it was', async () => {
    await open('shopping');
    await removeProduct('Milk');
    await removeProduct('Bananas');
    await wait(UNDO_WINDOW_MS - 2000);
    await act(async () => { type('combobox', /quantity/i, 'Bananas'); });
    await press('Add item');
    expect(removals()).toEqual([11]);
    await wait(2000);
    expect(removals()).toEqual([11, 12]);
  });

  test('twice in one entry waits for the removal both times', async () => {
    const answer = slowRemoval();
    await open('shopping');
    await removeProduct('Bananas');
    await go('capture');
    type('textbox', 'Quick capture', '3 Bananas\n2 Bananas');
    await press('Add 2');
    expect(put).not.toHaveBeenCalled();
    await answer();
    expect(put).toHaveBeenCalledTimes(2);
    expect(onList(10)).toHaveLength(1);
  });
});
