import { act, renderHook, waitFor } from '@testing-library/react';
import { useShopping } from '../../hooks/useShopping';
import * as api from '../../lib/api';
let mockApp;
let mockWs;
const mockError = jest.fn();
jest.mock('../../contexts/AppContext', () => ({
  useApp: () => mockApp
}));
jest.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({
    error: mockError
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
  const hook = renderHook(() => useShopping());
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
  expect(result.current.undo).toMatchObject({
    id: 1,
    checked: true
  });
  await act(async () => {
    await result.current.undoToggle();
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
  expect(result.current.undo).toBeNull();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  await act(async () => {
    await result.current.toggleItem(1, true);
  });
  expect(result.current.undo).toMatchObject({
    checked: false
  });
  await act(async () => {
    await result.current.undoToggle();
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
  expect(result.current.undo).toBeNull();
});
test.each(['item_updated', 'item_deleted', 'items_cleared'])('realtime %s invalidates Undo', async type => {
  const {
    result
  } = await setup();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  expect(result.current.undo).not.toBeNull();
  act(() => mockWs({
    type,
    item: type === 'item_updated' ? {
      ...original
    } : undefined,
    item_id: 1
  }));
  expect(result.current.undo).toBeNull();
  await act(async () => {
    await result.current.undoToggle();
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
  expect(result.current.undo).toBeNull();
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
  expect(result.current.undo).toBeNull();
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
  expect(result.current.undo).toBeNull();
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
  const previousUndo = result.current.undoToggle;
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
  expect(result.current.undo).toBeNull();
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
  expect(result.current.undo).not.toBeNull();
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
  expect(result.current.undo).toBeNull();
  await act(async () => {
    await result.current.undoToggle();
  });
  expect(api.apiUpdateShoppingItem).toHaveBeenCalledTimes(1);
});
test.each(['edit', 'move', 'delete', 'list', 'create', 'template'])('late %s mutation cannot roll back a different family', async kind => {
  const {
    result,
    rerender
  } = await setup();
  const response = deferred();
  const mutation = {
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
  expect(mockError).not.toHaveBeenCalled();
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
test('Undo expires after six seconds and a timestamp-only update invalidates it', async () => {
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
  expect(result.current.undo).toBeNull();
  serverItems = [original];
  act(() => mockWs({
    type: 'item_updated',
    item: original
  }));
  jest.useFakeTimers();
  await act(async () => {
    await result.current.toggleItem(1, false);
  });
  expect(result.current.undo).not.toBeNull();
  act(() => jest.advanceTimersByTime(6000));
  expect(result.current.undo).toBeNull();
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
  const { result } = renderHook(() => useShopping());
  act(() => result.current.setActiveListId(20));
  await act(async () => { await result.current.deleteItem(101); });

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
  const { result } = renderHook(() => useShopping());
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
