import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import ModalDialog from '../../components/ModalDialog';
import ConfirmDialog from '../../components/ConfirmDialog';
import BottomSheet from '../../components/responsive/BottomSheet';
import ShoppingDialog from '../../components/shopping/ShoppingDialog';
import CalendarDialog from '../../components/calendar/CalendarDialog';
import RewardsDialog from '../../components/rewards/RewardsDialog';
import TaskEditDialog from '../../components/TaskEditDialog';

jest.mock('../../contexts/AppContext', () => ({ useApp: () => ({ messages: {} }) }));

function EditTask({ onClose }) {
  const [form, setForm] = useState({ title: '', description: '', priority: 'normal' });
  return <TaskEditDialog open title="Edit" form={form} setForm={setForm} members={[]} messages={{}} onSubmit={jest.fn()} onClose={onClose} />;
}

beforeAll(() => {
  window.PointerEvent = MouseEvent;
});

// jsdom lays nothing out: the dialog's box is 0x0 at the origin, so (50, 50) is on the backdrop.
const outside = { clientX: 50, clientY: 50 };

function renderDialog(props = {}) {
  const onClose = jest.fn();
  render(
    <ModalDialog aria-label="Edit" onClose={onClose} {...props}>
      <input aria-label="Name" />
    </ModalDialog>,
  );
  return { onClose, dialog: screen.getByRole('dialog', { name: props['aria-label'] || 'Edit' }) };
}

const cancel = (dialog) => fireEvent(dialog, new Event('cancel', { cancelable: true }));

describe('ModalDialog', () => {
  it('closes on a click that starts and ends on the backdrop', () => {
    const { onClose, dialog } = renderDialog();
    fireEvent.pointerDown(dialog, outside);
    fireEvent.click(dialog, outside);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open when a text selection started inside ends on the backdrop', () => {
    const { onClose, dialog } = renderDialog();
    fireEvent.pointerDown(screen.getByRole('textbox', { name: 'Name' }), outside);
    fireEvent.click(dialog, outside);
    expect(onClose).not.toHaveBeenCalled();
  });

  const paths = {
    Escape: cancel,
    'an outside click': (dialog) => {
      fireEvent.pointerDown(dialog, outside);
      fireEvent.click(dialog, outside);
    },
    'the close button': () => fireEvent.click(screen.getByRole('button', { name: /close|schlie_en|Schlie/i })),
    'the cancel button': () => fireEvent.click(screen.getAllByRole('button', { name: 'module.tasks.cancel' }).at(-1)),
    'a swipe down': (dialog) => {
      const head = dialog.querySelector('header');
      fireEvent.pointerDown(head, { clientY: 0 });
      fireEvent.pointerMove(head, { clientY: 200 });
      fireEvent.pointerUp(head, { clientY: 200 });
    },
  };
  const form = <form><input aria-label="Name" /><button type="button">Red</button><button type="button" data-instant="">Show</button><input aria-label="Search" data-instant="" /></form>;
  const dialogs = {
    ModalDialog: (onClose) => <ModalDialog aria-label="Edit" onClose={onClose}>{form}</ModalDialog>,
    BottomSheet: (onClose) => <BottomSheet title="Edit" messages={{}} onClose={onClose}>{form}</BottomSheet>,
    ShoppingDialog: (onClose) => <ShoppingDialog title="Edit" onClose={onClose}>{form}</ShoppingDialog>,
    CalendarDialog: (onClose) => <CalendarDialog title="Edit" messages={{}} onClose={onClose}>{form}</CalendarDialog>,
    RewardsDialog: (onClose) => <RewardsDialog id="edit" title="Edit" closeLabel="close" onClose={onClose} onSubmit={jest.fn()}>{form}</RewardsDialog>,
    TaskEditDialog: (onClose) => <EditTask onClose={onClose} />,
  };

  it.each([
    ['ModalDialog', 'Escape'], ['ModalDialog', 'an outside click'],
    ['BottomSheet', 'the close button'], ['BottomSheet', 'a swipe down'],
    ['ShoppingDialog', 'the close button'], ['CalendarDialog', 'the close button'], ['RewardsDialog', 'the close button'],
    ['TaskEditDialog', 'the cancel button'],
  ])('%s: %s asks once, in the same dialog, before input is lost', (name, path) => {
    const onClose = jest.fn();
    render(dialogs[name](onClose));
    const dialog = screen.getByRole('dialog');
    const field = screen.getAllByRole('textbox')[0];
    paths[path](dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => field.focus());
    fireEvent.input(field, { target: { value: 'Oma' } });
    paths[path](dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('dialog')).toEqual([dialog]);
    const question = screen.getByRole('group', { name: 'discard_changes_title' });
    expect(dialog).toContainElement(question);
    const keep = screen.getByRole('button', { name: 'discard_changes_keep' });
    expect(keep).toHaveFocus();
    expect(field.closest('[inert]')).not.toBeNull();

    fireEvent.click(keep);
    expect(question).not.toBeInTheDocument();
    expect(field).toHaveValue('Oma');
    expect(field.closest('[inert]')).toBeNull();
    expect(field).toHaveFocus();

    paths[path](dialog);
    // Escape answers the question, not the form behind it.
    cancel(dialog);
    expect(screen.queryByRole('group', { name: 'discard_changes_title' })).toBeNull();
    paths[path](dialog);
    fireEvent.click(screen.getByRole('button', { name: 'discard_changes_confirm' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['button', 'Red', 'click', 0], ['button', 'Show', 'click', 1], ['textbox', 'Search', 'input', 1],
  ])('a choice made with the %s %s counts as a change unless it is saved at once', (role, name, event, closed) => {
    const onClose = jest.fn();
    render(dialogs.ModalDialog(onClose));
    fireEvent[event](screen.getByRole(role, { name }));
    cancel(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(closed);
  });

  it.each([[1024, '136px auto auto 208px'], [390, '']])('a menu opens at its button on wide screens only (%i px)', (width, inset) => {
    const rect = jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function box() {
      return this.tagName === 'DIALOG' ? { width: 200, height: 100 } : { top: 100, bottom: 130, right: 408 };
    });
    const before = window.innerWidth;
    window.innerWidth = width;
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    try {
      const { dialog } = renderDialog({ anchored: true });
      expect(dialog.style.inset).toBe(inset);
    } finally {
      window.innerWidth = before;
      rect.mockRestore();
      opener.remove();
    }
  });

  it('closes a pristine dialog on Escape at once, and never while busy', () => {
    const { onClose, dialog } = renderDialog({ busy: true });
    cancel(dialog);
    expect(onClose).not.toHaveBeenCalled();
    const pristine = renderDialog({ 'aria-label': 'Other' });
    cancel(pristine.dialog);
    expect(pristine.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ConfirmDialog', () => {
  it('starts on Cancel when the action is destructive', () => {
    render(<ConfirmDialog title="Delete?" confirmLabel="Delete" confirmDanger onConfirm={jest.fn()} onCancel={jest.fn()} messages={{ cancel: 'Cancel' }} />);
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('ignores Escape while the confirmed request is running', async () => {
    let finish;
    const onCancel = jest.fn();
    render(<ConfirmDialog title="Delete?" confirmLabel="Delete" onConfirm={() => new Promise((resolve) => { finish = resolve; })} onCancel={onCancel} messages={{ cancel: 'Cancel' }} />);
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    cancel(screen.getByRole('dialog', { name: 'Delete?' }));
    expect(onCancel).not.toHaveBeenCalled();
    await act(async () => finish());
    cancel(screen.getByRole('dialog', { name: 'Delete?' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
