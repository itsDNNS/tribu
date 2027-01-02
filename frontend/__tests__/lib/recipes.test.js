import { formatIngredientAmount, scaleRecipeIngredients } from '../../lib/recipes';

describe('recipe scaling helpers', () => {
  test('scales numeric ingredient amounts from base servings to target servings', () => {
    const scaled = scaleRecipeIngredients(
      [
        { name: 'Flour', amount: 250, unit: 'g' },
        { name: 'Milk', amount: 300, unit: 'ml' },
        { name: 'Salt', amount: null, unit: null },
      ],
      4,
      8,
    );

    expect(scaled).toEqual([
      { name: 'Flour', amount: 500, unit: 'g', scalable: true },
      { name: 'Milk', amount: 600, unit: 'ml', scalable: true },
      { name: 'Salt', amount: null, unit: null, scalable: false },
    ]);
    expect(formatIngredientAmount(scaled[0])).toBe('500 g');
  });

  test.each([[null, 8], [4, null]])('keeps unsupported scaling explicit for base %s and target %s', (base, target) => {
    const scaled = scaleRecipeIngredients([{ name: 'Flour', amount: 250, unit: 'g' }], base, target);

    expect(scaled).toEqual([{ name: 'Flour', amount: 250, unit: 'g', scalable: false }]);
  });
});
