import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { useToast } from '../contexts/ToastContext';
import { errorText } from '../lib/helpers';
import { t } from '../lib/i18n';
import { createEmptyMealForm } from '../lib/meal-plans';
import { startOfWeek, weekStartIndex } from '../lib/dates';
import * as api from '../lib/api';
import { useLoadStatus } from './useLoadStatus';
import { useFinishDeletions } from './useShopping';

export function formatIsoDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

export function weekDays(weekStart) {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

function ingredientNamesFromMeals(items) {
  return Array.from(new Set(
    items.flatMap((meal) => (meal.ingredients || []).map((ingredient) => ingredient.name).filter(Boolean)),
  )).sort((a, b) => a.localeCompare(b));
}

export function useMealPlans({ initialDate = null } = {}) {
  const { familyId, messages, demoMode, mealPlans: demoMeals = [], setMealPlans, weekStart: weekStartPref, loadShoppingLists } = useApp();
  const { success: toastSuccess, error: toastError } = useToast();
  const finishDeletions = useFinishDeletions();

  const [anchor, setAnchor] = useState(() => initialDate || new Date());
  const [meals, setMeals] = useState([]);
  const [ingredientHints, setIngredientHints] = useState([]);

  const firstDay = weekStartIndex(weekStartPref);
  const weekStart = useMemo(() => startOfWeek(anchor, firstDay), [anchor, firstDay]);
  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);
  const start = formatIsoDate(weekStart);
  const end = formatIsoDate(weekEnd);
  const loadStatus = useLoadStatus(!demoMode && familyId ? `${familyId}:${start}:${end}` : null);

  const load = useCallback(async (fid = familyId) => {
    if (demoMode) {
      setMeals(demoMeals.filter((meal) => meal.plan_date >= start && meal.plan_date <= end));
      return;
    }
    if (!fid) {
      setMeals([]);
      return;
    }
    const finish = loadStatus.begin();
    const { ok, data } = await api.apiListMealPlans(fid, start, end).catch(() => ({ ok: false }));
    if (finish(ok && Array.isArray(data))) setMeals(data);
  }, [familyId, demoMode, demoMeals, start, end, loadStatus.begin]);

  useEffect(() => {
    load();
  }, [load]);

  const loadIngredientHints = useCallback(async (fid = familyId) => {
    if (demoMode) {
      setIngredientHints(ingredientNamesFromMeals(demoMeals));
      return;
    }
    if (!fid) {
      setIngredientHints([]);
      return;
    }
    const { ok, data } = await api.apiListMealPlanIngredients(fid);
    if (ok && data?.items) setIngredientHints(data.items);
  }, [familyId, demoMode, demoMeals]);

  useEffect(() => {
    loadIngredientHints();
  }, [loadIngredientHints]);

  const goPrevWeek = useCallback(() => setAnchor((d) => addDays(d, -7)), []);
  const goNextWeek = useCallback(() => setAnchor((d) => addDays(d, 7)), []);
  const goToday = useCallback(() => setAnchor(new Date()), []);

  const byCell = useMemo(() => {
    const map = new Map();
    for (const m of meals) map.set(`${m.plan_date}:${m.slot}`, m);
    return map;
  }, [meals]);

  function getCell(date, slot) {
    const iso = typeof date === 'string' ? date : formatIsoDate(date);
    return byCell.get(`${iso}:${slot}`) || null;
  }

  function buildPayload(form) {
    const ingredients = (form.ingredients || [])
      .map((row) => {
        const name = (row.name || '').trim();
        if (!name) return null;
        const amountRaw = typeof row.amount === 'string' ? row.amount.replace(',', '.').trim() : row.amount;
        let amount = null;
        if (amountRaw !== '' && amountRaw != null) {
          const n = Number(amountRaw);
          if (Number.isFinite(n) && n >= 0) amount = n;
        }
        const unit = (row.unit || '').trim() || null;
        return { name, amount, unit };
      })
      .filter(Boolean);
    return {
      plan_date: form.plan_date,
      slot: form.slot,
      meal_name: (form.meal_name || '').trim(),
      ingredients,
      notes: (form.notes || '').trim() || null,
    };
  }

  async function saveMealResponse({ ok, data, status }, successKey) {
    if (!ok) {
      if (status === 409) toastError(t(messages, 'module.meal_plans.slot_taken'));
      else toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
      return { ok: false, status };
    }
    toastSuccess(t(messages, successKey));
    await Promise.all([load(), loadIngredientHints()]);
    return { ok: true, data };
  }

  async function createMeal(form) {
    const payload = buildPayload(form);
    if (demoMode) {
      if (demoMeals.some((meal) => meal.plan_date === payload.plan_date && meal.slot === payload.slot)) {
        toastError(t(messages, 'module.meal_plans.slot_taken'));
        return { ok: false, status: 409 };
      }
      const now = new Date().toISOString();
      const data = {
        id: Math.max(0, ...demoMeals.map((meal) => meal.id || 0)) + 1,
        family_id: Number(familyId) || 1,
        ...payload,
        created_by_user_id: 1,
        created_at: now,
        updated_at: now,
      };
      setMealPlans((prev) => [...prev, data]);
      toastSuccess(t(messages, 'module.meal_plans.created'));
      return { ok: true, data };
    }
    return saveMealResponse(await api.apiCreateMealPlan({ family_id: Number(familyId), ...payload }), 'module.meal_plans.created');
  }

  async function updateMeal(planId, form) {
    const payload = buildPayload(form);
    if (demoMode) {
      if (demoMeals.some((meal) => meal.id !== planId && meal.plan_date === payload.plan_date && meal.slot === payload.slot)) {
        toastError(t(messages, 'module.meal_plans.slot_taken'));
        return { ok: false, status: 409 };
      }
      const current = demoMeals.find((meal) => meal.id === planId);
      if (!current) return { ok: false, status: 404 };
      const updated = { ...current, ...payload, updated_at: new Date().toISOString() };
      setMealPlans((prev) => prev.map((meal) => (meal.id === planId ? updated : meal)));
      toastSuccess(t(messages, 'module.meal_plans.updated'));
      return { ok: true, data: updated };
    }
    return saveMealResponse(await api.apiUpdateMealPlan(planId, payload), 'module.meal_plans.updated');
  }

  async function deleteMeal(planId) {
    if (demoMode) {
      setMealPlans((prev) => prev.filter((meal) => meal.id !== planId));
      toastSuccess(t(messages, 'module.meal_plans.deleted'));
      return true;
    }
    const { ok, data } = await api.apiDeleteMealPlan(planId);
    if (!ok) {
      toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
      return false;
    }
    toastSuccess(t(messages, 'module.meal_plans.deleted'));
    await load();
    return true;
  }

  async function moveMeal(planId, plan_date, slot) {
    const current = meals.find((m) => m.id === planId);
    if (current && current.plan_date === plan_date && current.slot === slot) return true;
    if (demoMode && demoMeals.some((meal) => meal.id !== planId && meal.plan_date === plan_date && meal.slot === slot)) {
      toastError(t(messages, 'module.meal_plans.slot_taken'));
      return false;
    }
    // Optimistic local update so the drop lands without waiting for the round-trip.
    setMeals((prev) => prev.map((m) => (m.id === planId ? { ...m, plan_date, slot } : m)));
    if (demoMode) {
      setMealPlans((prev) => prev.map((meal) => (
        meal.id === planId ? { ...meal, plan_date, slot, updated_at: new Date().toISOString() } : meal
      )));
      return true;
    }
    const { ok, status, data } = await api.apiUpdateMealPlan(planId, { plan_date, slot });
    if (!ok) {
      if (status === 409) toastError(t(messages, 'module.meal_plans.slot_taken'));
      else toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
      // Refetch to restore server truth on any failure.
      await load();
      return false;
    }
    await load();
    return true;
  }

  async function finishShoppingPush({ ok, data }, refreshLists = false) {
    if (!ok) {
      toastError(errorText(data?.detail, t(messages, 'toast.error'), messages));
      return { ok: false };
    }
    const added = data?.added_count ?? 0;
    const template = added === 1
      ? t(messages, 'module.meal_plans.pushed_one')
      : t(messages, 'module.meal_plans.pushed_many');
    toastSuccess(template.replace('{count}', String(added)));
    if (refreshLists) await loadShoppingLists?.();
    return { ok: true, added };
  }

  async function pushToShopping(planId, shoppingListId, ingredientNames) {
    if (demoMode || !await finishDeletions(shoppingListId, ingredientNames)) return { ok: false };
    return finishShoppingPush(await api.apiAddMealIngredientsToShopping(planId, shoppingListId, ingredientNames));
  }

  async function pushWeekToShopping(shoppingListId, ingredientNames) {
    if (demoMode || !await finishDeletions(shoppingListId, ingredientNames)) return { ok: false };
    return finishShoppingPush(
      await api.apiAddWeekMealIngredientsToShopping(Number(familyId), formatIsoDate(weekStart), shoppingListId, ingredientNames),
      true,
    );
  }


  function populateFormFromMeal(meal) {
    return {
      plan_date: meal.plan_date,
      slot: meal.slot,
      meal_name: meal.meal_name || '',
      ingredients: (meal.ingredients || []).map((i) => ({
        name: i.name || '',
        amount: i.amount == null ? '' : String(i.amount),
        unit: i.unit || '',
      })),
      notes: meal.notes || '',
    };
  }

  function emptyFormFor(dateIso, slot) {
    return createEmptyMealForm({ plan_date: dateIso, slot });
  }

  return {
    weekStart,
    weekEnd,
    loading: loadStatus.loading,
    failed: loadStatus.failed,
    missing: loadStatus.missing,
    meals,
    ingredientHints,
    goPrevWeek,
    goNextWeek,
    goToday,
    reload: load,
    getCell,
    createMeal,
    updateMeal,
    deleteMeal,
    moveMeal,
    pushToShopping,
    pushWeekToShopping,
    populateFormFromMeal,
    emptyFormFor,
  };
}
