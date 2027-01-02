import { fireEvent, render, screen, waitFor, within, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import ShoppingView from '../../components/ShoppingView';
import { buildMessages } from '../../lib/i18n';
let mockApp, mockShopping;
jest.mock('../../contexts/AppContext', () => ({
  useApp: () => mockApp
}));
jest.mock('../../hooks/useShopping', () => ({
  useShopping: () => mockShopping
}));
const mockToastSuccess = jest.fn(() => 41);
const mockToastDismiss = jest.fn();
jest.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({
    success: mockToastSuccess,
    error: jest.fn(),
    dismiss: mockToastDismiss
  })
}));
jest.mock('../../contexts/UndoContext', () => ({ useUndo: () => ({ finish: async () => true }) }));
jest.mock('../../lib/api');
const api = require('../../lib/api');
const apple = {
  id: 1,
  list_id: 10,
  name: 'Äpfel',
  spec: '1 kg',
  category: 'Obst & Gemüse',
  checked: false,
  notes: 'Elstar'
};
const milk = {
  id: 2,
  list_id: 10,
  name: 'Milch',
  spec: '2 l',
  category: 'Kühlregal',
  checked: false,
  priority: 'urgent'
};
function setup(overrides = {}, app = {}) {
  mockApp = {
    members: [],
    messages: buildMessages('de'),
    demoMode: true,
    familyId: 1,
    me: {
      id: 1
    },
    isChild: false,
    ...app
  };
  mockShopping = {
    shoppingLists: [{
      id: 10,
      name: 'Wocheneinkauf'
    }, {
      id: 20,
      name: 'Drogerie'
    }],
    activeListId: 10,
    activeList: {
      id: 10,
      name: 'Wocheneinkauf'
    },
    items: [apple, milk],
    uncheckedItems: [apple, milk],
    checkedItems: [],
    categories: [],
    templates: [],
    storeLinks: [],
    itemInputRef: {
      current: null
    },
    pendingItemIds: new Set(),
    newListName: '',
    ...Object.fromEntries(['setActiveListId', 'setNewListName', 'createList', 'updateListDetails', 'addProduct', 'toggleItem', 'editItem', 'deleteItem', 'deleteList', 'completeTrip', 'restoreItem', 'addRecipeIngredients', 'undoToggle', 'createTemplate', 'updateTemplate', 'deleteTemplate', 'applyTemplate', 'reloadItems'].map(key => [key, jest.fn().mockResolvedValue(true)])),
    ...overrides
  };
  return render(<ShoppingView />);
}
beforeEach(() => {
  api.apiListRecipes.mockResolvedValue({
    ok: true,
    data: []
  });
  api.apiListMealPlans.mockResolvedValue({
    ok: true,
    data: []
  });
  window.PointerEvent = MouseEvent;
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
const dialog = () => within(screen.getByRole('dialog'));
async function saveEdit(expected) {
  fireEvent.click(dialog().getByRole('button', { name: 'Speichern', exact: true }));
  await waitFor(() => expect(mockShopping.editItem).toHaveBeenCalledWith(1, expect.objectContaining(expected)));
}
function openTemplates() {
  fireEvent.click(screen.getAllByRole('button', { name: 'Listenoptionen' })[0]);
  fireEvent.click(dialog().getByRole('button', { name: 'Einkaufsvorlagen' }));
}
function startBreakfastTemplate() {
  openTemplates();
  fireEvent.click(dialog().getByRole('button', { name: 'Neue Vorlage', exact: true }));
  fireEvent.change(screen.getByPlaceholderText('z.B. Wocheneinkauf'), { target: { value: 'Breakfast' } });
  fireEvent.change(screen.getByPlaceholderText('Vorlagenartikel'), { target: { value: 'Bread' } });
}
function pressApple() {
  jest.useFakeTimers();
  setup();
  const item = screen.getByRole('checkbox', { name: /^Äpfel,/ });
  fireEvent.pointerDown(item, { button: 0, clientX: 10, clientY: 10 });
  return item;
}
function deleteViaDetails() {
  fireEvent.click(screen.getByRole('button', { name: 'Details zu Äpfel' }));
  fireEvent.click(dialog().getByRole('button', { name: /Löschen/ }));
}
test('renders the mockup tiles, department groups and real progress', () => {
  setup();
  expect(screen.getByRole('heading', {
    name: 'Einkauf',
    level: 1
  })).toBeVisible();
  expect(screen.getByRole('region', {
    name: 'Obst & Gemüse'
  })).toBeVisible();
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  expect(screen.getByRole('checkbox', {
    name: /^Äpfel,/
  })).not.toBeChecked();
});
test('tile text checks an item while its three-dot control opens details', () => {
  setup();
  fireEvent.click(screen.getByRole('checkbox', {
    name: /^Äpfel,/
  }));
  expect(mockShopping.toggleItem).toHaveBeenCalledWith(1, false);
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Milch'
  }));
  expect(dialog().getByLabelText('Details für die Familie')).toBeVisible();
  expect(mockShopping.toggleItem).toHaveBeenCalledTimes(1);
});
test('search parses quantity and submits the product without losing its category', async () => {
  setup();
  const search = screen.getByRole('combobox', {
    name: 'Artikel suchen oder mit Menge hinzufügen'
  });
  fireEvent.change(search, {
    target: {
      value: '2 kg Äpfel'
    }
  });
  fireEvent.submit(search.closest('form'));
  await waitFor(() => expect(mockShopping.addProduct).toHaveBeenCalledWith(expect.objectContaining({
    name: 'Äpfel',
    spec: '2 kg',
    category: 'Obst & Gemüse'
  })));
});
test('keyboard suggestions are not active before input and support selection and Escape', async () => {
  setup();
  const search = screen.getByRole('combobox', {
    name: 'Artikel suchen oder mit Menge hinzufügen'
  });
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  fireEvent.focus(search);
  fireEvent.change(search, {
    target: {
      value: 'Zitr'
    }
  });
  expect(screen.getByRole('option', {
    name: /Zitronen/
  })).toBeVisible();
  fireEvent.keyDown(search, {
    key: 'ArrowDown'
  });
  expect(search).toHaveAttribute('aria-activedescendant', 'shop-suggestion-0');
  fireEvent.keyDown(search, {
    key: 'Enter'
  });
  await waitFor(() => expect(mockShopping.addProduct).toHaveBeenCalledWith(expect.objectContaining({
    name: 'Zitronen'
  })));
  fireEvent.change(search, {
    target: {
      value: 'Mil'
    }
  });
  fireEvent.keyDown(search, {
    key: 'Escape'
  });
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
});
test('editing saves metadata and selected target list', async () => {
  setup();
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  fireEvent.change(dialog().getByLabelText('Menge'), {
    target: {
      value: '3'
    }
  });
  fireEvent.change(dialog().getByLabelText('Details für die Familie'), {
    target: {
      value: 'Bio'
    }
  });
  fireEvent.change(dialog().getByLabelText('Dringlichkeit'), {
    target: {
      value: 'urgent'
    }
  });
  fireEvent.change(dialog().getByLabelText('Einkaufsliste'), {
    target: {
      value: '20'
    }
  });
  await saveEdit({
    spec: '3 kg',
    notes: 'Bio',
    priority: 'urgent',
    list_id: 20
  });
});
test('failed save keeps the editor and input visible', async () => {
  setup({
    editItem: jest.fn().mockResolvedValue(false)
  });
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  fireEvent.click(dialog().getByRole('button', {
    name: 'Speichern',
    exact: true
  }));
  expect(await dialog().findByRole('alert')).toBeVisible();
  expect(dialog().getByLabelText('Artikel')).toHaveValue('Äpfel');
});
test('Cancel closes details without a write', () => {
  setup();
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  fireEvent.click(dialog().getByRole('button', {
    name: 'Abbrechen'
  }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mockShopping.editItem).not.toHaveBeenCalled();
});
test('child controls allow checking but hide product/list mutations', () => {
  setup({}, {
    isChild: true
  });
  expect(screen.queryByRole('button', {
    name: 'Details zu Äpfel'
  })).toBeNull();
  expect(screen.queryByRole('button', {
    name: 'Neue Einkaufsliste',
    exact: true
  })).toBeNull();
  expect(screen.queryByRole('combobox', {
    name: 'Artikel suchen oder mit Menge hinzufügen'
  })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', {
    name: /^Äpfel,/
  }));
  expect(mockShopping.toggleItem).toHaveBeenCalled();
});
test('only urgent filters open items without altering basket counts', () => {
  setup();
  fireEvent.click(screen.getByRole('button', {
    name: 'Dringend 1'
  }));
  expect(screen.queryByRole('checkbox', {
    name: /^Äpfel,/
  })).toBeNull();
  expect(screen.getByRole('checkbox', {
    name: /^Milch,/
  })).toBeVisible();
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
});
test('department order saves against the current list and supports custom categories', async () => {
  setup({
    activeList: { id: 10, name: 'Wocheneinkauf', category_order: ['Mein Laden', 'Kühlregal'] },
    uncheckedItems: [{
      ...apple,
      category: 'Mein Laden'
    }, milk]
  });
  fireEvent.click(screen.getByRole('button', {
    name: 'Kategorien'
  }));
  fireEvent.click(dialog().getByRole('button', {
    name: 'Mein Laden nach unten'
  }));
  fireEvent.click(dialog().getByRole('button', {
    name: 'Reihenfolge speichern'
  }));
  await waitFor(() => expect(mockShopping.updateListDetails).toHaveBeenCalled());
  expect(mockShopping.updateListDetails.mock.calls[0][0].category_order.slice(0, 2)).toEqual(['Kühlregal', 'Mein Laden']);
});
test('completing uses the archive operation after confirmation and exposes recent products', async () => {
  const checked = {
    ...apple,
    checked: true
  };
  setup({
    items: [checked, milk],
    checkedItems: [checked],
    uncheckedItems: [milk]
  });
  const details = document.querySelector('.shop-done');
  details.open = true;
  fireEvent(details, new Event("toggle"));
  fireEvent.click(screen.getByRole('button', {
    name: 'Einkauf abschließen',
    exact: true
  }));
  expect(mockShopping.completeTrip).not.toHaveBeenCalled();
  fireEvent.click(dialog().getByRole('button', {
    name: 'Einkauf abschließen',
    exact: true
  }));
  await waitFor(() => expect(mockShopping.completeTrip).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', {
    name: 'Zuletzt',
    exact: true
  }));
  expect(screen.getByRole('button', {
    name: 'Äpfel, hinzufügen',
    exact: true
  })).toBeVisible();
});
test('preferences stay scoped to the family and user', () => {
  setup();
  expect(screen.getByRole('button', {
    name: 'Listenansicht',
    exact: true
  })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', {
    name: 'Kachelansicht',
    exact: true
  }));
  expect(JSON.parse(localStorage.getItem('tribu_shopping_ui_v2:demo:1')).layout).toBe('tiles');
});

test('compact rows replace a layout saved before they became the default', () => {
  localStorage.setItem('tribu_shopping_ui:demo:1', JSON.stringify({ layout: 'tiles', favorites: ['apfel'] }));
  setup();
  expect(screen.getByRole('button', {
    name: 'Listenansicht',
    exact: true
  })).toHaveAttribute('aria-pressed', 'true');
});
test('sharing is a text snapshot of open products and includes notes', () => {
  const checked = { ...milk, id: 3, name: 'Brot', checked: true };
  setup({ items: [apple, milk, checked], uncheckedItems: [apple, milk], checkedItems: [checked] });
  fireEvent.click(screen.getByRole('button', {
    name: 'Liste weitergeben',
    exact: true
  }));
  const snapshot = dialog().getByRole('textbox', { name: 'Einkaufsliste als Text' }).value;
  expect(snapshot).toContain('Äpfel · 1 kg · Elstar');
  expect(snapshot).not.toContain('Brot');
});
test('store search remains reachable from item details without checking', () => {
  setup({
    storeLinks: [{
      id: 1,
      name: 'Shop',
      url_template: 'https://example.com/?q={query}'
    }]
  });
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  fireEvent.click(dialog().getByRole('button', {
    name: 'Online suchen'
  }));
  expect(screen.getByRole('link', {
    name: /Shop/
  })).toHaveAttribute('href', 'https://example.com/?q=%C3%84pfel');
  expect(mockShopping.toggleItem).not.toHaveBeenCalled();
});
test('a closed basket says when something in it still waits for the network', () => {
  const view = setup({ checkedItems: [milk], uncheckedItems: [apple], waitingItemIds: new Set([milk.id]) });
  const summary = view.container.querySelector('.shop-done > summary');
  expect(summary).toHaveTextContent('Wartet auf Netz');
  const details = summary.parentElement;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(summary).not.toHaveTextContent('Wartet auf Netz');
});
test('store search asks before it drops what was changed', () => {
  setup({ storeLinks: [{ id: 1, name: 'Shop', url_template: 'https://example.com/?q={query}' }] });
  fireEvent.click(screen.getByRole('button', { name: 'Details zu Äpfel' }));
  fireEvent.input(dialog().getByDisplayValue('Äpfel'), { target: { value: 'Birnen' } });
  const search = () => dialog().getByText('Online suchen');
  fireEvent.click(search());
  fireEvent.click(dialog().getByRole('button', { name: 'Weiter bearbeiten' }));
  expect(dialog().getByDisplayValue('Birnen')).toBeVisible();
  fireEvent.click(search());
  fireEvent.click(dialog().getByRole('button', { name: 'Verwerfen' }));
  expect(screen.getByRole('link', { name: /Shop/ })).toHaveAttribute('href', 'https://example.com/?q=%C3%84pfel');
});
test('list menu preserves template creation and application', async () => {
  setup({
    templates: [{
      id: 1,
      name: 'Frühstück',
      items: [{
        name: 'Brot'
      }]
    }]
  });
  openTemplates();
  fireEvent.click(dialog().getByText('Frühstück').closest('article').querySelector('.shopping-template-apply'));
  await waitFor(() => expect(mockShopping.applyTemplate).toHaveBeenCalledWith(1));
});
test('a template is deleted after a question in the same dialog, which starts on the safe choice', async () => {
  setup({ templates: [{ id: 1, name: 'Frühstück', items: [] }] });
  openTemplates();
  const ask = () => fireEvent.click(dialog().getByRole('button', { name: 'Vorlage löschen: Frühstück' }));
  ask();
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(dialog().getByText('„Frühstück“ endgültig löschen?')).toBeVisible();
  const cancel = dialog().getByRole('button', { name: 'Abbrechen' });
  expect(cancel).toHaveFocus();
  fireEvent.click(cancel);
  expect(mockShopping.deleteTemplate).not.toHaveBeenCalled();
  ask();
  fireEvent.click(dialog().getByRole('button', { name: 'Vorlage löschen' }));
  await waitFor(() => expect(mockShopping.deleteTemplate).toHaveBeenCalledWith(1));
  expect(await screen.findByRole('dialog', { name: 'Eure Einkaufsvorlagen' })).toBeVisible();
});
test('English UI uses the translation bundle', () => {
  setup({}, {
    messages: buildMessages('en')
  });
  expect(screen.getByRole('heading', {
    name: 'Shopping',
    level: 1
  })).toBeVisible();
  expect(screen.getByRole('button', {
    name: 'New shopping list',
    exact: true
  })).toBeVisible();
});
test.each([[[]], [[{
  id: 1,
  name: 'Unsafe',
  url_template: 'javascript:{query}'
}]]])('invalid or absent store links do not expose search', stores => {
  setup({
    storeLinks: stores
  });
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  expect(dialog().queryByRole('button', {
    name: 'Online suchen'
  })).toBeNull();
});
test('store picker encodes names, protects the opener and restores focus on Escape', async () => {
  setup({
    storeLinks: [{
      id: 1,
      name: 'Shop',
      url_template: 'https://example.com/?q={query}'
    }]
  });
  const details = screen.getByRole('button', {
    name: 'Details zu Äpfel'
  });
  details.focus();
  fireEvent.click(details);
  fireEvent.click(dialog().getByRole('button', {
    name: 'Online suchen'
  }));
  const link = screen.getByRole('link', {
    name: /Shop/
  });
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(link).toHaveFocus();
  // Escape: the native modal dialog fires cancel.
  fireEvent(screen.getByRole('dialog'), new Event('cancel', {
    cancelable: true
  }));
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(details).toHaveFocus());
});
test('whitespace search never shows suggestions; clearing and typing reopens them', () => {
  setup();
  const input = screen.getByRole('combobox', {
    name: 'Artikel suchen oder mit Menge hinzufügen'
  });
  fireEvent.focus(input);
  fireEvent.change(input, {
    target: {
      value: '   '
    }
  });
  expect(screen.queryByRole('listbox')).toBeNull();
  fireEvent.change(input, {
    target: {
      value: 'Zitr'
    }
  });
  expect(screen.getByRole('listbox')).toBeVisible();
  fireEvent.change(input, {
    target: {
      value: ''
    }
  });
  expect(screen.queryByRole('listbox')).toBeNull();
  fireEvent.change(input, {
    target: {
      value: 'Mil'
    }
  });
  expect(screen.getByRole('option', {
    name: /Milch/
  })).toBeVisible();
});
test('Escape closes an edited product without persisting changes', () => {
  setup();
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  fireEvent.change(dialog().getByLabelText('Artikel'), {
    target: {
      value: 'Changed'
    }
  });
  fireEvent(screen.getByRole('dialog'), new Event('cancel', {
    bubbles: true,
    cancelable: true
  }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mockShopping.editItem).not.toHaveBeenCalled();
});
test('clearing notes and the photo sends explicit null in one edit', async () => {
  const item = {
    ...apple,
    photo: 'data:image/png;base64,iVBORw0KGgo='
  };
  setup({
    items: [item],
    uncheckedItems: [item]
  });
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  fireEvent.change(dialog().getByLabelText('Details für die Familie'), {
    target: {
      value: ''
    }
  });
  fireEvent.click(dialog().getByRole('button', {
    name: 'Foto entfernen'
  }));
  await saveEdit({ photo: null, notes: null });
});
test('lists show the photo thumbnail and editing other details keeps the stored photo', async () => {
  const thumbnail = 'data:image/webp;base64,UklGRg==';
  const item = {
    ...apple,
    photo: null,
    photo_thumbnail: thumbnail
  };
  setup({
    items: [item],
    uncheckedItems: [item]
  });
  const tile = screen.getByRole('checkbox', {
    name: /^Äpfel,/
  });
  expect(tile.querySelector('img')).toHaveAttribute('src', thumbnail);
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  expect(dialog().getByAltText('Produktfoto')).toHaveAttribute('src', thumbnail);
  fireEvent.change(dialog().getByLabelText('Details für die Familie'), {
    target: {
      value: 'Boskop'
    }
  });
  await saveEdit({ notes: 'Boskop' });
  expect(mockShopping.editItem.mock.calls[0][1]).not.toHaveProperty('photo');
});
test.each([['image/gif', 1], ['image/png', 6 * 1024 * 1024]])('photo rejects %s with %s bytes before uploading', async (type, size) => {
  setup();
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  const file = new File(['a'], 'photo', {
    type
  });
  Object.defineProperty(file, 'size', {
    value: size
  });
  fireEvent.change(dialog().getByLabelText('Produktfoto (optional)'), {
    target: {
      files: [file]
    }
  });
  expect(await dialog().findByRole('alert')).toHaveTextContent('5 MB');
  expect(mockShopping.editItem).not.toHaveBeenCalled();
});
test('long press opens details and suppresses the release click', () => {
  const item = pressApple();
  act(() => jest.advanceTimersByTime(600));
  fireEvent.pointerUp(item);
  fireEvent.click(item);
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(mockShopping.toggleItem).not.toHaveBeenCalled();
  jest.useRealTimers();
});
test('pointer movement cancels a long press so scrolling does not open details', () => {
  const item = pressApple();
  fireEvent.pointerMove(item, {
    clientX: 10,
    clientY: 50
  });
  act(() => jest.advanceTimersByTime(600));
  expect(screen.queryByRole('dialog')).toBeNull();
  jest.useRealTimers();
});
test('a child long press still permits checking but never details or completion', () => {
  jest.useFakeTimers();
  setup({}, {
    isChild: true
  });
  const item = screen.getByRole('checkbox', {
    name: /^Äpfel,/
  });
  fireEvent.pointerDown(item, {
    button: 0
  });
  act(() => jest.advanceTimersByTime(600));
  fireEvent.pointerUp(item);
  fireEvent.click(item);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mockShopping.toggleItem).toHaveBeenCalledWith(1, false);
  fireEvent.click(screen.getAllByRole('button', {
    name: 'Listenoptionen'
  })[0]);
  expect(dialog().queryByRole('button', {
    name: 'Einkauf abschließen',
    exact: true
  })).toBeNull();
  expect(dialog().queryByRole('button', {
    name: 'Liste bearbeiten'
  })).toBeNull();
  jest.useRealTimers();
});
test('custom, Unicode, uncategorized and case-equivalent categories remain visible', () => {
  const rows = [{
    ...apple,
    category: 'Mein Laden'
  }, {
    ...milk,
    category: 'mein laden'
  }, {
    ...apple,
    id: 3,
    name: 'Σ',
    category: 'Σ'
  }, {
    ...apple,
    id: 4,
    name: 'Unknown',
    category: null
  }];
  setup({
    items: rows,
    uncheckedItems: rows
  });
  expect(screen.getAllByRole('region', {
    name: /Mein Laden/i
  })).toHaveLength(1);
  expect(within(screen.getByRole('region', {
    name: 'Mein Laden'
  })).getAllByRole('checkbox')).toHaveLength(2);
  expect(screen.getByRole('region', {
    name: 'Σ'
  })).toBeVisible();
  expect(screen.getByRole('region', {
    name: 'Sonstiges'
  })).toBeVisible();
});
test('list rename and icon are saved together and only after confirmation', async () => {
  setup();
  fireEvent.click(screen.getAllByRole('button', {
    name: 'Listenoptionen'
  })[0]);
  fireEvent.click(dialog().getByRole('button', {
    name: 'Liste bearbeiten'
  }));
  fireEvent.change(dialog().getByLabelText('Listenname'), {
    target: {
      value: 'Market'
    }
  });
  fireEvent.click(dialog().getByRole('button', {
    name: 'Herz'
  }));
  expect(mockShopping.updateListDetails).not.toHaveBeenCalled();
  fireEvent.click(dialog().getByRole('button', {
    name: 'Speichern'
  }));
  await waitFor(() => expect(mockShopping.updateListDetails).toHaveBeenCalledWith({
    name: 'Market',
    icon: 'heart'
  }));
});
test('template editor preserves name, quantities and categories across create/edit', async () => {
  setup();
  startBreakfastTemplate();
  fireEvent.change(screen.getByLabelText('Menge/Details'), {
    target: {
      value: '2 loaves'
    }
  });
  fireEvent.change(screen.getByLabelText('Kategorie'), {
    target: {
      value: 'Bakery'
    }
  });
  fireEvent.click(screen.getByRole('button', {
    name: 'Vorlage speichern'
  }));
  await waitFor(() => expect(mockShopping.createTemplate).toHaveBeenCalledWith({
    name: 'Breakfast',
    items: [{
      name: 'Bread',
      spec: '2 loaves',
      category: 'Bakery'
    }]
  }));
});
test('failed template save keeps the draft and reports an error', async () => {
  setup({
    createTemplate: jest.fn().mockResolvedValue(false)
  });
  startBreakfastTemplate();
  fireEvent.click(screen.getByRole('button', {
    name: 'Vorlage speichern'
  }));
  expect(await dialog().findByRole('alert')).toBeVisible();
  expect(screen.getByPlaceholderText('Vorlagenartikel')).toHaveValue('Bread');
});
test('family/user preferences are isolated and revisiting restores only that scope', () => {
  const view = setup({}, {
    demoMode: false
  });
  fireEvent.click(screen.getByRole('button', {
    name: 'Kachelansicht',
    exact: true
  }));
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  fireEvent.click(dialog().getByRole('button', {
    name: 'Favorit speichern'
  }));
  mockApp = {
    ...mockApp,
    familyId: 2
  };
  view.rerender(<ShoppingView />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', {
    name: 'Listenansicht'
  })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  expect(dialog().getByRole('button', {
    name: 'Favorit speichern'
  })).toBeVisible();
  mockApp = {
    ...mockApp,
    familyId: 1,
    me: {
      id: 2
    }
  };
  view.rerender(<ShoppingView />);
  expect(screen.getByRole('button', {
    name: 'Listenansicht'
  })).toHaveAttribute('aria-pressed', 'true');
  mockApp = {
    ...mockApp,
    me: {
      id: 1
    }
  };
  view.rerender(<ShoppingView />);
  expect(screen.getByRole('button', {
    name: 'Kachelansicht'
  })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  expect(dialog().getByRole('button', {
    name: 'Favorit entfernen'
  })).toBeVisible();
});
test('Recent restores the selected history record with its metadata instead of adding a replacement', async () => {
  const item = {
    ...apple,
    checked: true,
    archived: true,
    photo: 'data:image/png;base64,iVBORw0KGgo=',
    priority: 'urgent'
  };
  setup({
    items: [item],
    uncheckedItems: []
  });
  fireEvent.click(screen.getByRole('button', {
    name: 'Zuletzt',
    exact: true
  }));
  fireEvent.click(screen.getByRole('button', {
    name: 'Äpfel, hinzufügen'
  }));
  await waitFor(() => expect(mockShopping.restoreItem).toHaveBeenCalledWith(1));
  expect(mockShopping.addProduct).not.toHaveBeenCalled();
});
test('a pending editor response cannot close a new editor after switching lists', async () => {
  let resolve;
  const pending = new Promise(done => {
    resolve = done;
  });
  const view = setup({
    editItem: jest.fn(() => pending)
  });
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Äpfel'
  }));
  fireEvent.click(dialog().getByRole('button', {
    name: 'Speichern',
    exact: true
  }));
  mockShopping = {
    ...mockShopping,
    activeListId: 20
  };
  view.rerender(<ShoppingView />);
  fireEvent.click(screen.getByRole('button', {
    name: 'Details zu Milch'
  }));
  await act(async () => {
    resolve(true);
    await pending;
  });
  expect(dialog().getByLabelText('Artikel')).toHaveValue('Milch');
});
test('today meal card follows the real meal_name contract and pre-deselects both open and basket ingredients', async () => {
  api.apiListRecipes.mockResolvedValue({
    ok: true,
    data: [{
      id: 41,
      title: 'Family supper',
      servings: 4,
      ingredients: [{
        name: 'Äpfel'
      }, {
        name: 'Milch'
      }, {
        name: 'Salt'
      }]
    }]
  });
  api.apiListMealPlans.mockResolvedValue({
    ok: true,
    data: [{
      meal_name: 'Family supper'
    }]
  });
  setup({
    items: [apple, {
      ...milk,
      checked: true
    }],
    uncheckedItems: [apple],
    checkedItems: [{
      ...milk,
      checked: true
    }]
  }, {
    demoMode: false
  });
  fireEvent.click(await screen.findByRole('button', {
    name: 'Zutaten auswählen'
  }));
  expect(dialog().getByRole('checkbox', {
    name: /Äpfel/
  })).not.toBeChecked();
  expect(dialog().getByRole('checkbox', {
    name: /Milch/
  })).not.toBeChecked();
  expect(dialog().getByRole('checkbox', {
    name: /Salt/
  })).toBeChecked();
  fireEvent.click(dialog().getByRole('button', {
    name: 'Ausgewählte Zutaten hinzufügen'
  }));
  await waitFor(() => expect(mockShopping.addRecipeIngredients).toHaveBeenCalledWith(41, ['Salt']));
});
test('deleting the selected list while its dialog is open renders the remaining list without crashing', () => {
  const view = setup();
  fireEvent.click(screen.getAllByRole('button', {
    name: 'Listenoptionen'
  })[0]);
  fireEvent.click(dialog().getByRole('button', {
    name: 'Liste löschen',
    exact: true
  }));
  mockShopping = {
    ...mockShopping,
    activeList: null,
    shoppingLists: [{
      id: 20,
      name: 'Other'
    }]
  };
  expect(() => view.rerender(<ShoppingView />)).not.toThrow();
  expect(screen.getByRole('heading', {
    name: 'Einkauf',
    level: 1
  })).toBeVisible();
});

test('a custom favourite remains available on another list in the same browser scope', () => {
  const custom={...apple,name:'Coconut drink'};
  const view=setup({items:[custom],uncheckedItems:[custom]});
  fireEvent.click(screen.getByRole('button',{name:'Details zu Coconut drink'}));
  fireEvent.click(dialog().getByRole('button',{name:'Favorit speichern'}));
  fireEvent.click(dialog().getByRole('button',{name:'Abbrechen'}));
  mockShopping={...mockShopping,activeListId:20,activeList:{id:20,name:'Other'},items:[],uncheckedItems:[]};
  view.rerender(<ShoppingView/>);
  expect(screen.getByRole('button',{name:'Coconut drink, hinzufügen'})).toBeVisible();
});

test.each([
  ['Favoriten', false],
  ['Favoriten', true],
  ['Katalog', false],
  ['Katalog', true],
])('%s adds a custom product descriptor when its saved row has archived=%s', async (tab, archived) => {
  const custom = {
    ...apple,
    id: 77,
    name: 'Windeln',
    category: 'Babybedarf',
    spec: '3 Packungen',
    notes: 'Size 4',
    photo: 'data:image/png;base64,iVBORw0KGgo=',
    priority: 'urgent',
  };
  const view = setup({items: [custom], uncheckedItems: [custom]});
  fireEvent.click(screen.getByRole('button', {name: 'Details zu Windeln'}));
  fireEvent.click(dialog().getByRole('button', {name: 'Favorit speichern'}));
  fireEvent.click(dialog().getByRole('button', {name: 'Abbrechen'}));

  const checked = {...custom, checked: true, archived, checked_at: '2026-09-20T12:00:00Z'};
  mockShopping = {
    ...mockShopping,
    items: [checked],
    uncheckedItems: [],
    checkedItems: archived ? [] : [checked],
    restoreItem: jest.fn().mockResolvedValue(false),
  };
  view.rerender(<ShoppingView />);
  fireEvent.click(within(screen.getByRole('group', {name: 'Artikel entdecken'})).getByRole('button', {name: tab}));
  if (tab === 'Katalog') {
    fireEvent.change(screen.getByRole('combobox', {name: 'Artikelkategorie'}), {
      target: {value: 'Babybedarf'},
    });
  }
  const add = screen.getByRole('button', {name: 'Windeln, hinzufügen'});
  expect(add).toBeEnabled();
  fireEvent.click(add);

  await waitFor(() => expect(mockShopping.addProduct).toHaveBeenCalledWith({
    name: 'Windeln', spec: '1', category: 'Babybedarf',
  }));
  expect(mockShopping.addProduct).toHaveBeenCalledTimes(1);
  expect(mockShopping.restoreItem).not.toHaveBeenCalled();
  await waitFor(() => expect(add).toBeEnabled());
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('deleting a product closes its editor and hands the deletion over once', () => {
  setup();
  deleteViaDetails();
  expect(mockShopping.deleteItem.mock.calls).toEqual([[apple.id]]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a trip started elsewhere stays on after the first render', () => {
  sessionStorage.setItem('tribu_shopping_trip', '1');
  setup();
  expect(document.querySelector('.shop-trip-banner')).toBeInTheDocument();
  expect(sessionStorage.getItem('tribu_shopping_trip')).toBeNull();
});

test.each([
  ['de', [apple], '1 Artikel fehlt noch'],
  ['de', [apple, milk], '2 Artikel fehlen noch'],
  ['en', [apple], '1 item still to buy'],
  ['en', [apple, milk], '2 items still to buy'],
])('shopping mode banner pluralizes %s open items (%#)', (lang, openItems, expected) => {
  sessionStorage.setItem('tribu_shopping_trip', '1');
  setup({ items: openItems, uncheckedItems: openItems }, { lang, messages: buildMessages(lang) });
  expect(document.querySelector('.shop-trip-banner')).toHaveTextContent(expected);
});

test('rows swipe into the basket or away, with a tick at the threshold', () => {
  const vibrate = jest.fn();
  navigator.vibrate = vibrate;
  try {
    setup();
    const swipe = (name, dx) => {
      const row = screen.getByRole('checkbox', { name });
      fireEvent.pointerDown(row, { clientX: 150, clientY: 10, button: 0 });
      fireEvent.pointerMove(row, { clientX: 150 + dx / 2, clientY: 10 });
      fireEvent.pointerMove(row, { clientX: 150 + dx, clientY: 10 });
      fireEvent.pointerUp(row, { clientX: 150 + dx, clientY: 10 });
      fireEvent.click(row);
    };

    swipe(/^Äpfel,/, 100);
    // The click that ends the swipe is not a second tap.
    expect(mockShopping.toggleItem).toHaveBeenCalledTimes(1);
    expect(mockShopping.toggleItem).toHaveBeenCalledWith(1, false);
    expect(vibrate).toHaveBeenCalledTimes(1);

    swipe(/^Milch,/, -100);
    expect(mockShopping.deleteItem.mock.calls).toEqual([[2]]);

    // Short moves do nothing.
    swipe(/^Milch,/, 40);
    expect(mockShopping.toggleItem).toHaveBeenCalledTimes(1);
  } finally {
    delete navigator.vibrate;
  }
});

test('children do not swipe products away', () => {
  setup({}, { isChild: true });
  const row = screen.getByRole('checkbox', { name: /^Milch,/ });
  fireEvent.pointerDown(row, { clientX: 150, clientY: 10, button: 0 });
  fireEvent.pointerMove(row, { clientX: 100, clientY: 10 });
  fireEvent.pointerMove(row, { clientX: 40, clientY: 10 });
  fireEvent.pointerUp(row, { clientX: 40, clientY: 10 });
  expect(screen.getByRole('checkbox', { name: /^Milch,/ })).toBeVisible();
  expect(mockShopping.deleteItem).not.toHaveBeenCalled();
});

test('shopping mode tells the family who is out shopping, and when it ends', () => {
  api.apiSetShoppingTrip = jest.fn().mockResolvedValue({ ok: true });
  sessionStorage.setItem('tribu_shopping_trip', '1');
  setup({}, { demoMode: false });
  expect(api.apiSetShoppingTrip).toHaveBeenCalledWith(10, true);
  fireEvent.click(screen.getByRole('button', { name: /Beenden/ }));
  expect(api.apiSetShoppingTrip).toHaveBeenLastCalledWith(10, false);
});

test('shows who else is shopping with the list', () => {
  setup({ activeList: { id: 10, name: 'Wocheneinkauf', shopper: { user_id: 2, display_name: 'Anna Braun', since: '2026-09-28T17:00:00' } } });
  expect(screen.getByRole('status')).toHaveTextContent('Anna kauft gerade ein');
});

test('does not announce yourself', () => {
  setup(
    { activeList: { id: 10, name: 'Wocheneinkauf', shopper: { user_id: 1, display_name: 'Dennis', since: '2026-09-28T17:00:00' } } },
    { me: { id: 1, user_id: 1 } },
  );
  expect(screen.queryByText(/kauft gerade ein/)).not.toBeInTheDocument();
});

test('built-in categories show in the reader\'s language', () => {
  setup({}, { messages: buildMessages('en') });
  expect(screen.getByRole('region', { name: 'Fruit & vegetables' })).toBeVisible();
  expect(screen.getByRole('region', { name: 'Chilled' })).toBeVisible();
});
test('the catalogue speaks English to English readers and keeps German favourites (#562)', () => {
  setup({}, { lang: 'en', messages: buildMessages('en') });
  // The default favourites are saved under German names.
  expect(screen.getByRole('button', { name: /^Bananas/ })).toBeVisible();
  expect(screen.getByRole('button', { name: /^Mineral water/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Mineralwasser/ })).not.toBeInTheDocument();
});
test('without categories the list is one flat section and the editor has no category', () => {
  setup({}, { shoppingCategories: false });
  expect(document.querySelector('.shop-category-title')).toBeNull();
  expect(screen.getByRole('checkbox', { name: /^Äpfel,/ })).toBeVisible();
  expect(screen.getByRole('checkbox', { name: /^Milch,/ })).toBeVisible();
  fireEvent.click(screen.getAllByRole('button', { name: /Äpfel/ }).find(button => button.className.includes('shop-tile-menu')));
  expect(dialog().queryByText('Kategorie')).not.toBeInTheDocument();
});
test('the categories sheet turns categories off for the family', async () => {
  const setShoppingCategories = jest.fn();
  api.apiSetShoppingCategories.mockResolvedValue({ ok: true, data: { family_id: 1, enabled: false } });
  api.apiGetShoppingCategoryUsage.mockResolvedValue({ ok: true, data: [] });
  setup({}, { demoMode: false, shoppingCategories: true, setShoppingCategories });
  fireEvent.click(screen.getByRole('button', { name: 'Kategorien' }));
  fireEvent.click(dialog().getByRole('switch', { name: 'Nach Kategorien sortieren' }));
  expect(setShoppingCategories).toHaveBeenCalledWith(false);
  await waitFor(() => expect(api.apiSetShoppingCategories).toHaveBeenCalledWith(1, false));
});
test('own categories can be renamed and deleted from the sheet', async () => {
  const refreshCategories = jest.fn();
  api.apiGetShoppingCategoryUsage.mockResolvedValue({ ok: true, data: [
    { name: 'Obst & Gemüse', builtin: 'produce', items: 1 },
    { name: 'Party', builtin: null, items: 2 },
  ] });
  api.apiRenameShoppingCategory.mockResolvedValue({ ok: true, data: [{ name: 'Feier', builtin: null, items: 2 }] });
  api.apiDeleteShoppingCategory.mockResolvedValue({ ok: true, data: [] });
  setup({ refreshCategories }, { demoMode: false, shoppingCategories: true, setShoppingCategories: jest.fn() });
  fireEvent.click(screen.getByRole('button', { name: 'Kategorien' }));
  // Built-in categories are not listed as the family's own.
  const own = await screen.findAllByTestId('shop-own-category');
  expect(own).toHaveLength(1);
  expect(own[0]).toHaveTextContent('Party');
  expect(own[0]).toHaveTextContent('Artikel: 2');
  fireEvent.click(dialog().getByRole('button', { name: 'Party umbenennen' }));
  fireEvent.change(dialog().getByRole('textbox', { name: 'Neuer Name' }), { target: { value: 'Feier' } });
  fireEvent.click(dialog().getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(api.apiRenameShoppingCategory).toHaveBeenCalledWith(1, 'Party', 'Feier'));
  await waitFor(() => expect(refreshCategories).toHaveBeenCalled());
  expect(await dialog().findByText('Feier')).toBeInTheDocument();
  fireEvent.click(dialog().getByRole('button', { name: 'Feier löschen' }));
  expect(dialog().getByText('„Feier“ löschen? Die Artikel darin landen unter „Sonstiges“.')).toBeInTheDocument();
  fireEvent.click(dialog().getByRole('button', { name: 'Löschen' }));
  await waitFor(() => expect(api.apiDeleteShoppingCategory).toHaveBeenCalledWith(1, 'Feier'));
  expect(await dialog().findByText(/Noch keine eigenen Kategorien/)).toBeInTheDocument();
});

test.each([
  ['adult list with open items', {}, {}, { shown: true }],
  ['child', {}, { isChild: true }, { shown: false }],
  ['shopping mode', {}, {}, { trip: true, shown: false }],
  ['tile layout', {}, {}, { layout: 'tiles', shown: false }],
  ['no open items', { uncheckedItems: [], checkedItems: [{ ...apple, checked: true }] }, {}, { shown: false }],
])('touch swipe hint visibility for %s', (_label, overrides, app, { trip = false, layout = 'list', shown }) => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = jest.fn().mockReturnValue({ matches: true });
  try {
    if (trip) sessionStorage.setItem('tribu_shopping_trip', '1');
    if (layout !== 'list') localStorage.setItem('tribu_shopping_ui_v2:demo:1', JSON.stringify({ layout }));
    setup(overrides, app);
    if (shown) expect(screen.getByRole('note')).toHaveTextContent(/nach links entfernt es/);
    else expect(screen.queryByRole('note')).toBeNull();
  } finally {
    sessionStorage.removeItem('tribu_shopping_trip');
    window.matchMedia = originalMatchMedia;
  }
});

describe('on phones', () => {
  const phone = { isMobile: true };
  const listbar = () => within(screen.getByRole('navigation', { name: 'Einkaufslisten' }));

  test('says the count of the open list once and shows progress as the last row', () => {
    const bread = { ...milk, id: 3, name: 'Brot', checked: true };
    setup({ checkedItems: [bread], items: [apple, milk, bread] }, phone);
    expect(listbar().getByRole('button', { name: /^Wocheneinkauf ?2$/ })).toBeVisible();
    expect(screen.queryByText('noch besorgen')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Wocheneinkauf' })).toBeNull();
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    const basket = screen.getByText(/1 von 3 im Korb/);
    fireEvent.click(basket);
    expect(basket.closest('details')).toHaveAttribute('open');
    expect(within(basket.closest('details')).getByRole('checkbox', { name: /^Brot,/ })).toBeChecked();
  });

  test('reserves the progress row before anything is in the basket', () => {
    setup({}, phone);
    expect(screen.getByText(/0 von 2 im Korb/)).toHaveClass('shop-basket-row');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  });

  test('switches between rows and tiles with one button and keeps the focus on it', () => {
    setup({}, phone);
    const tiles = listbar().getByRole('button', { name: 'Kachelansicht' });
    expect(screen.queryByRole('button', { name: 'Listenansicht' })).toBeNull();
    tiles.focus();
    fireEvent.click(tiles);
    expect(document.querySelector('.shop-tile-grid')).toBeInTheDocument();
    expect(listbar().getByRole('button', { name: 'Listenansicht' })).toHaveFocus();
  });

  test('shelves stay named for screen readers where gaps part them', () => {
    setup({}, phone);
    expect(screen.getByRole('region', { name: 'Obst & Gemüse' })).toBeVisible();
    expect(screen.getByRole('heading', { name: /^Obst & Gemüse/ })).toHaveClass('sr-only');
  });

  test('catalogue, shopping mode and every list action stay in reach', () => {
    setup({}, phone);
    fireEvent.click(within(document.querySelector('.shop-mobile-dock')).getByRole('button', { name: 'Katalog' }));
    expect(dialog().getByRole('group', { name: 'Artikel entdecken' })).toBeVisible();
    fireEvent.click(dialog().getByRole('button', { name: 'Schließen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Listenoptionen' }));
    for (const name of ['Liste bearbeiten', 'Kategorien', 'Einkaufsvorlagen', 'Liste weitergeben', 'So funktioniert die Liste', 'Liste löschen']) {
      expect(dialog().getByRole('button', { name })).toBeEnabled();
    }
    expect(dialog().getByRole('button', { name: 'Zutaten aus Rezepten' })).toBeVisible();
    expect(dialog().getByRole('button', { name: 'Einkauf abschließen' })).toBeDisabled();
    fireEvent.click(dialog().getByRole('button', { name: 'Schließen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Einkaufen' }));
    expect(screen.getByText('Einkaufsmodus')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Kachelansicht' })).toBeVisible();
  });
});

describe.each([
  ['the lists', { shoppingLists: [], activeListId: null, activeList: null }, state => ({ loadState: { shoppingLists: state } })],
  ['the articles', {}, () => ({})],
  ['all articles', { items: [apple], uncheckedItems: [apple] }, () => ({})],
])('while %s are not there yet', (what, shopping, app) => {
  const empty = { items: [], uncheckedItems: [], ...shopping };

  test('loading is not an empty list', () => {
    setup({ ...empty, itemsState: 'loading' }, app('loading'));
    expect(screen.getByRole('status', { name: 'Wird geladen…' })).toBeVisible();
    expect(document.querySelector('.shop-empty')).toBeNull();
  });

  test('a failure says so and can be tried again', () => {
    const retry = jest.fn();
    setup({ ...empty, itemsState: 'failed', reloadItems: retry }, { ...app('failed'), loadShoppingLists: retry });
    expect(document.querySelector('.shop-empty')).toBeNull();
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
