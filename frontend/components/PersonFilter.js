import { ChevronDown, Users } from 'lucide-react';
import { t } from '../lib/i18n';
import MemberAvatar from './MemberAvatar';

// Whose entries a view shows: a chip per person, or on phones one chip that
// opens the device's own picker, so nobody is cut off at the edge.
export default function PersonFilter({ members, value, onChange, label, allLabel, messages, compact = false }) {
  if (members.length < 2) return null;
  const all = allLabel || t(messages, 'module.tasks.all');
  const firstName = (member) => member.display_name?.split(' ')[0];
  const chosen = members.find((member) => String(member.user_id) === String(value));
  if (compact) {
    return (
      <span className={`person-filter-chip person-filter-picker${chosen ? ' active' : ''}`}>
        {chosen ? <MemberAvatar member={chosen} index={members.indexOf(chosen)} size={22} /> : <Users size={18} aria-hidden="true" />}
        <span aria-hidden="true">{chosen ? firstName(chosen) : all}</span>
        <ChevronDown size={14} aria-hidden="true" />
        <select aria-label={label} value={chosen ? String(value) : ''} onChange={(event) => onChange(event.target.value || null)}>
          <option value="">{all}</option>
          {members.map((member) => <option key={member.user_id} value={member.user_id}>{member.display_name}</option>)}
        </select>
      </span>
    );
  }
  return (
    <div className="person-filter" role="group" aria-label={label}>
      {[null, ...members].map((member) => {
        const active = member === (chosen || null);
        return (
          <button
            key={member?.user_id ?? 'all'}
            type="button"
            className={`person-filter-chip${active ? ' active' : ''}`}
            aria-pressed={active}
            onClick={() => onChange(member ? String(member.user_id) : null)}
          >
            {member && <MemberAvatar member={member} index={members.indexOf(member)} size={22} />}
            {member ? firstName(member) : all}
          </button>
        );
      })}
    </div>
  );
}
