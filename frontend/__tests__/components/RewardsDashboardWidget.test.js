import { screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import RewardsDashboardWidget from '../../components/RewardsDashboardWidget';
import { buildMockAppState, renderWithMockApp } from '../test-utils';

jest.mock('../../contexts/AppContext', () => ({
  useApp: () => require('../test-utils').getMockAppState(),
}));

let mockRewards = {};
jest.mock('../../hooks/useRewards', () => ({
  useRewards: () => mockRewards,
}));

const messages = {
  'family.goal_reached': '{reward} kann eingelöst werden',
  'module.rewards.name': 'Belohnungen',
  'module.rewards.view_all': 'Alle anzeigen',
  'module.rewards.no_currency': 'Noch keine Belohnungs-Währung eingerichtet.',
  'module.rewards.widget_pending': '{count} zur Bestätigung',
  'module.rewards.waiting_count': '{count} warten auf dich',
  'module.rewards.family_goal_count': '{progress} von {cost}',
};

function baseApp(overrides = {}) {
  return buildMockAppState({
    messages,
    isChild: false,
    members: [{ user_id: 2, display_name: 'Mia', is_adult: false }],
    ...overrides,
  });
}

function baseRewards(overrides = {}) {
  return {
    loading: false,
    currency: { id: 1, name: 'Stars', icon: 'star' },
    balances: [{ user_id: 2, display_name: 'Mia', balance: 7, pending: 0 }],
    catalog: [],
    transactions: [],
    pendingCount: 0,
    myBalance: null,
    ...overrides,
  };
}

function renderWidget(overrides = {}) {
  return renderWithMockApp(<RewardsDashboardWidget />, baseApp(overrides));
}

describe('RewardsDashboardWidget', () => {
  beforeEach(() => {
    mockRewards = baseRewards();
  });

  test('renders translated view-all action instead of the raw key', () => {
    renderWidget();

    expect(screen.getByRole('button', { name: 'Alle anzeigen' })).toBeInTheDocument();
    expect(screen.queryByText('view_all')).not.toBeInTheDocument();
  });

  test('view-all action opens the rewards view', () => {
    const setActiveView = jest.fn();
    renderWidget({ setActiveView });

    fireEvent.click(screen.getByRole('button', { name: 'Alle anzeigen' }));

    expect(setActiveView).toHaveBeenCalledWith('rewards');
  });

  test('keeps the dashboard card visible while the stars load', () => {
    mockRewards = baseRewards({ loading: true, currency: null, balances: [] });

    renderWidget();

    expect(screen.getByRole('heading', { name: 'Belohnungen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alle anzeigen' })).toBeInTheDocument();
  });

  test('explains a missing currency once loading finishes', () => {
    mockRewards = baseRewards({ currency: null, balances: [] });
    renderWidget();
    expect(screen.getByText(messages['module.rewards.no_currency'])).toBeVisible();
  });

  test.each([[3, 3, '60%'], [7, 5, '100%']])('shows the full balance of %i while capping progress at the goal', (balance, amount, width) => {
    mockRewards = baseRewards({
      balances: [{ user_id: 2, display_name: 'Mia', balance, goal_reward_id: 8 }],
      catalog: [{ id: 8, name: 'Kino', cost: 5 }],
    });
    renderWidget();
    const bar = screen.getByRole('progressbar', { name: 'Kino' });
    expect(bar).toHaveAttribute('aria-valuenow', String(amount));
    expect(bar).toHaveAttribute('aria-valuemax', '5');
    expect(bar.firstChild).toHaveStyle({ width });
    expect(screen.getByRole('listitem')).toHaveTextContent(/Kino/);
    expect(screen.getByText(String(balance))).toBeVisible();
  });

  test('offers a retry instead of an indefinite skeleton on a failed request', () => {
    mockRewards = baseRewards({ failed: true, currency: null, loadAll: jest.fn() });
    renderWidget();
    fireEvent.click(screen.getByRole('alert').querySelector('button'));
    expect(mockRewards.loadAll).toHaveBeenCalledTimes(1);
  });

  test('shows what waits for grown-ups and the family goal', () => {
    mockRewards = baseRewards({
      transactions: [{ id: 1, user_id: 2, kind: 'redeem', amount: 5, status: 'pending' }],
      catalog: [{ id: 9, name: 'Zoo', cost: 40, kind: 'family', is_active: true, progress: 10, contributions: [] }],
    });

    const setActiveView = jest.fn();
    renderWidget({ setActiveView });

    const pending = screen.getByRole('button', { name: '1 warten auf dich' });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(pending);
    expect(setActiveView).toHaveBeenCalledWith('rewards');
    expect(screen.getByRole('progressbar', { name: 'Zoo' })).toHaveAttribute('aria-valuenow', '10');
  });
});
