import { t } from './i18n';

export const CALENDAR_EVENT_ICON_OPTIONS = [
  { key: 'handball', emoji: '🤾' },
  { key: 'gymnastics', emoji: '🤸' },
  { key: 'soccer', emoji: '⚽' },
  { key: 'dentist', emoji: '🦷' },
  { key: 'doctor', emoji: '🩺' },
  { key: 'school', emoji: '🎒' },
  { key: 'daycare', emoji: '🧸' },
  { key: 'swimming', emoji: '🏊' },
  { key: 'music', emoji: '🎵' },
  { key: 'birthday', emoji: '🎂' },
  { key: 'shopping', emoji: '🛒' },
  { key: 'meal', emoji: '🍽️' },
  { key: 'playdate', emoji: '🧩' },
  { key: 'pickup', emoji: '🚗' },
  { key: 'vacation', emoji: '🏖️' },
  { key: 'household', emoji: '🏠' },
  { key: 'homework', emoji: '📚' },
  { key: 'pet', emoji: '🐾' },
  { key: 'family_visit', emoji: '👨‍👩‍👧‍👦' },
  { key: 'appointment', emoji: '📌' },
  { key: 'trash', emoji: '🗑️' },
];

const ICON_BY_KEY = new Map(CALENDAR_EVENT_ICON_OPTIONS.map((option) => [option.key, option]));

export function calendarEventIconLabel(option, messages) {
  return t(messages, `module.calendar.icon_${option.key}`);
}

export function getCalendarEventIcon(key, messages) {
  const option = ICON_BY_KEY.get(key);
  return option ? { ...option, label: calendarEventIconLabel(option, messages) } : null;
}
