import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useState } from 'react';
import MealPlanDialog from '../../components/MealPlanDialog';
import { buildMessages } from '../../lib/i18n';
import { createEmptyMealForm } from '../../lib/meal-plans';

let mockApp = {};
jest.mock('../../contexts/AppContext', () => ({ useApp: () => mockApp }));

const RECIPES = [
  { id: 1, title: 'Lasagne', is_favorite: true, ingredients: [{ name: 'Pasta', amount: 500, unit: 'g' }] },
  {
    id: 2,
    title: 'Soup',
    servings: 3,
    ingredients: [
      { name: 'Nutmeg', amount: 1, unit: 'g' },
      { name: 'Salt', amount: null, unit: null },
    ],
  },
];

const selectRecipe = (id) => fireEvent.change(screen.getByRole('combobox', { name: 'Recipe' }), { target: { value: String(id) } });
const servingsGroup = () => screen.queryByRole('group', { name: 'Servings' });

function Harness({ open = true, isEditing = false, onForm = () => {}, onClose = () => {}, meal = {}, ...props }) {
  const [form, setForm] = useState(createEmptyMealForm({ plan_date: '2026-09-30', slot: 'evening', ...meal }));
  onForm(form);
  return (
    <MealPlanDialog
      open={open}
      {...props}
      onClose={onClose}
      messages={buildMessages('en')}
      form={form}
      setForm={setForm}
      onSubmit={() => {}}
      isEditing={isEditing}
      recipes={RECIPES}
      suggestions={[
        { kind: 'recipe', key: 'recipe-1', title: 'Lasagne', recipeId: 1 },
        { kind: 'recipe', key: 'recipe-2', title: 'Soup', recipeId: 2 },
        { kind: 'recent', key: 'recent-curry', title: 'Curry', ingredients: [{ name: 'Rice', amount: '300', unit: 'g' }] },
      ]}
    />
  );
}

beforeEach(() => {
  mockApp = {};
});

test('a suggestion fills in the meal and then steps aside', () => {
  let form;
  render(<Harness onForm={(value) => { form = value; }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Curry, cooked lately' }));
  expect(form.meal_name).toBe('Curry');
  expect(form.ingredients).toEqual([{ name: 'Rice', amount: '300', unit: 'g' }]);
  expect(screen.queryByRole('group', { name: 'Suggestions' })).not.toBeInTheDocument();
});

test('a favourite recipe brings its ingredients', () => {
  let form;
  render(<Harness onForm={(value) => { form = value; }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Lasagne, favourite recipe' }));
  expect(form.meal_name).toBe('Lasagne');
  expect(form.ingredients).toEqual([{ name: 'Pasta', amount: '500', unit: 'g' }]);
  expect(servingsGroup()).not.toBeInTheDocument();
});

test('editing a meal shows no suggestions', () => {
  render(<Harness isEditing />);
  for (const name of ['Date', 'Time of day']) {
    expect(screen.getByLabelText(name).labels[0]).toHaveTextContent(name);
  }
  expect(screen.queryByRole('group', { name: 'Suggestions' })).not.toBeInTheDocument();
});

test('choosing the list for the ingredients is not a change to the meal', () => {
  const onClose = jest.fn();
  render(<Harness isEditing meal={{ ingredients: RECIPES[0].ingredients }} onClose={onClose} onPushToShopping={() => {}} shoppingLists={[{ id: 1, name: 'Weekly' }, { id: 2, name: 'Party' }]} />);
  const lists = screen.getByRole('combobox', { name: 'To shopping list' });
  fireEvent.input(lists, { target: { value: '2' } });
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('choosing a recipe scales its ingredients from the original amounts', () => {
  let form;
  render(<Harness onForm={(value) => { form = value; }} />);
  const expectScaled = (servings, amount) => {
    expect(screen.getByText(`${servings} servings`)).toBeInTheDocument();
    expect(form.ingredients).toEqual([
      { name: 'Nutmeg', amount, unit: 'g' },
      { name: 'Salt', amount: '', unit: '' },
    ]);
  };

  selectRecipe(2);
  expectScaled(3, '1');
  fireEvent.change(screen.getByLabelText("What's on the plate?"), { target: { value: 'Warm soup' } });

  for (const [button, servings, amount] of [
    ['More servings', 4, '1.33'],
    ['More servings', 5, '1.67'],
    ['Fewer servings', 4, '1.33'],
    ['Fewer servings', 3, '1'],
  ]) {
    fireEvent.click(screen.getByRole('button', { name: button }));
    expectScaled(servings, amount);
    expect(form.meal_name).toBe('Warm soup');
  }
  expect(form.servings).toBeUndefined();
});

test.each([
  ['editing an amount', () => fireEvent.change(screen.getAllByLabelText('Amount')[0], { target: { value: '2' } })],
  ['adding an ingredient', () => fireEvent.click(screen.getByRole('button', { name: 'Add ingredient' }))],
  ['removing an ingredient', () => fireEvent.click(screen.getByRole('button', { name: 'Remove ingredient Nutmeg' }))],
  ['switching to a recipe without servings', () => selectRecipe(1)],
  ['picking a recent meal', () => {
    fireEvent.change(screen.getByLabelText("What's on the plate?"), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Curry, cooked lately' }));
  }],
])('hides the servings stepper after %s', (_, action) => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Soup, favourite recipe' }));
  expect(servingsGroup()).toBeInTheDocument();
  action();
  expect(servingsGroup()).not.toBeInTheDocument();
});

test('resets servings when reopened', () => {
  const { rerender } = render(<Harness open />);
  selectRecipe(2);
  expect(servingsGroup()).toBeInTheDocument();
  rerender(<Harness open={false} />);
  rerender(<Harness open />);
  expect(servingsGroup()).not.toBeInTheDocument();
});

test('hides the servings stepper for children', () => {
  let form;
  mockApp = { isChild: true };
  render(<Harness onForm={(value) => { form = value; }} />);
  selectRecipe(2);
  expect(servingsGroup()).not.toBeInTheDocument();
  expect(form.ingredients[0]).toEqual({ name: 'Nutmeg', amount: '1', unit: 'g' });
});
