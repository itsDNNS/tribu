import { currentPeriodPosition, nextSchoolDay, openingWeekday, schoolToday } from '../../lib/schoolTimetable';

const periods = [
  { position: 1, start_time: '08:00', end_time: '08:45', kind: 'lesson' },
  { position: 2, start_time: '08:45:00', end_time: '09:00:00', kind: 'break' },
  { position: 3, start_time: '09:00', end_time: '09:45', kind: 'lesson' },
];

describe('school timetable', () => {
  it('finds the period running now', () => {
    expect(currentPeriodPosition(periods, new Date(2026, 8, 29, 8, 0))).toBe(1);
    expect(currentPeriodPosition(periods, new Date(2026, 8, 29, 8, 50))).toBe(2);
    expect(currentPeriodPosition(periods, new Date(2026, 8, 29, 9, 45))).toBeNull();
    expect(currentPeriodPosition(periods, new Date(2026, 8, 29, 7, 59))).toBeNull();
  });

  it('opens on today, or on the first school day', () => {
    const weekdays = [1, 2, 3, 4, 5];
    expect(openingWeekday(weekdays, new Date(2026, 8, 30))).toBe(3); // Wednesday
    expect(openingWeekday(weekdays, new Date(2026, 9, 3))).toBe(1); // Saturday
    expect(openingWeekday(weekdays, new Date(2026, 9, 4))).toBe(1); // Sunday
    expect(openingWeekday([...weekdays, 6], new Date(2026, 9, 3))).toBe(6);
    expect(schoolToday(weekdays, new Date(2026, 9, 4))).toBeNull();
    expect(schoolToday(weekdays, new Date(2026, 8, 29))).toBe(2);
  });

  it.each([
    ['before start', new Date(2026, 8, 30, 7, 30), false, 0, ['Math', 'Music']],
    ['during a running lesson', new Date(2026, 8, 30, 9, 15), false, 0, ['Math', 'Music']],
    ['at exact end moves to tomorrow', new Date(2026, 8, 30, 9, 45), false, 1, ['Art']],
    ['over weekend without Saturday', new Date(2026, 9, 2, 14, 0), false, 3, ['History']],
    ['on optional Saturday', new Date(2026, 9, 2, 14, 0), true, 1, ['Club']],
    ['after Saturday skips Sunday', new Date(2026, 9, 3, 10, 0), true, 2, ['History']],
  ])('picks the next school day %s', (_, now, includeSaturday, offset, subjects) => {
    const plan = {
      include_saturday: includeSaturday,
      periods,
      lessons: [
        { weekday: 1, period_position: 1, subject: 'History' },
        { weekday: 3, period_position: 3, subject: 'Music' },
        { weekday: 3, period_position: 1, subject: 'Math' },
        { weekday: 3, period_position: 2, subject: 'Break' },
        { weekday: 4, period_position: 1, subject: 'Art' },
        { weekday: 4, period_position: 3, subject: '   ' },
        { weekday: 6, period_position: 1, subject: 'Club' },
      ],
    };
    const result = nextSchoolDay([plan], now);
    expect(result.offset).toBe(offset);
    expect(result.date).toEqual(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
    expect(result.lessons.map((l) => l.subject)).toEqual(subjects);
  });

  it('wraps up to +7, merges all plans chronologically and returns null when empty', () => {
    const plans = [
      { periods, lessons: [{ weekday: 3, period_position: 1, subject: 'Math' }, { weekday: 3, period_position: 3, subject: 'Music' }] },
      { periods: [{ position: 1, start_time: '08:30', end_time: '09:10', kind: 'lesson' }], lessons: [{ weekday: 3, period_position: 1, subject: 'Choir' }] },
    ];
    const next = nextSchoolDay(plans, new Date(2026, 8, 30, 15, 0));
    expect(next.offset).toBe(7);
    expect(next.date).toEqual(new Date(2026, 9, 7));
    expect(next.lessons.map((l) => `${l.start_time.slice(0, 5)} ${l.subject}`)).toEqual(['08:00 Math', '08:30 Choir', '09:00 Music']);
    expect(nextSchoolDay([], new Date(2026, 8, 30, 8, 0))).toBeNull();
    expect(nextSchoolDay([{ periods, lessons: [{ weekday: 3, period_position: 1, subject: ' ' }, { weekday: 3, period_position: 2, subject: 'Break' }] }], new Date(2026, 8, 30, 8, 0))).toBeNull();
  });
});
