import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import SuggestSheet from '../../components/responsive/SuggestSheet';
import RecipeDetail from '../../components/recipes/RecipeDetail';
import { buildMessages } from '../../lib/i18n';

let mockApp;
const mockToastSuccess = jest.fn();
jest.mock('../../contexts/AppContext', () => ({ useApp: () => mockApp }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ success: mockToastSuccess, error: jest.fn() }) }));
jest.mock('../../lib/api');
const api = require('../../lib/api');

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  mockApp = { messages: buildMessages('en'), familyId: 4, demoMode: false };
  mockToastSuccess.mockReset();
  api.apiCreateQuickCapture.mockReset();
});

test('each line becomes a suggestion in the inbox', async () => {
  api.apiCreateQuickCapture.mockResolvedValue({ ok: true, data: {} });
  const onClose = jest.fn();
  render(<SuggestSheet onClose={onClose} />);
  expect(screen.getByText('A grown-up sees your idea and adds it.')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Suggest something' }), { target: { value: 'Pizza on Friday\n\nNew football boots' } });
  fireEvent.click(screen.getByRole('button', { name: 'Suggest' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(api.apiCreateQuickCapture.mock.calls.map(([payload]) => payload)).toEqual([
    { family_id: 4, text: 'Pizza on Friday', destination: 'inbox' },
    { family_id: 4, text: 'New football boots', destination: 'inbox' },
  ]);
  expect(mockToastSuccess).toHaveBeenCalledWith('Sent to the grown-ups.');
});

test('what did not arrive stays in the field', async () => {
  api.apiCreateQuickCapture
    .mockResolvedValueOnce({ ok: true, data: {} })
    .mockResolvedValueOnce({ ok: false, error: 'offline' });
  const onClose = jest.fn();
  render(<SuggestSheet onClose={onClose} />);
  const field = screen.getByRole('textbox', { name: 'Suggest something' });
  fireEvent.change(field, { target: { value: 'Pizza\nCinema' } });
  fireEvent.click(screen.getByRole('button', { name: 'Suggest' }));
  await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
  expect(field).toHaveValue('Cinema');
  expect(onClose).not.toHaveBeenCalled();
});

test('children get prefilled suggestions instead of direct shopping push in recipes', () => {
  mockApp.isChild = true;
  const onPushToShopping = jest.fn();
  render(
    <RecipeDetail
      recipe={{
        id: 5,
        title: 'Pancakes',
        servings: 2,
        ingredients: [
          { name: 'Flour', amount: 250, unit: 'g' },
          { name: 'Salt', amount: null, unit: null },
        ],
      }}
      messages={mockApp.messages}
      shoppingLists={[{ id: 9, name: 'Groceries' }]}
      onBack={() => {}}
      onEdit={() => {}}
      onToggleFavorite={() => {}}
      onPushToShopping={onPushToShopping}
    />,
  );
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /To shopping list/ })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('checkbox', { name: /Salt/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Suggest something' }));

  expect(screen.getByRole('textbox', { name: 'Suggest something' })).toHaveValue('250 g Flour');
  expect(onPushToShopping).not.toHaveBeenCalled();
  expect(api.apiCreateQuickCapture).not.toHaveBeenCalled();
});
