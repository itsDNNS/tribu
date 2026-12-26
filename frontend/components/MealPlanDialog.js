import { useEffect, useId, useRef, useState } from 'react';
import { BookOpen, History, Star, X, Plus, Trash2, ShoppingCart } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { t } from '../lib/i18n';
import { createEmptyMealIngredient, MEAL_SLOTS, toFormIngredients } from '../lib/meal-plans';
import { scaleRecipeIngredients } from '../lib/recipes';
import { inBody } from './inBody';
import ModalDialog, { requestClose } from './ModalDialog';
import ServingsStepper from './recipes/ServingsStepper';
import { SuggestIngredients } from './responsive/SuggestSheet';

function slotLabel(messages, slot) {
  return t(messages, `module.meal_plans.slot.${slot}`);
}

export default function MealPlanDialog({
  open,
  onClose,
  messages,
  form,
  setForm,
  onSubmit,
  onDelete,
  isEditing,
  ingredientHints = [],
  shoppingLists = [],
  onPushToShopping,
  recipes = [],
  suggestions = [],
}) {
  const isChild = useApp()?.isChild;
  const firstFieldRef = useRef(null);
  const [submitting, setSubmitting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [selectedListId, setSelectedListId] = useState('');
  const [scaling, setScaling] = useState(null);
  const datalistId = useId();
  const titleId = 'meal-dialog-title';

  useEffect(() => {
    if (!open) {
      setScaling(null);
      return;
    }
    if (shoppingLists.length > 0 && !selectedListId) {
      setSelectedListId(String(shoppingLists[0].id));
    }
  }, [open, shoppingLists, selectedListId]);

  if (!open) return null;

  const mealIngredients = (form.ingredients || []).filter((i) => (i.name || '').trim());

  function updateIngredient(index, patch) {
    setScaling(null);
    setForm((prev) => {
      const next = prev.ingredients.slice();
      next[index] = { ...next[index], ...patch };
      return { ...prev, ingredients: next };
    });
  }

  function addIngredient() {
    setScaling(null);
    setForm((prev) => ({
      ...prev,
      ingredients: [...prev.ingredients, createEmptyMealIngredient()],
    }));
  }

  function removeIngredient(index) {
    setScaling(null);
    setForm((prev) => ({
      ...prev,
      ingredients: prev.ingredients.filter((_, i) => i !== index),
    }));
  }

  function applyScaled(recipe, servings, replaceTitle = false) {
    const canScale = !isChild && Boolean(recipe.servings);
    const source = recipe.ingredients || [];
    setScaling(canScale ? { recipe, servings } : null);
    setForm((prev) => ({
      ...prev,
      ...(replaceTitle && recipe.title ? { meal_name: recipe.title } : {}),
      ingredients: toFormIngredients(
        canScale ? scaleRecipeIngredients(source, recipe.servings, servings) : source,
      ),
    }));
  }

  function applyRecipe(recipeId) {
    const recipe = recipes.find((item) => String(item.id) === String(recipeId));
    if (recipe) applyScaled(recipe, recipe.servings, true);
  }

  // A suggestion fills in the meal (Tribu 2.0, M4).
  function applySuggestion(suggestion) {
    if (suggestion.kind === 'recipe') {
      applyRecipe(suggestion.recipeId);
      return;
    }
    setScaling(null);
    setForm((prev) => ({ ...prev, meal_name: suggestion.title, ingredients: suggestion.ingredients }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSubmit(e);
    } finally {
      setSubmitting(false);
    }
  }

  return inBody(
    <ModalDialog
      className="ui-modal meal-dialog"
      aria-labelledby={titleId}
      busy={submitting}
      onClose={onClose}
      initialFocusRef={firstFieldRef}
    >
      <div className="meal-dialog-header">
        <h2 id={titleId} className="meal-dialog-title">
          {isEditing
            ? t(messages, 'module.meal_plans.edit_title')
            : t(messages, 'module.meal_plans.add_title')}
        </h2>
        <button
          type="button"
          className="meal-dialog-close"
          onClick={requestClose}
          aria-label={t(messages, 'module.meal_plans.cancel')}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <form className="meal-form ui-sheet-form" onSubmit={handleSubmit}><div className="ui-sheet-body">
        {!isEditing && !form.meal_name && suggestions.length > 0 && (
          <div className="meal-suggestions" role="group" aria-label={t(messages, 'module.meal_plans.suggestions')}>
            <span className="meal-suggestions-label" aria-hidden="true">{t(messages, 'module.meal_plans.suggestions')}</span>
            <div className="meal-suggestions-chips">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion.key}
                  type="button"
                  className="meal-suggestion"
                  aria-label={t(messages, suggestion.kind === 'recipe' ? 'module.meal_plans.suggestion_favorite' : 'module.meal_plans.suggestion_recent').replace('{name}', suggestion.title)}
                  onClick={() => applySuggestion(suggestion)}
                >
                  {suggestion.kind === 'recipe' ? <Star size={14} aria-hidden="true" /> : <History size={14} aria-hidden="true" />}
                  {suggestion.title}
                </button>
              ))}
            </div>
          </div>
        )}
        {recipes.length > 0 && (
          <div className="meal-recipe-picker">
            <label className="meal-recipe-picker-label" htmlFor="meal-recipe-select">
              <BookOpen size={14} aria-hidden="true" />
              {t(messages, 'module.meal_plans.recipe_select')}
            </label>
            <select
              id="meal-recipe-select"
              className="form-input meal-recipe-picker-select"
              value=""
              onChange={(e) => applyRecipe(e.target.value)}
              aria-label={t(messages, 'module.meal_plans.recipe_select')}
            >
              <option value="">{t(messages, 'module.meal_plans.recipe_select_placeholder')}</option>
              {recipes.map((recipe) => (
                <option key={recipe.id} value={recipe.id}>{recipe.title}</option>
              ))}
            </select>
          </div>
        )}

        <div className="meal-form-grid">
          <input
            ref={firstFieldRef}
            className="form-input meal-form-name"
            placeholder={t(messages, 'module.meal_plans.meal_name_placeholder')}
            aria-label={t(messages, 'module.meal_plans.meal_name')}
            value={form.meal_name}
            onChange={(e) => setForm((prev) => ({ ...prev, meal_name: e.target.value }))}
            required
            maxLength={200}
          />
          <input
            className="form-input"
            type="date"
            value={form.plan_date}
            onChange={(e) => setForm((prev) => ({ ...prev, plan_date: e.target.value }))}
            aria-label={t(messages, 'module.meal_plans.week')}
            required
          />
          <select
            className="form-input"
            value={form.slot}
            onChange={(e) => setForm((prev) => ({ ...prev, slot: e.target.value }))}
            aria-label={t(messages, 'module.meal_plans.slot.morning')}
          >
            {MEAL_SLOTS.map((s) => (
              <option key={s} value={s}>{slotLabel(messages, s)}</option>
            ))}
          </select>
        </div>

        <div className="meal-ingredients">
          <div className="meal-ingredients-header">
            <span className="meal-ingredients-title">
              {t(messages, 'module.meal_plans.ingredients')}
            </span>
            {!isChild && scaling && (
              <ServingsStepper
                servings={scaling.servings}
                onChange={(next) => applyScaled(scaling.recipe, next)}
                messages={messages}
              />
            )}
            <button
              type="button"
              className="btn-ghost btn-sm meal-ingredient-add"
              onClick={addIngredient}
            >
              <Plus size={14} aria-hidden="true" />
              {t(messages, 'module.meal_plans.ingredient_add')}
            </button>
          </div>
          {form.ingredients.length === 0 && (
            <p className="meal-ingredient-empty">
              {t(messages, 'module.meal_plans.ingredient_none')}
            </p>
          )}
          {form.ingredients.length > 0 && (
            <datalist id={datalistId}>
              {ingredientHints.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          )}
          <ul className="meal-ingredient-list">
            {form.ingredients.map((row, index) => (
              <li key={index} className="meal-ingredient-row">
                <input
                  className="form-input meal-ingredient-name"
                  list={datalistId}
                  placeholder={t(messages, 'module.meal_plans.ingredient_name_placeholder')}
                  aria-label={t(messages, 'module.meal_plans.ingredient_name')}
                  value={row.name}
                  onChange={(e) => updateIngredient(index, { name: e.target.value })}
                  maxLength={120}
                />
                <input
                  className="form-input meal-ingredient-amount"
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  placeholder="500"
                  aria-label={t(messages, 'module.meal_plans.ingredient_amount')}
                  value={row.amount}
                  onChange={(e) => updateIngredient(index, { amount: e.target.value })}
                />
                <input
                  className="form-input meal-ingredient-unit"
                  placeholder={t(messages, 'module.meal_plans.ingredient_unit_placeholder')}
                  aria-label={t(messages, 'module.meal_plans.ingredient_unit')}
                  value={row.unit}
                  onChange={(e) => updateIngredient(index, { unit: e.target.value })}
                  maxLength={20}
                />
                <button
                  type="button"
                  className="btn-ghost meal-ingredient-remove"
                  onClick={() => removeIngredient(index)}
                  aria-label={t(messages, 'module.meal_plans.ingredient_remove_aria').replace('{name}', row.name || '')}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        </div>

        <textarea
          className="form-input meal-form-notes"
          placeholder={t(messages, 'module.meal_plans.notes_placeholder')}
          aria-label={t(messages, 'module.meal_plans.notes_aria')}
          value={form.notes}
          onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
        />

        {isEditing && onPushToShopping && mealIngredients.length > 0 && (isChild ? (
          <SuggestIngredients ingredients={mealIngredients} data-instant className="btn btn-secondary meal-push-btn" />
        ) : shoppingLists.length > 0 && (
          <div className="meal-push" data-instant="">
            <div className="meal-push-label">
              <ShoppingCart size={14} aria-hidden="true" />
              {t(messages, 'module.meal_plans.push_to_shopping')}
            </div>
            <div className="meal-push-row">
              <select
                className="form-input meal-push-list"
                value={selectedListId}
                onChange={(e) => setSelectedListId(e.target.value)}
                aria-label={t(messages, 'module.meal_plans.push_to_shopping')}
              >
                {shoppingLists.map((list) => (
                  <option key={list.id} value={list.id}>{list.name}</option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-secondary meal-push-btn"
                disabled={pushing || !selectedListId}
                onClick={async () => {
                  const names = (form.ingredients || [])
                    .map((i) => (i.name || '').trim())
                    .filter(Boolean);
                  if (names.length === 0 || !selectedListId) return;
                  setPushing(true);
                  try {
                    await onPushToShopping(Number(selectedListId), names);
                  } finally {
                    setPushing(false);
                  }
                }}
              >
                <ShoppingCart size={14} aria-hidden="true" />
                {t(messages, 'module.meal_plans.push_to_shopping')}
              </button>
            </div>
          </div>
        ))}

        </div><div className="meal-form-actions ui-sheet-actions">
          {isEditing && onDelete && (
            <button
              type="button"
              className="btn btn-secondary meal-dialog-delete"
              onClick={onDelete}
            >
              <Trash2 size={14} aria-hidden="true" />
              {t(messages, 'module.meal_plans.delete')}
            </button>
          )}
          <div className="meal-form-actions-right">
            <button type="button" className="btn btn-secondary" onClick={requestClose}>
              {t(messages, 'module.meal_plans.cancel')}
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {t(messages, 'module.meal_plans.save')}
            </button>
          </div>
        </div>
      </form>
    </ModalDialog>
  );
}
