import { calendarEventStyle } from '../../lib/calendar-colors';
import { t } from '../../lib/i18n';
import { colorName } from '../../lib/member-colors';

export const CALENDAR_COLORS = [
  '#79529e',
  '#759c5d',
  '#d8a245',
  '#71a4dc',
  '#b98aa1',
  '#d67e70',
  '#14b8a6',
  '#06b6d4',
  '#6366f1',
  '#7c3aed',
  '#f97316',
  '#ef4444',
];

export default function CalendarColorPicker({
  value,
  onChange,
  messages,
  autoStyle,
  disabled = false,
  label,
}) {
  const current = value ? String(value).toLowerCase() : '';
  const autoLabel = t(messages, 'module.calendar.mockup.automatic_color');
  const swatches = current && !CALENDAR_COLORS.includes(current)
    ? [...CALENDAR_COLORS, current]
    : CALENDAR_COLORS;
  return (
    <div
      className="tc-colors"
      role="group"
      aria-label={label || t(messages, 'module.calendar.mockup.color')}
    >
      <button
        type="button"
        className="tc-color-auto"
        aria-label={autoLabel}
        aria-pressed={!current}
        disabled={disabled}
        onClick={() => onChange('')}
      >
        <span style={autoStyle || calendarEventStyle({}, [])} />
        {autoLabel}
      </button>
      {swatches.map((c) => (
        <button
          type="button"
          key={c}
          aria-label={colorName(c, messages)}
          aria-pressed={current === c}
          disabled={disabled}
          style={{ '--swatch': c }}
          onClick={() => onChange(c)}
        />
      ))}
    </div>
  );
}
