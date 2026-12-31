import { ChevronDown } from 'lucide-react';
import { t } from '../lib/i18n';
import MemberAvatar from './MemberAvatar';

// Whose entries a view shows: a chip per person, or on phones one chip that
// opens the device's own picker, so nobody is cut off at the edge.
export default function PersonFilter({ members, value, onChange, label, allLabel, messages, compact = false, showInitials = true, allowSingle = false }) {
  if (members.length < (allowSingle ? 1 : 2)) return null;
  const all = allLabel || t(messages, 'module.tasks.all');
  const chosen = members.find((member) => String(member.user_id) === String(value));
  if (compact) {
    return (
      <span className={`person-filter-chip person-filter-picker${chosen ? ' active' : ''}`}>
        {chosen && (showInitials || chosen.profile_image) && <MemberAvatar member={chosen} index={members.indexOf(chosen)} size={22} />}
        <span aria-hidden="true">{chosen ? chosen.display_name : all}</span>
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
            aria-label={member?.display_name || undefined}
            aria-pressed={active}
            onClick={() => onChange(member ? String(member.user_id) : null)}
          >
            {member && (showInitials || member.profile_image) && <MemberAvatar member={member} index={members.indexOf(member)} size={22} />}
            {member ? member.display_name : all}
          </button>
        );
      })}
    </div>
  );
}
