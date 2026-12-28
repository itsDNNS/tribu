import { useEffect } from 'react';

const CONTROLS = 'a[href], button:not([disabled]), input[type="checkbox"], [tabindex="0"]:not(input, textarea)';
const CONTENT = `:is(${CONTROLS}):not(.app-header *)`;

export function focusHeading() {
  const heading = document.querySelector('#main-content h1');
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

/**
 * When the control with the focus is removed (a task done, an article deleted),
 * the browser drops the focus on the page. This gives it to the control that
 * followed, else to the one before, else to the page heading.
 */
export function useKeepFocus() {
  useEffect(() => {
    // Per page or dialog: the control focused last, among its neighbours.
    let last = new WeakMap();

    const remember = ({ target }) => {
      const root = target.closest('dialog, #main-content');
      if (!root || !target.matches(CONTENT)) return;
      const controls = [...root.querySelectorAll(CONTENT)];
      last.set(root, { target, after: controls.slice(controls.indexOf(target)), before: controls.slice(0, controls.indexOf(target)).reverse() });
    };
    // A press on nothing in particular leaves the row on purpose.
    const forget = ({ target }) => { if (!target.closest(CONTROLS)) last = new WeakMap(); };

    // Safari gives a pressed button no focus: menus open at it and give it back.
    const press = ({ target }) => { if (document.activeElement === document.body) target.closest(CONTROLS)?.focus({ preventScroll: true }); };

    const keep = () => {
      if (document.activeElement !== document.body) return;
      const root = [...document.querySelectorAll('dialog[open]')].at(-1) || document.getElementById('main-content');
      const left = last.get(root);
      if (!left || left.target.isConnected) return;
      last.delete(root);
      const neighbours = [...left.after, ...left.before];
      if (left.target.matches('.task-row-more')) {
        const rows = neighbours.filter((control) => control.matches('.task-row-check'));
        const create = root.querySelector('.tasks-empty button, .tasks-new-btn');
        neighbours.unshift(...rows, ...(create ? [create] : []));
      }
      const kept = neighbours.find((control) => {
        if (root.contains(control)) control.focus({ preventScroll: true });
        return document.activeElement === control;
      });
      if (!kept) focusHeading();
    };

    const observer = new MutationObserver(keep);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('focusin', remember);
    document.addEventListener('pointerdown', forget);
    document.addEventListener('mouseup', press);
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', remember);
      document.removeEventListener('pointerdown', forget);
      document.removeEventListener('mouseup', press);
    };
  }, []);
}
