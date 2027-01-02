import { fireEvent, render, screen } from '@testing-library/react';
import CalendarColorPicker from '../../components/calendar/CalendarColorPicker';
import { buildMessages } from '../../lib/i18n';

test('renders 12 translated calendar colors plus automatic and selects a new color', () => {
  const messages = buildMessages('de');
  const onChange = jest.fn();
  render(<CalendarColorPicker value="" onChange={onChange} messages={messages} />);

  const keys = ['purple', 'green', 'yellow', 'blue', 'pink', 'coral', 'teal', 'cyan', 'indigo', 'violet', 'orange', 'red'];
  expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
    messages['module.calendar.mockup.automatic_color'],
    ...keys.map((key) => messages[`color.${key}`]),
  ]);

  expect(screen.getByRole('button', { name: messages['module.calendar.mockup.automatic_color'] }).getAttribute('aria-pressed')).toBe('true');
  const red = screen.getByRole('button', { name: 'Rot' });
  expect(red.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(red);
  expect(onChange).toHaveBeenCalledWith('#ef4444');
});
