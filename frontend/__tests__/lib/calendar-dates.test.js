import { overlapEnd } from '../../lib/calendar-dates';

const at = (time, day = 25) => `2026-12-${day}T${time}:00`;
const meeting = { starts_at: at('19:00'), ends_at: at('20:30'), assigned_to: [1] };

describe('overlapEnd', () => {
  it.each([
    ['the same person', { assigned_to: [2, 1] }, at('20:30')],
    ['an event without people', { assigned_to: null }, at('20:30')],
    ['an event for everyone', { assigned_to: 'all' }, at('20:30')],
    ['a shorter event inside', { ends_at: at('20:00') }, at('20:00')],
    ['another person', { assigned_to: [2] }, null],
    ['one starting as the other ends', { starts_at: at('20:30') }, null],
    ['an event without an end', { ends_at: null }, null],
    ['an all-day event', { all_day: true }, null],
    ['a birthday', { _isBirthday: true }, null],
  ])('compares with %s', (_, overrides, expected) => {
    const event = { starts_at: at('19:30'), ends_at: at('21:30'), assigned_to: [1], ...overrides };
    expect(overlapEnd(event, [meeting])).toEqual(expected && new Date(expected));
  });

  it('runs until the last of several earlier events ends', () => {
    const event = { starts_at: at('19:30'), ends_at: at('21:30') };
    expect(overlapEnd(event, [meeting, { ...meeting, ends_at: at('21:00') }])).toEqual(new Date(at('21:00')));
  });
});
