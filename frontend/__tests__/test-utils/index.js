import { render } from '@testing-library/react';
import { buildMessages } from '../../lib/i18n';

let mockAppState = {};


export function buildTestMessages(overrides = {}, lang = 'en') {
  return {
    ...buildMessages(lang),
    ...overrides,
  };
}

export function buildMockAppState(overrides = {}) {
  return {
    messages: buildTestMessages(),
    lang: 'en',
    summary: { next_events: [], upcoming_birthdays: [] },
    me: { display_name: 'Dennis' },
    members: [],
    tasks: [],
    events: [],
    shoppingLists: [],
    activity: [],
    quickCaptureInbox: [],
    notifications: [],
    unreadCount: 0,
    familyId: 42,
    families: [],
    isAdmin: false,
    isChild: false,
    demoMode: false,
    loggedIn: true,
    timeFormat: '24h',
    weekStart: 'monday',
    setWeekStart: jest.fn(),
    setActiveView: jest.fn(),
    setNotifications: jest.fn(),
    setUnreadCount: jest.fn(),
    loadNotifications: jest.fn(),
    ...overrides,
  };
}

export function setMockAppState(nextState) {
  mockAppState = nextState;
  return mockAppState;
}

export function resetMockAppState(overrides = {}) {
  return setMockAppState(buildMockAppState(overrides));
}

export function getMockAppState() {
  return mockAppState;
}

export function renderWithMockApp(ui, appOverrides = {}, renderOptions) {
  const appState = resetMockAppState(appOverrides);
  return {
    appState,
    ...render(ui, renderOptions),
  };
}

export function createMockApi(overrides = {}) {
  return {
    apiGetSetupChecklist: jest.fn().mockResolvedValue({ ok: true, data: null }),
    apiListMealPlans: jest.fn().mockResolvedValue({ ok: true, data: [] }),
    apiMarkNotificationRead: jest.fn().mockResolvedValue({ ok: true }),
    apiMarkAllNotificationsRead: jest.fn().mockResolvedValue({ ok: true }),
    apiDeleteNotification: jest.fn().mockResolvedValue({ ok: true }),
    apiDeleteAllNotifications: jest.fn().mockResolvedValue({ ok: true, data: { status: 'ok', deleted: 0 } }),
    apiMuteEventReminder: jest.fn((id, scope) => Promise.resolve({ ok: true, data: { reminder_muted: scope } })),
    apiUnmuteEventReminder: jest.fn().mockResolvedValue({ ok: true, data: { reminder_muted: null } }),
    ...overrides,
  };
}

export function createMockToast(overrides = {}) {
  return {
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
    ...overrides,
  };
}

// The providers around the views in pages/_app.js, for tests with real toasts and undo.
export function ActionProviders({ children }) {
  const { ModalStackProvider } = require('../../contexts/ModalStackContext');
  const { ToastProvider } = require('../../contexts/ToastContext');
  const { UndoProvider } = require('../../contexts/UndoContext');
  const { ToastContainer } = require('../../components/Toast');
  return <ModalStackProvider><ToastProvider><UndoProvider>{children}</UndoProvider><ToastContainer /></ToastProvider></ModalStackProvider>;
}
