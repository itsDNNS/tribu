import fs from 'fs';
import path from 'path';

import { RECURRENCE_OPTIONS, mapsLinksForLocation } from '../../components/calendar/CalendarHelpers';
import { CALENDAR_EVENT_ICON_OPTIONS } from '../../lib/calendar-icons';

describe('calendar location helpers', () => {
  it('builds route planning URLs without requiring an API key', () => {
    const links = mapsLinksForLocation('Sports Park, Field 2');

    expect(links.google).toBe('https://www.google.com/maps/search/?api=1&query=Sports%20Park%2C%20Field%202');
    expect(links.openStreetMap).toBe('https://www.openstreetmap.org/search?query=Sports%20Park%2C%20Field%202');
  });
});

describe('calendar recurrence options', () => {
  it('offers the weekday rules the backend understands', () => {
    expect(RECURRENCE_OPTIONS.map((option) => option.value)).toEqual(
      expect.arrayContaining(['monthly', 'monthly_weekday', 'monthly_last_weekday', 'yearly_weekday', 'yearly_last_weekday']),
    );
  });

  it('has a label for every recurrence and icon option in every locale bundle', () => {
    const localeDir = path.join(process.cwd(), 'i18n');
    const localeFiles = fs.readdirSync(localeDir).filter((file) => file.endsWith('.json'));
    const keys = [
      ...RECURRENCE_OPTIONS.map((option) => option.key),
      ...CALENDAR_EVENT_ICON_OPTIONS.map((option) => `module.calendar.icon_${option.key}`),
    ];
    expect(localeFiles.length).toBeGreaterThan(0);

    for (const file of localeFiles) {
      const messages = JSON.parse(fs.readFileSync(path.join(localeDir, file), 'utf8'));
      for (const key of keys) {
        expect(typeof messages[key]).toBe('string');
        expect(messages[key].trim()).not.toBe('');
      }
    }
  });
});
