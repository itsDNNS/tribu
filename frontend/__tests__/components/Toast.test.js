import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ToastProvider, useToast } from '../../contexts/ToastContext';
import { ToastContainer } from '../../components/Toast';
import { ModalStackProvider } from '../../contexts/ModalStackContext';

jest.mock('../../contexts/AppContext', () => ({
  useApp: () => ({ messages: { notifications: 'Benachrichtigungen', dismiss: 'Ausblenden', 'toast.actions_available': 'Aktionen verfügbar' } }),
}));

let api;
function Grab() {
  api = useToast();
  return null;
}

function setup() {
  render(
    <ToastProvider>
      <Grab />
      <ToastContainer />
    </ToastProvider>,
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  window.PointerEvent = MouseEvent;
});
afterEach(() => jest.useRealTimers());

test('the live region is there before any toast and announces only the text', () => {
  setup();
  const announcer = document.getElementById('a11y-announcer');
  expect(announcer).toHaveAttribute('aria-live', 'polite');
  expect(screen.getByRole('region', { name: 'Benachrichtigungen' })).toBeInTheDocument();

  act(() => { api.success('Gelöscht', { label: 'Rückgängig', onClick: jest.fn() }); });
  act(() => { jest.runOnlyPendingTimers(); });
  expect(announcer).toHaveTextContent('Gelöscht Aktionen verfügbar');
  expect(screen.getByRole('button', { name: 'Ausblenden' })).toBeInTheDocument();
  expect(screen.queryByRole('status')).toBeNull();
});

test('a toast stays while it is hovered', () => {
  setup();
  act(() => { api.info('Gespeichert'); });
  const region = screen.getByRole('region', { name: 'Benachrichtigungen' });
  const toast = within(region).getByText('Gespeichert');

  fireEvent.pointerOver(toast);
  act(() => { jest.advanceTimersByTime(20000); });
  expect(region).toHaveTextContent('Gespeichert');

  fireEvent.pointerOut(toast, { relatedTarget: document.body });
  act(() => { jest.advanceTimersByTime(6000); });
  expect(region).not.toHaveTextContent('Gespeichert');
});

test('an open modal dialog shows the toasts inside itself, and the page again once it closes', () => {
  const ModalDialog = require('../../components/ModalDialog').default;
  function Page({ open }) {
    return open ? <ModalDialog aria-label="Kontakt" onClose={jest.fn()}><p>Formular</p></ModalDialog> : null;
  }
  const { rerender } = render(
    <ModalStackProvider>
      <ToastProvider>
        <Grab />
        <ToastContainer />
        <Page open />
      </ToastProvider>
    </ModalStackProvider>,
  );
  act(() => { api.error('Speichern fehlgeschlagen'); });
  const dialog = document.querySelector('dialog');
  expect(within(dialog).getByRole('region', { name: 'Benachrichtigungen' })).toHaveTextContent('Speichern fehlgeschlagen');
  expect(screen.getAllByRole('region', { name: 'Benachrichtigungen' })).toHaveLength(1);

  rerender(
    <ModalStackProvider>
      <ToastProvider>
        <Grab />
        <ToastContainer />
        <Page open={false} />
      </ToastProvider>
    </ModalStackProvider>,
  );
  expect(document.querySelector('dialog')).toBeNull();
  expect(screen.getByRole('region', { name: 'Benachrichtigungen' })).toHaveTextContent('Speichern fehlgeschlagen');
});

test('an action works once, closes its toast and gives the focus back', () => {
  setup();
  const before = document.body.appendChild(document.createElement('button'));
  before.focus();
  const onClick = jest.fn();
  act(() => { api.success('Gelöscht', { label: 'Rückgängig', onClick }); });
  const undo = screen.getByRole('button', { name: 'Rückgängig' });
  act(() => undo.focus());
  fireEvent.click(undo);
  fireEvent.click(undo);
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(before).toHaveFocus();
  act(() => { jest.advanceTimersByTime(300); });
  expect(screen.queryByText('Gelöscht')).toBeNull();
  before.remove();
});

test('a toast with a key changes in place and keeps its Undo until it is dismissed', () => {
  setup();
  const undo = { label: 'Rückgängig', onClick: jest.fn() };
  let id;
  act(() => { id = api.success('1 gelöscht', undo, 'tasks'); });
  act(() => { expect(api.success('2 gelöscht', undo, 'tasks')).toBe(id); });
  act(() => { jest.advanceTimersByTime(20000); });
  expect(screen.getAllByRole('button', { name: 'Rückgängig' })).toHaveLength(1);
  expect(screen.getByText('2 gelöscht')).toBeInTheDocument();
  act(() => api.dismiss(id));
  act(() => { jest.advanceTimersByTime(300); });
  expect(screen.queryByText('2 gelöscht')).toBeNull();
});

test('more news never pushes out an Undo or an error', () => {
  setup();
  act(() => {
    api.success('Gelöscht', { label: 'Rückgängig', onClick: jest.fn() });
    api.error('Nicht gespeichert');
    ['Eins', 'Zwei', 'Drei'].forEach((message) => api.info(message));
  });
  const region = screen.getByRole('region', { name: 'Benachrichtigungen' });
  ['Gelöscht', 'Nicht gespeichert', 'Drei'].forEach((text) => expect(region).toHaveTextContent(text));
  expect(region).not.toHaveTextContent('Eins');
});

test('a toast that goes leaves the element of the next one alone', () => {
  setup();
  act(() => { api.success('Eins'); api.success('Zwei'); });
  const [first, second] = screen.getAllByRole('button', { name: 'Ausblenden' });
  second.focus();
  fireEvent.click(first);
  act(() => { jest.advanceTimersByTime(400); });
  expect(screen.queryByText('Eins')).toBeNull();
  expect(second).toHaveFocus();
});
