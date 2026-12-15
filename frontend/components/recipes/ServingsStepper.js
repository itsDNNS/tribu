import { Minus, Plus, Users } from 'lucide-react';
import { t, tc } from '../../lib/i18n';

export default function ServingsStepper({ servings, onChange, messages }) {
  return (
    <div className="recipe-servings" role="group" aria-label={t(messages, 'module.recipes.servings')}>
      <button type="button" onClick={() => onChange(Math.max(1, servings - 1))} disabled={servings <= 1} aria-label={t(messages, 'module.recipes.servings_less')}>
        <Minus size={14} aria-hidden="true" />
      </button>
      <span><Users size={14} aria-hidden="true" /> {tc(messages, 'module.recipes.servings_count', servings)}</span>
      <button type="button" onClick={() => onChange(Math.min(999, servings + 1))} aria-label={t(messages, 'module.recipes.servings_more')}>
        <Plus size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
