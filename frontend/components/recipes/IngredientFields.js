import { useId } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { t } from '../../lib/i18n';

export default function IngredientFields({
  ingredients,
  onChange,
  emptyRow,
  hints = [],
  messages,
  prefix,
  i18nPrefix,
  headerExtra = null,
}) {
  const fieldId = useId();
  const datalistId = `${fieldId}-hints`;
  const key = (suffix) => `${i18nPrefix}.${suffix}`;

  function update(index, patch) {
    onChange((list) => {
      const next = list.slice();
      next[index] = { ...next[index], ...patch };
      return next;
    });
  }

  return (
    <div className="ingredients">
      <div className="ingredients-header">
        <span className="ingredient-title">{t(messages, key('ingredients'))}</span>
        {headerExtra}
        <button
          type="button"
          className="btn-ghost btn-sm ingredient-add"
          onClick={() => onChange((list) => [...list, emptyRow()])}
        >
          <Plus size={14} aria-hidden="true" />
          {t(messages, key('ingredient_add'))}
        </button>
      </div>
      {ingredients.length === 0 ? (
        <p className="ingredient-empty">{t(messages, key('ingredient_none'))}</p>
      ) : (
        <>
          <datalist id={datalistId}>
            {hints.map((name) => <option key={name} value={name} />)}
          </datalist>
          <ul className="ingredient-list">
            {ingredients.map((row, index) => (
              <li key={index} className="ingredient-row">
                <div className="rewards-field ingredient-field-name">
                  <label htmlFor={`${fieldId}-name-${index}`}>{t(messages, key('ingredient_name'))}</label>
                  <input
                    id={`${fieldId}-name-${index}`}
                    className={`form-input ${prefix}-ingredient-name`}
                    list={datalistId}
                    placeholder={t(messages, key('ingredient_name_placeholder'))}
                    value={row.name}
                    onChange={(e) => update(index, { name: e.target.value })}
                    maxLength={120}
                  />
                </div>
                <div className="rewards-field">
                  <label htmlFor={`${fieldId}-amount-${index}`}>{t(messages, key('ingredient_amount'))}</label>
                  <input
                    id={`${fieldId}-amount-${index}`}
                    className={`form-input ${prefix}-ingredient-amount`}
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    placeholder="500"
                    value={row.amount}
                    onChange={(e) => update(index, { amount: e.target.value })}
                  />
                </div>
                <div className="rewards-field">
                  <label htmlFor={`${fieldId}-unit-${index}`}>{t(messages, key('ingredient_unit'))}</label>
                  <input
                    id={`${fieldId}-unit-${index}`}
                    className={`form-input ${prefix}-ingredient-unit`}
                    placeholder={t(messages, key('ingredient_unit_placeholder'))}
                    value={row.unit}
                    onChange={(e) => update(index, { unit: e.target.value })}
                    maxLength={20}
                  />
                </div>
                <button
                  type="button"
                  className="btn-ghost ingredient-remove"
                  onClick={() => onChange((list) => list.filter((_, i) => i !== index))}
                  aria-label={t(messages, key('ingredient_remove_aria')).replace('{name}', row.name || '')}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
