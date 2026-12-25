import { useRef, useState } from 'react';

export function useSubmitLock(action) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);

  async function submit(value) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await action(value);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return [busy, submit];
}
