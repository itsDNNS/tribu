import { useCallback, useEffect, useRef, useState } from 'react';

// Tracks loading and failure per scope (such as a family or week), keeping
// already-loaded data when a refresh of the same scope fails.
export function useLoadStatus(scope) {
  const [settled, setSettled] = useState({ scope: null, status: null });
  const seq = useRef(0);
  const latestScope = useRef(scope);

  useEffect(() => {
    latestScope.current = scope;
    if (!scope) setSettled((cur) => (cur.scope === null ? cur : { scope: null, status: null }));
    return () => { seq.current += 1; };
  }, [scope]);

  const begin = useCallback(() => {
    // A save finishing after the scope changed must not replace the current load.
    if (latestScope.current !== scope) return () => undefined;
    const id = ++seq.current;
    setSettled((cur) => (cur.scope === scope && cur.status === 'ready' ? cur : { scope, status: 'loading' }));
    return (ok) => {
      if (seq.current !== id) return;
      setSettled((cur) => (
        cur.scope === scope && cur.status === 'ready'
          ? cur
          : { scope, status: ok ? 'ready' : 'failed' }
      ));
      return ok;
    };
  }, [scope]);

  const status = !scope ? 'ready' : settled.scope === scope ? settled.status : 'loading';
  return {
    loading: status === 'loading',
    failed: status === 'failed',
    missing: status !== 'ready',
    begin,
  };
}
