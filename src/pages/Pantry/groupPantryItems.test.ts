import { describe, expect, it } from 'vitest';
import { makePantryItem } from '../../test/factories';
import type { PantryItem, ShoppingCategory } from '../../types';
import { groupPantryItems, matchesPantryFilter } from './groupPantryItems';

const item = (name: string, category: string, extra: Partial<PantryItem> = {}) =>
  makePantryItem({ id: name, name, normalizedName: name, category: category as ShoppingCategory, ...extra });

const shape = (groups: ReturnType<typeof groupPantryItems>) =>
  groups.map((g) => [g.heading, g.items.map((i) => i.name)]);

describe('groupPantryItems', () => {
  it('orders headings by aisle with Pantry replaced by its shelves, items A–Z', () => {
    const items = [
      item('plain flour', 'Pantry'),
      item('salt', 'Herbs & Spices'),
      item('olive oil', 'Pantry'),
      item('frozen peas', 'Frozen'),
      item('cumin', 'Herbs & Spices'),
      item('Balsamic vinegar', 'Pantry'),
      item('lemons', 'Fruit'),
    ];
    expect(shape(groupPantryItems(items, {}))).toEqual([
      ['Fruit', ['lemons']],
      ['Herbs & Spices', ['cumin', 'salt']],
      ['Oils & Vinegars', ['Balsamic vinegar', 'olive oil']],
      ['Baking', ['plain flour']],
      ['Frozen', ['frozen peas']],
    ]);
  });

  it('uses the household shelf choice', () => {
    const groups = groupPantryItems([item('olive oil', 'Pantry')], { 'olive oil': 'Tins & Jars' });
    expect(shape(groups)).toEqual([['Tins & Jars', ['olive oil']]]);
  });

  it('puts unknown categories last, A–Z, after Other', () => {
    const items = [item('x', 'Zebra aisle'), item('y', 'Alpha aisle'), item('z', 'Other')];
    expect(groupPantryItems(items, {}).map((g) => g.heading)).toEqual(['Other', 'Alpha aisle', 'Zebra aisle']);
  });

  it('keeps run-out items under their heading', () => {
    const groups = groupPantryItems([item('cumin', 'Herbs & Spices', { inStock: false })], {});
    expect(shape(groups)).toEqual([['Herbs & Spices', ['cumin']]]);
  });

  it('filters by name, any case, and drops empty headings', () => {
    const items = [
      item('Olive Oil', 'Pantry'),
      item('sesame oil', 'Pantry'),
      item('foil', 'Other'),
      item('salt', 'Herbs & Spices'),
    ];
    expect(shape(groupPantryItems(items, {}, ' OIL '))).toEqual([
      ['Oils & Vinegars', ['Olive Oil', 'sesame oil']],
      ['Other', ['foil']],
    ]);
  });

  it('returns nothing when nothing matches', () => {
    expect(groupPantryItems([item('salt', 'Herbs & Spices')], {}, 'saffron')).toEqual([]);
  });
});

describe('matchesPantryFilter', () => {
  it('matches everything when the text is blank', () => {
    expect(matchesPantryFilter(item('salt', 'Pantry'), '   ')).toBe(true);
  });
});
