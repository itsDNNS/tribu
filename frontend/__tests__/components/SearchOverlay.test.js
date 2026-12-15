import { fireEvent, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import SearchOverlay from '../../components/SearchOverlay';
import * as api from '../../lib/api';
import { buildTestMessages, renderWithMockApp } from '../test-utils';

jest.mock('../../lib/api', () => ({ apiSearch: jest.fn() }));
jest.mock('../../contexts/AppContext', () => ({ useApp: () => require('../test-utils').getMockAppState() }));

describe('SearchOverlay', () => {
  beforeEach(() => {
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
});
