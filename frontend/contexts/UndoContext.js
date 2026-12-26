import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from './AppContext';
import { useToast } from './ToastContext';
import { t, tc } from '../lib/i18n';
import { sendWhenOnline } from '../lib/offline';
import { UNDO_WINDOW_MS } from '../lib/undo';

const UndoContext = createContext(null);
const sameTarget = (a, b) => a.type === b.type && a.id === b.id;

export function useUndo() {
  return useContext(UndoContext);
}

/**
 * Deletions and completions wait here for the undo window before they reach
 * the server, above the views, so changing the view keeps the change and its
 * Undo. Every entry belongs to the account and family it was started in:
 * leaving either sends what still waits at once, and nothing is retried later
 * in another one.
 *
 * An entry: { type, id, group, value, message, countKey, name, … } and
 * - send(options): the request; without it the change is saved already and
 *   `undo` takes it back
 * - ready(): what each attempt to send waits for
 * - apply(): the same change in the app's own state once it is saved
 * - reload(): what to read again afterwards
 * - covers(row), count: the rows it is about, if not just `id`
 * - hold: an app switch keeps the undo window open instead of sending
 */
export function UndoProvider({ children }) {
  const { me, familyId, messages, beforeLogoutRef } = useApp();
  const toast = useToast();
  const scope = `${me?.id ?? ''}:${familyId}`;
  // Always current, for timers and requests that end after a render.
  const now = useRef({});
  now.current = { ...now.current, scope, account: me?.id ?? null, messages };
  const [entries, setEntries] = useState([]);
  const entriesRef = useRef(entries);
  const groups = useRef(new Map());
  const listeners = useRef(new Set());

  const update = useCallback((next) => {
    entriesRef.current = next;
    setEntries(next);
  }, []);
  const patch = useCallback((entry, change) => {
    Object.assign(entry, change);
    update([...entriesRef.current]);
  }, [update]);
  const drop = useCallback((gone) => {
    if (gone.length) update(entriesRef.current.filter((entry) => !gone.includes(entry)));
  }, [update]);
  const heldIn = (group) => entriesRef.current.filter((entry) => entry.group === group && entry.status === 'held');

  const actions = useMemo(() => {
    const isActive = (entry) => !now.current.leaving && entry.scope === now.current.scope;

    async function send(entry, failed, options) {
      let result = { ok: false };
      patch(entry, { status: 'sending' });
      try {
        await entry.after;
        result = await sendWhenOnline(
          async () => {
            await entry.ready?.();
            // Another account may have signed in meanwhile.
            return entry.account === now.current.account ? entry.send(...options) : result;
          },
          () => {
            patch(entry, { status: 'waiting' });
            entry.stall();
          },
          () => isActive(entry),
        );
      } catch { /* told below */ }
      // Already deleted elsewhere is deleted.
      const ok = result.ok || (entry.value === 'deleted' && result.status === 404);
      if (!isActive(entry)) {
        if (!ok) toast.error(t(now.current.messages, 'toast.change_lost'), null, 'change_lost');
        drop([entry]);
        return;
      }
      if (ok) {
        entry.apply?.();
      } else {
        failed.push(entry.name);
        reportFailure(failed, entry.value, failed);
        if (entry.previous) defer(entry.previous);
      }
      // Until the fresh state is there, the old one stays covered.
      const refresh = [...listeners.current, () => entry.reload?.()];
      await Promise.allSettled(refresh.map(async (notify) => notify(entry, ok)));
      drop([entry]);
    }

    function reportFailure(names, value, key = {}) {
      toast.error(
        t(now.current.messages, value === 'deleted' ? 'toast.delete_failed' : 'toast.save_failed').replace('{name}', () => names.join(', ')),
        null,
        key,
      );
    }

    function commit(held, ...options) {
      const failed = [];
      const waiting = held.filter((entry) => entry.send);
      drop(held.filter((entry) => !entry.send));
      const sent = waiting.map((entry) => {
        entry.stalled = new Promise((resolve) => { entry.stall = resolve; });
        entry.done = send(entry, failed, options);
        return entry.done;
      });
      refreshGroups(held);
      return Promise.all(sent);
    }

    // Resolves once each is answered or waits for the network.
    const answered = (sent) => Promise.all(sent.map((entry) => Promise.race([entry.done, entry.stalled])));

    // For a change that must reach the server after the matching ones: sends
    // those and resolves once they are answered. False, and `names` told as not
    // saved, if they wait for the network or the account or family changed.
    async function finish(matches, names) {
      const started = now.current.scope;
      commit(entriesRef.current.filter((entry) => entry.status === 'held' && matches(entry)));
      const sent = entriesRef.current.filter((entry) => entry.scope === started && matches(entry));
      await answered(sent);
      if (now.current.leaving || started !== now.current.scope) {
        toast.error(t(now.current.messages, 'toast.change_lost'), null, 'change_lost');
        return false;
      }
      const stuck = sent.some((entry) => entriesRef.current.includes(entry));
      if (stuck) reportFailure(names, 'saved');
      return !stuck;
    }

    const refreshGroups = (changed) => new Set(changed.map((entry) => entry.group)).forEach((group) => refresh(group));

    // The group's one message and countdown follow what it still holds.
    function refresh(group, restart = false) {
      const held = heldIn(group);
      const current = groups.current.get(group) || {};
      if (!held.length) {
        clearTimeout(current.timer);
        toast.dismiss(current.toastId);
        groups.current.delete(group);
        return;
      }
      if (restart) startTimer(group, current, UNDO_WINDOW_MS);
      const { messages: msg } = now.current;
      current.toastId = toast.success(
        held.length > 1 ? tc(msg, held[0].countKey, held.reduce((sum, { count = 1 }) => sum + count, 0)) : held[0].message,
        { label: t(msg, held.length > 1 ? 'toast.undo_all' : 'module.shopping.undo'), onClick: () => undo(held) },
        group,
      );
      groups.current.set(group, current);
    }

    function startTimer(group, current, ms) {
      clearTimeout(current.timer);
      current.deadline = Date.now() + ms;
      current.timer = setTimeout(() => commit(heldIn(group)), ms);
    }

    // Takes back exactly these, as far as they still wait.
    function undo(wanted) {
      const held = wanted.filter((entry) => entriesRef.current.includes(entry) && entry.status === 'held');
      drop(held);
      refreshGroups(held);
      held.forEach((entry) => {
        entry.undo?.();
        // Undoing the deletion of a task just completed leaves it completed.
        if (entry.previous) defer(entry.previous);
      });
    }

    function defer(entry) {
      const before = entriesRef.current.find((other) => sameTarget(other, entry) && isActive(other));
      if (before?.value && before.value === entry.value) return;
      // A saved change answered late does not take the place of a deletion.
      if (before?.value === 'deleted' && !entry.send) return;
      const held = before?.status === 'held';
      if (held) drop([before]);
      const next = {
        scope: now.current.scope, account: now.current.account, ...entry, status: 'held',
        previous: held && before.send ? before : null,
        after: held ? null : before?.done,
      };
      update([...entriesRef.current, next]);
      if (held && before.group !== next.group) refresh(before.group);
      refresh(next.group, true);
    }

    return {
      defer,
      finish,
      reportFailure,
      // Whether the account and family of this moment are still open, whenever it is asked.
      scopeGuard: () => {
        const started = now.current.scope;
        return () => started === now.current.scope;
      },
      // Takes back a change still waiting; false when there is none.
      cancel: (target) => {
        const held = entriesRef.current.filter((entry) => sameTarget(entry, target) && entry.send && entry.status === 'held');
        undo(held);
        return held.length > 0;
      },
      // Something newer replaced a saved change: its Undo would now take back too much.
      forget: (matches) => {
        const stale = entriesRef.current.filter((entry) => !entry.send && matches(entry));
        drop(stale);
        refreshGroups(stale);
      },
      // Resolves once a request on its way about this target has its answer.
      settled: (target) => entriesRef.current.find((entry) => sameTarget(entry, target))?.done,
      onResult: (listener) => {
        listeners.current.add(listener);
        return () => listeners.current.delete(listener);
      },
      flush: (matches, ...options) => commit(entriesRef.current.filter((entry) => entry.status === 'held' && matches(entry)), ...options),
      // One attempt each: no signing out behind a missing network.
      leave: () => {
        commit(entriesRef.current.filter((entry) => entry.status === 'held'));
        now.current.leaving = true;
        return answered(entriesRef.current);
      },
      pause: () => groups.current.forEach((current) => {
        clearTimeout(current.timer);
        current.remaining ??= Math.max(0, current.deadline - Date.now());
      }),
      resume: () => groups.current.forEach((current, group) => {
        if (current.remaining == null) return;
        startTimer(group, current, current.remaining);
        current.remaining = null;
      }),
      abandon: (held) => {
        drop(held);
        refreshGroups(held);
        if (held.some((entry) => entry.send)) toast.error(t(now.current.messages, 'toast.change_lost'), null, 'change_lost');
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast.success, toast.error, toast.dismiss, drop, patch, update]);

  // Another family of the same account: send at once. Another account: never.
  useEffect(() => {
    const left = entriesRef.current.filter((entry) => entry.status === 'held' && entry.scope !== scope);
    const { account } = now.current;
    now.current.leaving = false;
    actions.abandon(left.filter((entry) => entry.account !== account));
    actions.flush((entry) => entry.scope !== scope);
  }, [scope, actions]);

  // Signing out waits until the changes are sent with the session they belong to.
  useEffect(() => {
    if (!beforeLogoutRef) return undefined;
    beforeLogoutRef.current = actions.leave;
    return () => { beforeLogoutRef.current = null; };
  }, [beforeLogoutRef, actions]);

  // Leaving the page sends what waits, with keepalive so the requests outlive it.
  // A page kept for "back" or frozen keeps its countdown where it was.
  useEffect(() => {
    const send = (matches) => actions.flush(matches, { keepalive: true });
    const events = [
      [document, 'visibilitychange', () => { if (document.visibilityState === 'hidden') send((entry) => !entry.hold); }],
      [window, 'pagehide', (event) => {
        send((entry) => !entry.hold || !event.persisted);
        actions.pause();
      }],
      [document, 'freeze', actions.pause],
      [window, 'pageshow', actions.resume],
      [document, 'resume', actions.resume],
    ];
    events.forEach(([target, type, handler]) => target.addEventListener(type, handler));
    return () => events.forEach(([target, type, handler]) => target.removeEventListener(type, handler));
  }, [actions]);

  const value = useMemo(() => {
    const active = entries.filter((entry) => entry.scope === scope && entry.value);
    return {
      ...actions,
      pending: active,
      // What waits for this row, if anything: { value, status }.
      pendingFor: (type, row) => active.findLast((entry) => entry.type === type && (entry.covers ? entry.covers(row) : entry.id === row.id)),
    };
  }, [entries, scope, actions]);

  return <UndoContext.Provider value={value}>{children}</UndoContext.Provider>;
}

// `rows` without those on their way out. `onSaved` takes them out of the
// state behind `rows` once the deletion is saved.
export function useWithoutDeleted(type, rows, onSaved) {
  const { pendingFor, onResult: subscribe } = useUndo();
  const savedRef = useRef(onSaved);
  savedRef.current = onSaved;
  useEffect(() => subscribe((entry, ok) => {
    if (ok && entry.type === type && entry.value === 'deleted') savedRef.current?.(entry);
  }), [subscribe, type]);
  return useMemo(() => rows.filter((row) => pendingFor(type, row)?.value !== 'deleted'), [rows, pendingFor, type]);
}
