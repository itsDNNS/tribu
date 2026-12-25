import { buildDemoData } from '../../lib/demo-data';

describe('demo dates', () => {
  afterEach(() => jest.useRealTimers());

  it.each([['winter', '01'], ['summer', '07']])('follow the API formats in %s', (_, month) => {
    jest.useFakeTimers({ now: new Date(`2026-${month}-14T12:00:00`) });
    const { events, tasks } = buildDemoData('de');
    const series = events.filter((event) => event.is_recurring);

    // Wall-clock times carry no timezone.
    expect(events[0]).toMatchObject({ starts_at: `2026-${month}-14T10:30:00`, ends_at: `2026-${month}-14T11:00:00` });
    expect(tasks[0].due_date).toBe(`2026-${month}-14T18:00:00`);
    expect(new Set(series.map((event) => event.starts_at.slice(10)))).toEqual(new Set(['T16:00:00', 'T07:00:00', 'T19:30:00']));
    expect(series.map((event) => event.occurrence_date)).toEqual(series.map((event) => event.starts_at.slice(0, 10)));
    // Technical timestamps stay UTC instants.
    expect(tasks[0].created_at).toBe(new Date(`2026-${month}-11T09:00:00`).toISOString());
  });
});
