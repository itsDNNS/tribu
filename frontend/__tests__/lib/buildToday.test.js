import cases from '../../lib/today/todayCases.json';
import { buildToday } from '../../lib/today/buildToday';

function localDate(value) {
  const [date, time] = value.split('T');
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute);
}

const build = (entry) => buildToday({
  now: localDate(entry.now || cases.now),
  events: cases.events,
  tasks: cases.tasks,
  meals: cases.meals,
  birthdays: cases.birthdays,
  members: cases.members,
  memberId: entry.memberId,
  isChild: entry.isChild,
});

describe('buildToday', () => {
  it.each(cases.cases.map((entry) => [entry.name, entry]))('builds the day for %s', (_, entry) => {
    expect(build(entry)).toEqual(entry.expect);
  });

  it('rolls a missed routine over into today for the child itself', () => {
    const { memberId, expect: filtered } = cases.cases.find((entry) => entry.name === 'only Lena');
    const own = build({ memberId, isChild: true });
    const [routine] = filtered.overdue;
    expect(own.overdue).toEqual([]);
    expect(own.today).toEqual([...filtered.today.slice(0, 5), { ...routine, date: '2026-09-30' }, ...filtered.today.slice(5)]);
    expect(own.nowIndex).toBe(filtered.nowIndex + 1);
  });

  it('is empty without data', () => {
    expect(buildToday({ now: localDate(cases.now) })).toEqual({ today: [], nowIndex: 0, overdue: [], week: [] });
  });
});
