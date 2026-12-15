import { useEffect } from 'react';

export function useShoppingListRefresh(load) {
  useEffect(() => {
    if (!load) return undefined;
    const refresh = () => {
      if (document.visibilityState !== 'hidden') load()?.catch?.(() => {});
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [load]);
}
