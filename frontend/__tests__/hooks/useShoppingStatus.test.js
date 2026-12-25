import { act, renderHook, waitFor } from '@testing-library/react';
import { useShopping } from '../../hooks/useShopping';
import { UndoProvider } from '../../contexts/UndoContext';
import * as api from '../../lib/api';
import { UNDO_WINDOW_MS } from '../../lib/undo';
let mockApp;
let mockWs;
const mockError = jest.fn();
// The Undo of the message on screen, null once it is gone.
let mockUndo = null;
const mockSuccess = jest.fn((_message, action) => { mockUndo = action.onClick; return 'undo'; });
const mockDismiss = jest.fn(() => { mockUndo = null; });
jest.mock('../../contexts/AppContext', () => ({
  useApp: () => mockApp
}));
jest.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({
    error: mockError,
    success: mockSuccess,
    dismiss: mockDismiss
  })
}));
jest.mock('../../hooks/useWebSocket', () => ({
  useWebSocket: (_id, options) => {
    mockWs = options.onMessage;
    return {
      connected: true
    };
  }
}));
jest.mock('../../lib/api');
const original = {
  id: 1,
  list_id: 10,
  name: 'Milk',
  checked: false,
  checked_at: null
};
let serverItems;
function deferred() {
  let resolve;
  const promise = new Promise(done => {
    resolve = done;
  });
  return {
    promise,
    resolve
  };
}
beforeEach(() => {
  jest.clearAllMocks();
  mockUndo = null;
  serverItems = [{
    ...original
  }];
  mockApp = {
    familyId: 1,
    shoppingLists: [{
      id: 10
    }, {
      id: 20
    }],
    setShoppingLists: jest.fn(),
    loadShoppingLists: jest.fn(),
    messages: {},
    demoMode: false
  };
  api.apiGetShoppingItems.mockImplementation(async id => ({
    ok: true,
    data: serverItems.filter(item => item.list_id === id)
  }));
  api.apiGetShoppingLists.mockImplementation(async () => ({
    ok: true,
    data: mockApp.shoppingLists
  }));
  api.apiGetShoppingTemplates.mockResolvedValue({
    ok: true,
    data: []
  });
  api.apiGetShoppingStoreLinks.mockResolvedValue({
    ok: true,
    data: []
  });
  api.apiGetShoppingCategories.mockResolvedValue({
    ok: true,
    data: ['Dairy']
  });
  api.apiUpdateShoppingItem.mockImplementation(async (id, payload) => {
    const item = {
      ...serverItems.find(entry => entry.id === id),
      checked: payload.checked,
      checked_at: payload.checked ? '2026-09-19T12:00:00' : null
    };
    serverItems = serverItems.map(entry => entry.id === id ? item : entry);
    return {
      ok: true,
      data: item
    };
  });
});
async function setup() {
  const hook = renderHook(() => useShopping(), { wrapper: UndoProvider });
  await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
  return hook;
}
test('successful check and uncheck offer conditional Undo; repeated taps send one request', async () => {
  const {
    result
  } = await setup();
  await act(async () => {
    await Promise.all([result.current.toggleItem(1, false), result.current.toggleItem(1, false)]);
  });
  expect(api.apiUpdateShoppingItem).toHaveBeenCalledTimes(1);
  expect(mockSuccess).toHaveBeenCalledTimes(1);
  expect(mockUndo).not.toBeNull();
  await act(async () => {
    await mockUndo?.();
  });
  expect(api.apiUpdateShoppingItem).toHaveBeenLastCalledWith(1, {
    checked: false,
    expected_state: {
      list_id: 10,
      checked: true,
      checked_at: '2026-09-19T12:00:00'
    }
  });
  expect(result.current.checkedItems).toHaveLength(0);
  expect(mockUndo).toBeNull();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  await act(async () => {
    await result.current.toggleItem(1, true);
  });
  expect(mockUndo).not.toBeNull();
  await act(async () => {
    await mockUndo?.();
  });
  expect(result.current.checkedItems).toHaveLength(1);
});
test.each(['list', 'family'])('late status response and old Undo cannot modify a switched %s', async kind => {
  const {
    result,
    rerender
  } = await setup();
  const response = deferred();
  api.apiUpdateShoppingItem.mockReturnValueOnce(response.promise);
  let operation;
  act(() => {
    operation = result.current.toggleItem(1, false);
  });
  if (kind === 'list') act(() => result.current.setActiveListId(20));else {
    mockApp = {
      ...mockApp,
      familyId: 2,
      shoppingLists: [{
        id: 20
      }]
    };
    rerender();
  }
  await waitFor(() => expect(result.current.items).toEqual([]));
  await act(async () => {
    response.resolve({
      ok: true,
      data: {
        ...original,
        checked: true
      }
    });
    await operation;
  });
  expect(result.current.items).toEqual([]);
  expect(mockUndo).toBeNull();
});
test.each(['item_updated', 'item_deleted', 'items_cleared'])('realtime %s invalidates Undo', async type => {
  const {
    result
  } = await setup();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  expect(mockUndo).not.toBeNull();
  act(() => mockWs({
    type,
    item: type === 'item_updated' ? {
      ...original
    } : undefined,
    item_id: 1
  }));
  expect(mockUndo).toBeNull();
  await act(async () => {
    await mockUndo?.();
  });
  expect(api.apiUpdateShoppingItem).toHaveBeenCalledTimes(1);
});
test('failed mutation rolls back, reports failure and never offers Undo', async () => {
  const {
    result
  } = await setup();
  api.apiUpdateShoppingItem.mockResolvedValueOnce({
    ok: false
  });
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  expect(result.current.items[0].checked).toBe(false);
  expect(mockUndo).toBeNull();
  expect(mockError).toHaveBeenCalledTimes(1);
});
test('checked order updates immediately and through realtime; stale reload cannot overwrite realtime', async () => {
  const {
    result
  } = await setup();
  act(() => mockWs({
    type: 'item_added',
    item: {
      ...original,
      id: 2,
      checked: true,
      checked_at: '2026-09-18T12:00:00'
    }
  }));
  const response = deferred();
  api.apiUpdateShoppingItem.mockReturnValueOnce(response.promise);
  let operation;
  act(() => {
    operation = result.current.toggleItem(1, false);
  });
  expect(result.current.checkedItems.map(item => item.id)).toEqual([1, 2]);
  const concurrent = {
    ...original,
    checked: true,
    checked_at: '2026-09-20T12:00:00'
  };
  serverItems = [concurrent];
  act(() => mockWs({
    type: 'item_updated',
    item: concurrent
  }));
  await act(async () => {
    response.resolve({
      ok: true,
      data: {
        ...original,
        checked: true,
        checked_at: '2026-09-19T12:00:00'
      }
    });
    await operation;
  });
  expect(result.current.items[0]).toEqual(concurrent);
  expect(mockUndo).toBeNull();
});
test('a delayed reload cannot overwrite a newer realtime update', async () => {
  const {
    result
  } = await setup();
  const reload = deferred();
  api.apiGetShoppingItems.mockReturnValueOnce(reload.promise);
  let operation;
  act(() => {
    operation = result.current.toggleItem(1, false);
  });
  await waitFor(() => expect(api.apiGetShoppingItems).toHaveBeenCalledTimes(2));
  const newer = {
    ...original,
    checked: true,
    checked_at: '2026-09-20T12:00:00'
  };
  act(() => mockWs({
    type: 'item_updated',
    item: newer
  }));
  await act(async () => {
    reload.resolve({
      ok: true,
      data: [original]
    });
    await operation;
  });
  expect(result.current.items[0]).toEqual(newer);
  expect(mockUndo).toBeNull();
});
test('a response after unmount does not reload or modify shared family lists', async () => {
  const {
    result,
    unmount
  } = await setup();
  const response = deferred();
  api.apiUpdateShoppingItem.mockReturnValueOnce(response.promise);
  let operation;
  act(() => {
    operation = result.current.toggleItem(1, false);
  });
  unmount();
  await act(async () => {
    response.resolve({
      ok: true,
      data: {
        ...original,
        checked: true
      }
    });
    await operation;
  });
  expect(api.apiGetShoppingLists).not.toHaveBeenCalled();
  expect(mockApp.setShoppingLists).not.toHaveBeenCalled();
});
test('an already captured Undo cannot run after switching family', async () => {
  const {
    result,
    rerender
  } = await setup();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  const previousUndo = mockUndo;
  mockApp = {
    ...mockApp,
    familyId: 2,
    shoppingLists: [{
      id: 20
    }]
  };
  rerender();
  await act(async () => {
    await previousUndo();
  });
  expect(api.apiUpdateShoppingItem).toHaveBeenCalledTimes(1);
});
test('a delayed list summary cannot overwrite a newly selected family', async () => {
  const {
    result,
    rerender
  } = await setup();
  const lists = deferred();
  api.apiGetShoppingLists.mockReturnValueOnce(lists.promise);
  let operation;
  act(() => {
    operation = result.current.toggleItem(1, false);
  });
  await waitFor(() => expect(api.apiGetShoppingLists).toHaveBeenCalledTimes(1));
  mockApp = {
    ...mockApp,
    familyId: 2,
    shoppingLists: [{
      id: 20
    }]
  };
  rerender();
  await act(async () => {
    lists.resolve({
      ok: true,
      data: [{
        id: 10
      }]
    });
    await operation;
  });
  expect(mockApp.setShoppingLists).not.toHaveBeenCalled();
});
test('archived purchases stay out of live sections and reappear after a successful complete request', async () => {
  const {
    result
  } = await setup();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  api.apiCompleteShoppingTrip.mockImplementation(async () => {
    serverItems = serverItems.map(item => ({
      ...item,
      archived: true
    }));
    return {
      ok: true,
      data: serverItems
    };
  });
  await act(async () => {
    await result.current.completeTrip();
  });
  expect(result.current.checkedItems).toHaveLength(0);
  expect(result.current.uncheckedItems).toHaveLength(0);
  expect(result.current.items[0]).toMatchObject({
    id: 1,
    archived: true,
    checked: true
  });
  expect(mockUndo).toBeNull();
});
test('failed completion preserves the basket and its Undo', async () => {
  const {
    result
  } = await setup();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  api.apiCompleteShoppingTrip.mockResolvedValue({
    ok: false
  });
  await act(async () => {
    expect(await result.current.completeTrip()).toBe(false);
  });
  expect(result.current.checkedItems).toHaveLength(1);
  expect(mockUndo).not.toBeNull();
});
test('a completion response from a previous list cannot replace the new list contents', async () => {
  const {
    result
  } = await setup();
  const response = deferred();
  api.apiCompleteShoppingTrip.mockReturnValue(response.promise);
  let operation;
  act(() => {
    operation = result.current.completeTrip();
  });
  act(() => result.current.setActiveListId(20));
  await waitFor(() => expect(result.current.items).toEqual([]));
  await act(async () => {
    response.resolve({
      ok: true
    });
    await operation;
  });
  expect(result.current.items).toEqual([]);
});
test('archive realtime invalidates Undo even when status and timestamp match', async () => {
  const {
    result
  } = await setup();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  act(() => mockWs({
    type: 'item_updated',
    item: {
      ...serverItems[0],
      archived: true
    }
  }));
  expect(mockUndo).toBeNull();
  await act(async () => {
    await mockUndo?.();
  });
  expect(api.apiUpdateShoppingItem).toHaveBeenCalledTimes(1);
});
test.each(['check', 'edit', 'move', 'delete', 'list', 'create', 'template'])('late %s mutation cannot roll back a different family', async kind => {
  const {
    result,
    rerender
  } = await setup();
  const response = deferred();
  const mutation = {
    check: api.apiUpdateShoppingItem,
    edit: api.apiUpdateShoppingItem,
    move: api.apiUpdateShoppingItem,
    delete: api.apiDeleteShoppingItem,
    list: api.apiUpdateShoppingList,
    create: api.apiCreateShoppingList,
    template: api.apiCreateShoppingTemplate
  }[kind];
  mutation.mockReturnValueOnce(response.promise);
  let operation;
  if (kind === 'create') act(() => result.current.setNewListName('Old family'));
  act(() => {
    operation = {
      edit: () => result.current.editItem(1, {
        name: 'Edited',
        list_id: 20
      }),
      move: () => result.current.moveItem(1, 20),
      check: () => result.current.toggleItem(1, false),
      delete: () => result.current.deleteItem(1),
      list: () => result.current.updateListDetails({
        icon: 'heart'
      }),
      create: () => result.current.createList({
        preventDefault() {}
      }),
      template: () => result.current.createTemplate({
        name: 'Old family',
        items: []
      })
    }[kind]();
  });
  mockApp = {
    ...mockApp,
    familyId: 2,
    shoppingLists: [{
      id: 30,
      family_id: 2
    }]
  };
  rerender();
  await waitFor(() => expect(result.current.activeListId).toBe(30));
  mockApp.setShoppingLists.mockClear();
  api.apiGetShoppingItems.mockClear();
  await act(async () => {
    response.resolve({
      ok: ['list', 'create', 'template'].includes(kind),
      data: {
        id: 99,
        name: 'Old family'
      }
    });
    await operation;
  });
  expect(result.current.items).toEqual([]);
  expect(result.current.activeListId).toBe(30);
  expect(result.current.templates).toEqual([]);
  expect(mockApp.setShoppingLists).not.toHaveBeenCalled();
  expect(api.apiGetShoppingItems).not.toHaveBeenCalled();
  // A lost deletion is told, without naming the other family's article.
  expect(mockError.mock.calls).toEqual(['delete', 'check'].includes(kind) ? [['toast.change_lost', null, 'change_lost']] : []);
});
test('store links and template reloads from the previous family are ignored', async () => {
  const stores = deferred();
  api.apiGetShoppingStoreLinks.mockReturnValueOnce(stores.promise);
  const {
    result,
    rerender
  } = await setup();
  const templates = deferred();
  api.apiGetShoppingTemplates.mockReturnValueOnce(templates.promise);
  let reload;
  act(() => {
    reload = result.current.loadTemplates();
  });
  mockApp = {
    ...mockApp,
    familyId: 2,
    shoppingLists: [{
      id: 30,
      family_id: 2
    }]
  };
  rerender();
  await act(async () => {
    stores.resolve({
      ok: true,
      data: [{
        id: 99,
        name: 'Private'
      }]
    });
    templates.resolve({
      ok: true,
      data: [{
        id: 99,
        name: 'Private'
      }]
    });
    await reload;
  });
  expect(result.current.storeLinks).toEqual([]);
  expect(result.current.templates).toEqual([]);
});
test('old socket callback cannot insert another family list after switching', async () => {
  const {
    result,
    rerender
  } = await setup();
  const oldSocket = mockWs;
  mockApp = {
    ...mockApp,
    familyId: 2,
    shoppingLists: [{
      id: 30,
      family_id: 2
    }]
  };
  rerender();
  await waitFor(() => expect(result.current.activeListId).toBe(30));
  act(() => oldSocket({
    type: 'list_created',
    list: {
      id: 55,
      family_id: 1,
      name: 'Private'
    }
  }));
  expect(mockApp.setShoppingLists).not.toHaveBeenCalled();
});
test('Undo expires after the undo window and a timestamp-only update invalidates it', async () => {
  const {
    result
  } = await setup();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  const confirmed = serverItems[0];
  act(() => mockWs({
    type: 'item_updated',
    item: {
      ...confirmed,
      checked_at: '2026-09-21T12:00:00'
    }
  }));
  expect(mockUndo).toBeNull();
  serverItems = [original];
  act(() => mockWs({
    type: 'item_updated',
    item: original
  }));
  jest.useFakeTimers();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  expect(mockUndo).not.toBeNull();
  act(() => jest.advanceTimersByTime(UNDO_WINDOW_MS));
  expect(mockUndo).toBeNull();
  jest.useRealTimers();
});
test('atomic edit/move sends one patch with explicit nulls and preserves current data on failure', async () => {
  const {
    result
  } = await setup();
  api.apiUpdateShoppingItem.mockResolvedValueOnce({
    ok: false
  });
  await act(async () => {
    expect(await result.current.editItem(1, {
      name: 'Milk',
      spec: null,
      category: null,
      notes: null,
      photo: null,
      list_id: 20
    })).toBe(false);
  });
  expect(api.apiUpdateShoppingItem).toHaveBeenCalledTimes(1);
  expect(api.apiUpdateShoppingItem).toHaveBeenCalledWith(1, {
    name: 'Milk',
    spec: null,
    category: null,
    notes: null,
    photo: null,
    list_id: 20
  });
  expect(result.current.items).toEqual([original]);
});
test('history restore keeps the selected row and reloads its metadata', async () => {
  serverItems = [{
    ...original,
    checked: true,
    archived: true,
    notes: 'Brand',
    photo: 'data:image/png;base64,AAAA',
    priority: 'urgent'
  }];
  const {
    result
  } = await setup();
  api.apiUpdateShoppingItem.mockImplementationOnce(async () => {
    serverItems = [{
      ...serverItems[0],
      checked: false,
      archived: false
    }];
    return {
      ok: true,
      data: serverItems[0]
    };
  });
  await act(async () => {
    await result.current.restoreItem(1);
  });
  expect(api.apiUpdateShoppingItem).toHaveBeenCalledWith(1, {
    checked: false
  });
  expect(result.current.uncheckedItems[0]).toMatchObject({
    id: 1,
    notes: 'Brand',
    priority: 'urgent',
    photo: 'data:image/png;base64,AAAA'
  });
});
test('a child cannot invoke metadata, archive, history restore, template or list writes', async () => {
  mockApp.isChild = true;
  const {
    result
  } = await setup();
  await act(async () => {
    await result.current.editItem(1, {
      name: 'Bad'
    });
    await result.current.completeTrip();
    await result.current.restoreItem(1);
    await result.current.createTemplate({
      name: 'Bad'
    });
    await result.current.deleteList(10);
  });
  expect(api.apiUpdateShoppingItem).not.toHaveBeenCalled();
  expect(api.apiCompleteShoppingTrip).not.toHaveBeenCalled();
  expect(api.apiCreateShoppingTemplate).not.toHaveBeenCalled();
  expect(api.apiDeleteShoppingList).not.toHaveBeenCalled();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  expect(result.current.checkedItems).toHaveLength(1);
});
test('a delayed list summary cannot replace the more recent summary in the same list', async () => {
  const {
    result
  } = await setup();
  const older = deferred(),
    newer = deferred();
  api.apiGetShoppingLists.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
  act(() => mockWs({
    type: 'item_updated',
    item: {
      ...original,
      notes: 'One'
    }
  }));
  act(() => mockWs({
    type: 'item_updated',
    item: {
      ...original,
      notes: 'Two'
    }
  }));
  await act(async () => {
    newer.resolve({
      ok: true,
      data: [{
        id: 10,
        item_count: 2
      }]
    });
  });
  await act(async () => {
    older.resolve({
      ok: true,
      data: [{
        id: 10,
        item_count: 1
      }]
    });
  });
  expect(mockApp.setShoppingLists).toHaveBeenLastCalledWith([{
    id: 10,
    item_count: 2
  }]);
  expect(result.current.items[0].notes).toBe('Two');
});
test('a check-off without network stays checked, waits and is sent once online', async () => {
  const {
    result
  } = await setup();
  const send = api.apiUpdateShoppingItem.getMockImplementation();
  api.apiUpdateShoppingItem.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  let toggled;
  await act(async () => {
    toggled = result.current.toggleItem(1, false);
    await Promise.resolve();
  });
  await waitFor(() => expect(result.current.waitingItemIds.has(1)).toBe(true));
  expect(result.current.checkedItems.map(item => item.id)).toEqual([1]);
  expect(mockError).not.toHaveBeenCalled();

  // A reload meanwhile brings the server's older state; the item stays checked.
  await act(async () => {
    await result.current.reloadItems();
  });
  expect(result.current.checkedItems.map(item => item.id)).toEqual([1]);

  api.apiUpdateShoppingItem.mockImplementation(send);
  await act(async () => {
    window.dispatchEvent(new Event('online'));
    await toggled;
  });
  expect(api.apiUpdateShoppingItem).toHaveBeenCalledTimes(2);
  expect(serverItems[0].checked).toBe(true);
  expect(result.current.waitingItemIds.size).toBe(0);
  expect(result.current.checkedItems.map(item => item.id)).toEqual([1]);
  expect(mockError).not.toHaveBeenCalled();
});
test('a demo deletion that waited while another list opened updates the list it came from', async () => {
  const lists = [
    { id: 10, item_count: 1, checked_count: 0, items: [{ id: 101, list_id: 10, name: 'Milk', checked: false }] },
    { id: 20, item_count: 1, checked_count: 0, items: [{ id: 202, list_id: 20, name: 'Bread', checked: false }] },
  ];
  mockApp = { ...mockApp, demoMode: true, shoppingLists: lists };
  const { result } = renderHook(() => useShopping(), { wrapper: UndoProvider });
  act(() => result.current.deleteItem(101));
  act(() => result.current.setActiveListId(20));
  await act(async () => { window.dispatchEvent(new Event('pagehide')); });

  const update = mockApp.setShoppingLists.mock.calls.at(-1)[0];
  const next = update(lists);
  expect(next.find((list) => list.id === 10)).toEqual(expect.objectContaining({ item_count: 0, items: [] }));
  expect(next.find((list) => list.id === 20)).toEqual(expect.objectContaining({ item_count: 1 }));
});

test.each([
  ['answers with an error', () => Promise.resolve({ ok: false, data: null })],
  ['has no network', () => Promise.reject(new TypeError('Failed to fetch'))],
])('a list whose articles request %s is not an empty list, and loads again', async (_name, answer) => {
  api.apiGetShoppingItems.mockImplementationOnce(answer);
  const { result } = renderHook(() => useShopping(), { wrapper: UndoProvider });
  expect(result.current.itemsState).toBe('loading');
  await waitFor(() => expect(result.current.itemsState).toBe('failed'));

  let retry;
  act(() => { retry = result.current.reloadItems(); });
  expect(result.current.itemsState).toBe('loading');
  await act(() => retry);
  expect(result.current.itemsState).toBe('ready');
  expect(result.current.items).toHaveLength(1);

  // Once the articles are there, a failed refresh keeps them.
  api.apiGetShoppingItems.mockImplementationOnce(answer);
  await act(() => result.current.reloadItems());
  expect(result.current.itemsState).toBe('ready');

  act(() => result.current.setActiveListId(20));
  expect(result.current.itemsState).toBe('loading');
  await waitFor(() => expect(result.current.itemsState).toBe('ready'));
  expect(result.current.items).toHaveLength(0);
});

test.each([
  ['the Undo of a check-off', (shopping) => shopping.toggleItem(1, false), () => mockUndo()],
  ['a finished deletion', (shopping) => shopping.deleteItem(1), () => jest.advanceTimersByTime(UNDO_WINDOW_MS)],
])('%s on one list does not hold up the articles of the next', async (_name, change, follow) => {
  const { result } = await setup();
  jest.useFakeTimers();
  try {
    api.apiDeleteShoppingItem.mockResolvedValue({ ok: true });
    await act(async () => { await change(result.current); });
    const next = deferred();
    api.apiGetShoppingItems.mockImplementation((id) => (id === 20 ? next.promise : Promise.resolve({ ok: true, data: serverItems })));
    act(() => result.current.setActiveListId(20));
    await act(async () => { follow(); });
    await act(async () => next.resolve({ ok: true, data: [{ id: 2, list_id: 20, name: 'Soap', checked: false }] }));
    expect(result.current.itemsState).toBe('ready');
    expect(result.current.items.map((item) => item.name)).toEqual(['Soap']);
  } finally {
    jest.useRealTimers();
  }
});

test.each([
  ['adding an article again', ['add', 'Milk'], (shopping) => shopping.addItem({ preventDefault() {} }, { name: 'milk' })],
  ['finishing the trip', ['complete', 10], (shopping) => shopping.completeTrip()],
])('%s finishes the deletion of the article concerned first', async (_name, then, change) => {
  serverItems = [{ ...original, checked: true }];
  const { result } = await setup();
  const calls = [];
  api.apiDeleteShoppingItem.mockImplementation(async (id) => { calls.push(['delete', id]); return { ok: true }; });
  api.apiAddShoppingItem.mockImplementation(async (_list, { name }) => { calls.push(['add', name]); return { ok: true, data: { ...original, id: 2 } }; });
  api.apiCompleteShoppingTrip.mockImplementation(async (id) => { calls.push(['complete', id]); return { ok: true }; });
  act(() => result.current.deleteItem(1));
  await act(async () => { await change(result.current); });
  expect(calls).toEqual([['delete', 1], then]);
});

test('finishing the trip leaves the Undo of an article that was not in the basket alone', async () => {
  const { result } = await setup();
  act(() => result.current.deleteItem(1));
  await act(async () => { await result.current.completeTrip(); });
  expect(api.apiCompleteShoppingTrip).toHaveBeenCalled();
  expect(api.apiDeleteShoppingItem).not.toHaveBeenCalled();
  expect(mockUndo).not.toBeNull();
});

describe('an article removed before its check-off is answered', () => {
  const seen = { list_id: 10, name: 'Milk', spec: '1 L', category: null, notes: 'Oat', priority: 'normal', checked: false, checked_at: null, archived: false, source: 'Pancakes', photo_thumbnail: 'data:image/webp;base64,AAAA' };
  const saved = { ...seen, checked: true, checked_at: '2026-09-19T12:00:00' };
  const offline = () => Promise.reject(new TypeError('Failed to fetch'));
  const leavePage = () => act(async () => { window.dispatchEvent(new Event('pagehide')); });
  const sent = () => api.apiDeleteShoppingItem.mock.calls.map(([id, body, options]) => [id, JSON.parse(JSON.stringify(body)).expected_state, options]);

  // `answer` lets the server save the check-off, or `failure` happen instead once.
  async function removeEarly() {
    serverItems = [{ ...original, ...seen, photo: null, created_at: '2026-09-18T08:00:00' }];
    mockApp.beforeLogoutRef = { current: null };
    api.apiDeleteShoppingItem.mockImplementation(async (id) => { serverItems = serverItems.filter((item) => item.id !== id); return { ok: true }; });
    const hook = await setup();
    const save = api.apiUpdateShoppingItem.getMockImplementation();
    const network = deferred();
    api.apiUpdateShoppingItem.mockImplementation(save).mockImplementationOnce(async (...request) => {
      const failure = await network.promise;
      return failure ? failure() : save(...request);
    });
    act(() => { hook.result.current.toggleItem(1, false); });
    act(() => hook.result.current.deleteItem(1));
    return { ...hook, answer: (failure) => act(async () => network.resolve(failure)) };
  }

  test.each([
    ['answered during the undo window', false, null, saved],
    ['answered after it', true, null, saved],
    ['refused after it', true, async () => ({ ok: false, status: 500 }), seen],
    ['sent again after a missing network', true, offline, saved],
  ])('%s: stays removed and goes to the server with the status saved there', async (_name, late, failure, state) => {
    const { result, answer } = await removeEarly();
    if (late) await leavePage();
    expect(sent()).toEqual([]);
    await answer(failure);
    expect(result.current.items).toEqual([]);
    if (!late) await leavePage();
    if (failure === offline) await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(sent()).toEqual([[1, state, { keepalive: true }]]);
    expect(result.current.items).toEqual([]);
    // No "in the basket" for an article that is gone.
    expect(mockSuccess).toHaveBeenCalledTimes(1);
  });

  test.each([['before', true], ['after', false]])('Undo %s the answer brings it back checked', async (_when, first) => {
    const { result, answer } = await removeEarly();
    const undo = () => act(async () => { mockUndo(); });
    if (first) await undo();
    await answer();
    if (!first) await undo();
    await leavePage();
    expect(result.current.checkedItems).toHaveLength(1);
    expect(sent()).toEqual([]);
  });

  test('is not deleted for the next account', async () => {
    const { rerender, answer } = await removeEarly();
    await leavePage();
    mockApp = { ...mockApp, me: { id: 2 } };
    rerender();
    await answer();
    expect(sent()).toEqual([]);
  });

  test('does not hold up signing out without a network', async () => {
    const { answer } = await removeEarly();
    await leavePage();
    await answer(offline);
    const left = jest.fn();
    await act(async () => { mockApp.beforeLogoutRef.current().then(left); });
    expect(left).toHaveBeenCalled();
  });
});
