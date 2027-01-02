import { render as renderBare, screen, waitFor, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import MealPlansView from '../../components/MealPlansView';
import { UndoProvider } from '../../contexts/UndoContext';
import { buildDemoMealPlans } from '../../lib/demo-data';
import { buildMessages } from '../../lib/i18n';

jest.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ success: jest.fn(), error: jest.fn() }),
}));

let mockAppState = {};
jest.mock('../../contexts/AppContext', () => ({
  useApp: () => mockAppState,
}));

const apiListMealPlans = jest.fn();
const apiListMealPlanIngredients = jest.fn();
const apiListRecipes = jest.fn();
const apiCreateMealPlan = jest.fn();
const apiDeleteMealPlan = jest.fn();
const apiAddWeekMealIngredientsToShopping = jest.fn();
jest.mock('../../lib/api', () => ({
  apiListMealPlans: (...args) => apiListMealPlans(...args),
  apiListMealPlanIngredients: (...args) => apiListMealPlanIngredients(...args),
  apiListRecipes: (...args) => apiListRecipes(...args),
  apiCreateMealPlan: (...args) => apiCreateMealPlan(...args),
  apiUpdateMealPlan: jest.fn(),
  apiDeleteMealPlan: (...args) => apiDeleteMealPlan(...args),
  apiAddMealIngredientsToShopping: jest.fn(),
  apiAddWeekMealIngredientsToShopping: (...args) => apiAddWeekMealIngredientsToShopping(...args),
}));

const messages = {
  'module.meal_plans.name': 'Essensplan',
  'module.meal_plans.slot_taken': 'Slot belegt',
  'toast.error': 'Fehler',
  'module.meal_plans.add': 'Mahlzeit planen',
  'module.meal_plans.week_ingredients': 'Zutaten dieser Woche',
  'module.meal_plans.week_ingredients_count': '{ingredients} aus {count} Mahlzeiten',
  'module.meal_plans.week_ingredients_count_one': '{ingredients} aus {count} Mahlzeit',
  'module.meal_plans.week_ingredients_review': 'Ansehen und hinzufügen',
  'module.meal_plans.week_ingredients_add': 'Auf die Liste setzen',
  'module.meal_plans.add_title': 'Mahlzeit planen',
  'module.meal_plans.edit_title': 'Mahlzeit bearbeiten',
  'module.meal_plans.cancel': 'Abbrechen',
  'module.meal_plans.save': 'Speichern',
  'module.meal_plans.delete': 'Löschen',
  'module.meal_plans.delete_title': 'Mahlzeit löschen',
  'module.meal_plans.delete_confirm': '{name} wirklich löschen?',
  'module.meal_plans.meal_name_placeholder': 'z.B. Spaghetti',
  'module.meal_plans.meal_name': 'Was gibts?',
  'module.meal_plans.recipe_select': 'Rezept',
  'module.meal_plans.recipe_select_placeholder': 'Aus Rezept übernehmen',
  'module.meal_plans.ingredients': 'Zutaten',
  'module.meal_plans.ingredient_add': 'Zutat',
  'module.meal_plans.ingredient_none': 'Keine Zutaten',
  'module.meal_plans.ingredient_name_placeholder': 'Mehl',
  'module.meal_plans.ingredient_name': 'Zutat',
  'module.meal_plans.ingredient_amount': 'Menge',
  'module.meal_plans.ingredient_unit': 'Einheit',
  'module.meal_plans.ingredient_unit_placeholder': 'g',
  'module.meal_plans.notes_placeholder': 'Notizen',
  'module.meal_plans.notes_aria': 'Notizen',
  'module.meal_plans.empty_cell': 'Leer',
  'module.meal_plans.week': 'Woche',
  'module.meal_plans.today': 'Diese Woche',
  'module.meal_plans.prev_week': 'Vorherige Woche',
  'module.meal_plans.next_week': 'Nächste Woche',
  'module.meal_plans.slot.morning': 'Morgens',
  'module.meal_plans.slot.noon': 'Mittags',
  'module.meal_plans.slot.evening': 'Abends',
  'module.meal_plans.weekday.monday': 'Mo',
  'module.meal_plans.weekday.tuesday': 'Di',
  'module.meal_plans.weekday.wednesday': 'Mi',
  'module.meal_plans.weekday.thursday': 'Do',
  'module.meal_plans.weekday.friday': 'Fr',
  'module.meal_plans.weekday.saturday': 'Sa',
  'module.meal_plans.weekday.sunday': 'So',
  'module.meal_plans.add_for_slot_aria': 'Slot {slot} am {date}',
  'module.meal_plans.edit_aria': 'Edit {name}',
  'module.meal_plans.ingredients_summary_one': '1 Zutat',
  'module.meal_plans.ingredients_summary': '{count} Zutaten',
  'module.meal_plans.drag_aria': 'Ziehen {name}',
  'module.meal_plans.push_to_shopping': 'In Einkaufsliste',
  'module.meal_plans.push_week_to_shopping': 'Woche zur Einkaufsliste hinzufügen',
  'module.meal_plans.push_week_to_shopping_aria': 'Alle Zutaten dieser Woche in Einkaufsliste schieben',
  'module.meal_plans.pushed_one': '1 Zutat auf die Einkaufsliste geschoben',
  'module.meal_plans.pushed_many': '{count} Zutaten auf die Einkaufsliste geschoben',
  confirm: 'Bestätigen',
  cancel: 'Abbrechen',
};

function baseState(overrides) {
  const state = {
    familyId: '1',
    families: [{ family_id: 1, family_name: 'Test' }],
    messages,
    lang: 'de',
    weekStart: 'monday',
    demoMode: false,
    mealPlans: [],
    loadShoppingLists: jest.fn(),
    setMealPlans: (updater) => {
      const current = mockAppState.mealPlans || [];
      const next = typeof updater === 'function' ? updater(current) : updater;
      mockAppState = { ...mockAppState, mealPlans: next };
    },
    ...overrides,
  };
  if (state.demoMode && state.mealPlans.length === 0) {
    state.mealPlans = buildDemoMealPlans(state.lang);
  }
  return state;
}

const freezeDate = (iso) => jest.useFakeTimers({ now: new Date(iso) });

const DEC_MEALS = [
  { id: 1, plan_date: '2026-12-13', slot: 'noon', meal_name: 'Sunday roast', ingredients: [{ name: 'Beef', amount: 800, unit: 'g' }] },
  { id: 2, plan_date: '2026-12-16', slot: 'noon', meal_name: 'Pancakes', ingredients: [{ name: 'Flour', amount: 500, unit: 'g' }] },
  { id: 3, plan_date: '2026-12-20', slot: 'evening', meal_name: 'Pumpkin soup', ingredients: [{ name: 'Pumpkin', amount: 1, unit: 'kg' }] },
];

// New meals start from an empty slot (or the global "+").
const openAdd = () =>
  fireEvent.click(screen.getAllByRole('button', { name: /^Slot .* am / })[0]);

const render = (ui) => renderBare(ui, { wrapper: UndoProvider });

describe('MealPlansView', () => {
  beforeEach(() => {
    apiListMealPlans.mockReset();
    apiListMealPlanIngredients.mockReset();
    apiListRecipes.mockReset();
    apiCreateMealPlan.mockReset();
    require('../../lib/api').apiUpdateMealPlan.mockReset();
    apiDeleteMealPlan.mockReset();
    apiAddWeekMealIngredientsToShopping.mockReset();
    apiListMealPlans.mockResolvedValue({ ok: true, data: [] });
    apiListMealPlanIngredients.mockResolvedValue({ ok: true, data: { items: [] } });
    apiListRecipes.mockResolvedValue({ ok: true, data: [] });
    apiCreateMealPlan.mockResolvedValue({ ok: true, data: {} });
    apiDeleteMealPlan.mockResolvedValue({ ok: true, data: {} });
    apiAddWeekMealIngredientsToShopping.mockResolvedValue({ ok: true, data: { added_count: 2 } });
  });

  afterEach(() => jest.useRealTimers());

  test('renders a plain title, fetches the week, and the grid has 7 day headers + 3 slots', async () => {
    mockAppState = baseState();
    const { container } = render(<MealPlansView />);
    expect(container.querySelector('.meal-plans-page')).toBeInTheDocument();
    // Tribu 2.0 (M1): a plain title, no counters and no header button.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Essensplan');
    expect(container.querySelector('.meal-plan-week-summary')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mahlzeit planen' })).not.toBeInTheDocument();
    await waitFor(() => expect(apiListMealPlans).toHaveBeenCalledTimes(1));
    expect(screen.getAllByText('Morgens').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Mittags').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Abends').length).toBeGreaterThan(0);
    // 21 empty cells (7 days × 3 slots)
    const cells = container.querySelectorAll('.meal-grid-cell');
    expect(cells.length).toBe(21);
  });

  test.each([
    ['en', 'sunday', '2025-12-28', '2026-01-03', 'Sunday', '12/28', /12\/28\/2025\s*–\s*1\/3\/2026/],
    ['de', 'monday', '2025-12-29', '2026-01-04', 'Mo', '29.12.', /29\.12\.2025\s*–\s*0?4\.0?1\.2026/],
  ])('formats %s New Year week headers and range for %s weekStart', async (lang, weekStart, start, end, dayName, dayDate, rangeRe) => {
    freezeDate('2026-01-01T12:00:00');
    mockAppState = baseState({
      lang,
      weekStart,
      messages: lang === 'en' ? buildMessages('en') : messages,
      families: [],
    });
    const { container } = render(<MealPlansView />);
    await waitFor(() => expect(container.querySelector('.meal-grid-day-header')).not.toBeNull());
    expect(apiListMealPlans).toHaveBeenCalledWith('1', start, end);

    const firstHeader = container.querySelector('.meal-grid-day-header');
    expect(firstHeader.querySelector('.meal-grid-day-name')).toHaveTextContent(dayName);
    expect(firstHeader.querySelector('.meal-grid-day-date')).toHaveTextContent(dayDate);
    expect(container.querySelector('.meal-week-nav-label')).toHaveTextContent(rangeRe);
  });

  test('updates the meal-plan week when weekStart changes and keeps it on Today', async () => {
    freezeDate('2026-12-15T12:00:00');
    mockAppState = baseState({ lang: 'de', weekStart: 'monday' });
    const { rerender } = render(<MealPlansView />);
    await waitFor(() => expect(apiListMealPlans).toHaveBeenCalledWith('1', '2026-12-14', '2026-12-20'));

    mockAppState = baseState({ lang: 'de', weekStart: 'sunday' });
    rerender(<MealPlansView />);
    await waitFor(() => expect(apiListMealPlans).toHaveBeenCalledWith('1', '2026-12-13', '2026-12-19'));

    fireEvent.click(screen.getByRole('button', { name: 'Nächste Woche' }));
    await waitFor(() => expect(apiListMealPlans).toHaveBeenCalledWith('1', '2026-12-20', '2026-12-26'));

    fireEvent.click(screen.getByRole('button', { name: 'Diese Woche' }));
    await waitFor(() => expect(apiListMealPlans).toHaveBeenLastCalledWith('1', '2026-12-13', '2026-12-19'));
  });

  test('opens the dialog from an empty slot and shows the meal name field', async () => {
    mockAppState = baseState();
    render(<MealPlansView />);
    await waitFor(() => expect(apiListMealPlans).toHaveBeenCalled());
    openAdd();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('z.B. Spaghetti')).toBeInTheDocument();
  });

  test('demo mode renders local demo meals instead of fetching', async () => {
    mockAppState = baseState({ demoMode: true });
    render(<MealPlansView />);
    await waitFor(() => expect(screen.getByText('Porridge mit Beeren')).toBeInTheDocument());
    expect(apiListMealPlans).not.toHaveBeenCalled();
    expect(apiListRecipes).not.toHaveBeenCalled();
  });

  test('demo mode can create a local meal without calling the API', async () => {
    mockAppState = baseState({ demoMode: true });
    render(<MealPlansView />);
    await waitFor(() => expect(screen.getByText('Porridge mit Beeren')).toBeInTheDocument());

    openAdd();
    fireEvent.change(screen.getByPlaceholderText('z.B. Spaghetti'), { target: { value: 'Demo Suppe' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(screen.getByText('Demo Suppe')).toBeInTheDocument());
    expect(apiCreateMealPlan).not.toHaveBeenCalled();
  });

  test('copies a recipe into the meal dialog before creating the plan', async () => {
    freezeDate('2026-12-15T12:00:00');
    mockAppState = baseState();
    apiListRecipes.mockResolvedValueOnce({
      ok: true,
      data: [
        {
          id: 10,
          title: 'Pancakes',
          ingredients: [
            { name: 'Mehl', amount: 200, unit: 'g' },
            { name: 'Milch', amount: 300, unit: 'ml' },
          ],
        },
      ],
    });

    render(<MealPlansView />);
    await waitFor(() => expect(apiListRecipes).toHaveBeenCalledWith('1'));
    fireEvent.click(await screen.findByRole('button', { name: /^Slot Morgens am 14\.\s*12\./ }));

    fireEvent.change(screen.getByLabelText('Rezept'), { target: { value: '10' } });
    expect(screen.getByPlaceholderText('z.B. Spaghetti')).toHaveValue('Pancakes');
    expect(screen.getByDisplayValue('Mehl')).toBeInTheDocument();
    expect(screen.getByDisplayValue('200')).toBeInTheDocument();
    expect(screen.getByDisplayValue('g')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Milch')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(apiCreateMealPlan).toHaveBeenCalledTimes(1));
    expect(apiCreateMealPlan.mock.calls[0][0]).toMatchObject({
      family_id: 1,
      plan_date: '2026-12-14',
      slot: 'morning',
      meal_name: 'Pancakes',
      ingredients: [
        { name: 'Mehl', amount: 200, unit: 'g' },
        { name: 'Milch', amount: 300, unit: 'ml' },
      ],
    });
  });

  test.each([
    ['en', 'monday', true, ['Monday', 'Sunday']],
    ['de', 'sunday', true, ['Sonntag', 'Samstag']],
    ['de', 'monday', true, ['Montag', 'Sonntag']],
    ['de', 'monday', false, ['Montag', 'Sonntag']],
  ])('uses %s/%s weekStart for preview and shopping push (ok=%s)', async (lang, weekStart, ok, edges) => {
    freezeDate('2026-12-15T12:00:00');
    const [start, end, seen, hidden] = weekStart === 'sunday'
      ? ['2026-12-13', '2026-12-19', 'Beef', 'Pumpkin']
      : ['2026-12-14', '2026-12-20', 'Pumpkin', 'Beef'];
    const weekMessages = buildMessages(lang);
    mockAppState = baseState({ lang, weekStart, messages: weekMessages, shoppingLists: [{ id: 55, name: 'Groceries' }] });
    apiListMealPlans.mockImplementation(async (_fid, from, to) => ({
      ok: true,
      data: DEC_MEALS.filter((meal) => meal.plan_date >= from && meal.plan_date <= to),
    }));
    if (!ok) apiAddWeekMealIngredientsToShopping.mockResolvedValueOnce({ ok: false, data: { detail: 'Failed' } });

    const { container } = render(<MealPlansView />);
    await waitFor(() => expect(apiListMealPlans).toHaveBeenCalledWith('1', start, end));
    expect(await screen.findByText(lang === 'de' ? '2 Zutaten aus 2 Mahlzeiten' : '2 ingredients from 2 meals')).toBeInTheDocument();
    const dayNames = [...container.querySelectorAll('.meal-grid-day-name')].map((el) => el.textContent);
    expect([dayNames[0], dayNames[6]]).toEqual(edges);

    const reviewButton = screen.getByRole('button', { name: weekMessages['module.meal_plans.week_ingredients_review'] });
    const openSheet = () => {
      fireEvent.click(reviewButton);
      const dialog = screen.getByRole('dialog');
      const boxes = ['Flour', seen].map((name) => within(dialog).getByRole('checkbox', { name: new RegExp(name) }));
      boxes.forEach((box) => expect(box).toBeChecked());
      return { dialog, boxes, addButton: within(dialog).getByRole('button', { name: weekMessages['module.meal_plans.week_ingredients_add'] }) };
    };

    const first = openSheet();
    expect(first.dialog).toHaveTextContent('500 g');
    expect(first.dialog).not.toHaveTextContent(hidden);
    first.boxes.forEach((box) => fireEvent.click(box));
    expect(first.addButton).toBeDisabled();

    fireEvent.click(within(first.dialog).getByRole('button', { name: weekMessages.close }));
    const reopened = openSheet();
    fireEvent.click(reopened.boxes[0]);
    expect(reopened.addButton).not.toBeDisabled();
    fireEvent.click(reopened.addButton);
    await waitFor(() => expect(apiAddWeekMealIngredientsToShopping).toHaveBeenCalledWith(1, start, 55, [seen]));
    if (ok) {
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await waitFor(() => expect(mockAppState.loadShoppingLists).toHaveBeenCalledTimes(1));
    } else {
      await waitFor(() => expect(reopened.addButton).not.toBeDisabled());
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(reopened.boxes[0]).not.toBeChecked();
      expect(reopened.boxes[1]).toBeChecked();
      expect(mockAppState.loadShoppingLists).not.toHaveBeenCalled();
    }
  });

  test('hides the adult week preview push for children', async () => {
    freezeDate('2026-12-15T12:00:00');
    const weekMessages = buildMessages('de');
    mockAppState = baseState({ lang: 'de', isChild: true, messages: weekMessages, shoppingLists: [{ id: 55, name: 'Groceries' }] });
    apiListMealPlans.mockResolvedValueOnce({ ok: true, data: DEC_MEALS.slice(1) });

    render(<MealPlansView />);
    expect(await screen.findByRole('button', { name: weekMessages['module.capture.suggest_title'] })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: weekMessages['module.meal_plans.week_ingredients_review'] })).not.toBeInTheDocument();
  });

  test.each([
    ['de', 1, 1, '1 Zutat aus 1 Mahlzeit'],
    ['de', 3, 1, '3 Zutaten aus 1 Mahlzeit'],
    ['de', 1, 2, '1 Zutat aus 2 Mahlzeiten'],
    ['en', 1, 1, '1 ingredient from 1 meal'],
    ['en', 3, 1, '3 ingredients from 1 meal'],
    ['en', 1, 2, '1 ingredient from 2 meals'],
  ])('pluralizes %s week ingredients independently (%i ingredients, %i meals)', async (lang, ingCount, mealCount, expected) => {
    freezeDate('2026-12-15T12:00:00');
    const meals = Array.from({ length: mealCount }, (_, idx) => ({
      id: idx + 1,
      plan_date: '2026-12-15',
      slot: ['morning', 'noon', 'evening'][idx],
      meal_name: `Meal ${idx + 1}`,
      ingredients: Array.from({ length: ingCount }, (__, i) => ({ name: `Item ${i + 1}` })),
    }));
    mockAppState = baseState({ lang, weekStart: 'monday', messages: buildMessages(lang), shoppingLists: [{ id: 55, name: 'Groceries' }] });
    apiListMealPlans.mockResolvedValueOnce({ ok: true, data: meals });
    render(<MealPlansView />);
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });


  test('409 on create surfaces the translated slot-taken toast', async () => {
    mockAppState = baseState();
    const errorSpy = jest.fn();
    const toastCtx = require('../../contexts/ToastContext');
    toastCtx.useToast = () => ({ success: jest.fn(), error: errorSpy });

    apiCreateMealPlan.mockResolvedValueOnce({ ok: false, status: 409, data: { detail: { code: 'MEAL_SLOT_TAKEN' } } });

    render(<MealPlansView />);
    await waitFor(() => expect(apiListMealPlans).toHaveBeenCalled());
    openAdd();
    const nameInput = screen.getByPlaceholderText('z.B. Spaghetti');
    fireEvent.change(nameInput, { target: { value: 'Pasta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Slot belegt'));
  });

  test.each([
    ['5', '2099-01-05'],
    ['6', '2099-01-06'],
  ])('moves an existing meal with ingredient count to morning on day %s', async (day, targetDate) => {
    freezeDate('2099-01-05T12:00:00Z');
    mockAppState = baseState();
    apiListMealPlans.mockResolvedValueOnce({
      ok: true,
      data: [{ id: 1, plan_date: '2099-01-05', slot: 'noon', meal_name: 'Test Pasta', ingredients: [{ name: 'Mehl', amount: 500, unit: 'g' }, { name: 'Tomate' }] }],
    });
    render(<MealPlansView />);
    await waitFor(() => expect(screen.getByText('Test Pasta')).toBeInTheDocument());
    expect(screen.getByText('2 Zutaten')).toBeInTheDocument();
    // Filled cell exposes a dedicated drag handle with its own aria-label,
    // separate from the click-to-edit button.
    expect(screen.getByRole('button', { name: 'Ziehen Test Pasta' })).toBeInTheDocument();
    const filled = screen.getByRole('button', { name: 'Edit Test Pasta' }).closest('.meal-grid-cell-filled');
    const empty = screen.getByRole('button', { name: new RegExp(`^Slot Morgens am ${day}\\.\\s*1\\.`) });
    const update = require('../../lib/api').apiUpdateMealPlan.mockResolvedValueOnce({ ok: true });
    const dataTransfer = { getData: () => '1' };
    fireEvent.dragOver(empty, { dataTransfer });
    expect(empty).toHaveClass('meal-grid-cell-drop-over');
    expect(fireEvent.dragOver(filled, { dataTransfer })).toBe(true);
    expect(empty).not.toHaveClass('meal-grid-cell-drop-over');
    fireEvent.drop(filled, { dataTransfer });
    expect(update).not.toHaveBeenCalled();
    fireEvent.drop(empty, { dataTransfer });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(1, { plan_date: targetDate, slot: 'morning' });
  });

  test('closes the edit dialog before showing delete confirmation', async () => {
    freezeDate('2099-01-05T12:00:00Z');
    mockAppState = baseState();
    apiListMealPlans.mockResolvedValueOnce({
      ok: true,
      data: [{ id: 7, plan_date: '2099-01-05', slot: 'noon', meal_name: 'Delete Pasta', ingredients: [] }],
    });

    render(<MealPlansView />);
    await waitFor(() => expect(screen.getByText('Delete Pasta')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Edit Delete Pasta' }));
    expect(screen.getByRole('dialog', { name: 'Mahlzeit bearbeiten' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Löschen' }));

    expect(screen.queryByRole('dialog', { name: 'Mahlzeit bearbeiten' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Mahlzeit löschen' })).toBeInTheDocument();
    expect(screen.getByText('Delete Pasta wirklich löschen?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mahlzeit löschen' }));
    await waitFor(() => expect(apiDeleteMealPlan).toHaveBeenCalledWith(7));
  });
});
