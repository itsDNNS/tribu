import { useEffect, useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { apiGetEvents } from '../lib/api';

/**
 * What a day needs (Today, the family hub): the occurrences of [days] days
 * from [today] on, reloaded when the family's events change, and whether they
 * and the tasks are there yet.
 */
export function useDayPlan(today, days) {
  const { familyId, demoMode, events = [], loadState = {}, loadTasks } = useApp();
  const [range, setRange] = useState({ key: null, events: [], failed: false });
  const [attempt, setAttempt] = useState(0);
  const rangeKey = `${familyId}:${today}`;

  useEffect(() => {
    if (!familyId || demoMode) return undefined;
    let cancelled = false;
    const [year, month, day] = today.split('-').map(Number);
    const start = new Date(year, month - 1, day);
    const end = new Date(year, month - 1, day + days);
    apiGetEvents(familyId, start.toISOString(), end.toISOString()).catch(() => null).then((res) => {
      if (cancelled) return;
      if (res?.ok && Array.isArray(res.data)) setRange({ key: rangeKey, events: res.data, failed: false });
      // A failed refresh keeps the events that are there.
      else setRange((current) => (current.key === rangeKey ? current : { key: rangeKey, events: [], failed: true }));
    });
    return () => { cancelled = true; };
  }, [familyId, demoMode, today, days, rangeKey, events, attempt]);

  const loading = !demoMode && (range.key !== rangeKey || loadState.tasks === 'loading');
  return {
    events: !demoMode && range.key === rangeKey && !range.failed ? range.events : events,
    loading,
    failed: !demoMode && !loading && (range.failed || loadState.tasks === 'failed'),
    retry: () => {
      if (range.failed) setRange({ key: null, events: [], failed: false });
      setAttempt((value) => value + 1);
      if (loadState.tasks === 'failed') loadTasks(familyId);
    },
  };
}
