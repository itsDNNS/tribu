import { fireEvent, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import SearchOverlay from '../../components/SearchOverlay';
import * as api from '../../lib/api';
import { takeHandoff } from '../../lib/viewHandoff';
import { buildTestMessages, renderWithMockApp } from '../test-utils';

jest.mock('../../lib/api', () => ({ apiSearch: jest.fn() }));
jest.mock('../../contexts/AppContext', () => ({ useApp: () => require('../test-utils').getMockAppState() }));

const DummyIcon = () => null;
const recipeResponse = { ok: true, data: { recipes: [{ id: 19, title: 'Pfannkuchen' }] } };

describe('SearchOverlay', () => {
  beforeEach(() => {
    takeHandoff('tribu_recipe_open');
    api.apiSearch.mockResolvedValue({
      ok: true,
      data: {
        calendar: [{ id: 42, title: 'Zahnarzt Mia', starts_at: '2027-03-16T09:00:00', color: '#06b6d4' }],
        tasks: [{ id: 7, title: 'Zahncreme', status: 'open' }],
      },
    });
  });

  it.each([['de', '16.03.2027'], ['en', '03/16/2027']])('shows the %s event date and opens its occurrence', async (lang, expectedDate) => {
    const onClose = jest.fn();
    const setActiveView = jest.fn();
    const setPendingEventLink = jest.fn();
    renderWithMockApp(<SearchOverlay open onClose={onClose} initialQuery="Zahn" />, {
      familyId: 3, lang, messages: buildTestMessages({}, lang), setActiveView, setPendingEventLink,
    });

    fireEvent.click(await screen.findByRole('button', { name: (name) => name.includes('Zahnarzt Mia') && name.includes(expectedDate) }));
    expect(setPendingEventLink).toHaveBeenCalledWith({ eventId: 42, familyId: 3, at: '2027-03-16T09:00:00' });
    expect(onClose).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Zahncreme' }));
    expect(setActiveView).toHaveBeenCalledWith('tasks');
  });

  it('retries a failed search and hands off the visible recipe', async () => {
    api.apiSearch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(recipeResponse);
    const onClose = jest.fn();
    const { appState } = renderWithMockApp(
      <SearchOverlay open onClose={onClose} initialQuery="Pfann" areas={[{ key: 'recipes', icon: DummyIcon, label: 'Recipes' }]} />,
      { familyId: 3, setPendingEventLink: jest.fn() },
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(api.apiSearch).toHaveBeenLastCalledWith(3, 'Pfann');
    const recipe = await screen.findByRole('button', { name: 'Pfannkuchen' });
    const input = screen.getByRole('textbox');
    ['shiftKey', 'altKey', 'ctrlKey', 'metaKey'].forEach((modifier) => {
      expect(fireEvent.keyDown(input, { key: 'ArrowDown', [modifier]: true })).toBe(true);
    });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(recipe).toHaveFocus();
    fireEvent.click(recipe);
    expect(takeHandoff('tribu_recipe_open')).toBe('19');
    expect(appState.setActiveView).toHaveBeenCalledWith('recipes');
    expect(appState.setPendingEventLink).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('hides recipe hits when recipes area is hidden', async () => {
    api.apiSearch.mockResolvedValueOnce(recipeResponse);
    renderWithMockApp(
      <SearchOverlay open onClose={jest.fn()} initialQuery="Pfann" areas={[{ key: 'calendar', icon: DummyIcon, label: 'Calendar' }]} />,
      { familyId: 3 },
    );

    expect(await screen.findByText('No results for "Pfann"')).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('button', { name: 'Pfannkuchen' })).not.toBeInTheDocument();
  });
});
