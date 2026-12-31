import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

// Tasks under one heading with their count. A long or finished group folds
// away behind its heading.
export default function TaskGroup({ name, label, count, foldable = false, children }) {
  const [open, setOpen] = useState(false);
  const listId = `task-group-${name}`;
  const expanded = open || !foldable;
  const heading = (
    <>
      <span>{label}</span>
      {count != null && <span className="task-group-count">{count}</span>}
    </>
  );
  return (
    <section className={`task-group task-group-${name}`} aria-label={label}>
      {foldable ? (
        <button type="button" className="task-group-head" aria-expanded={expanded} aria-controls={listId} onClick={() => setOpen(!open)}>
          {heading}
          <ChevronDown size={16} aria-hidden="true" className={expanded ? 'open' : ''} />
        </button>
      ) : (
        <h2 className="task-group-head">{heading}</h2>
      )}
      {expanded && <ul id={listId} className="task-list">{children}</ul>}
    </section>
  );
}
