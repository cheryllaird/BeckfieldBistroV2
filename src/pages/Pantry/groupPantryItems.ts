import { CATEGORY_ORDER, SHELF_ORDER, shelfOf, type ShelfOverrides } from '../../lib/ingredients';
import type { PantryItem } from '../../types';

/** One store cupboard heading: a category, or a shelf for Pantry items. */
interface PantryGroup {
  heading: string;
  items: PantryItem[];
}

// Aisle order with Pantry replaced by its shelves.
const HEADING_ORDER: string[] = CATEGORY_ORDER.flatMap((c) => (c === 'Pantry' ? SHELF_ORDER : [c]));

const byName = (a: string, b: string) => a.localeCompare(b, 'en-GB', { sensitivity: 'base' });

/** The heading an item sits under: its shelf if it's in Pantry, otherwise its category. */
function pantryHeadingOf(item: PantryItem, shelfOverrides: ShelfOverrides): string {
  return item.category === 'Pantry' ? shelfOf(item.name, shelfOverrides) : item.category;
}

/** Whether an item's name contains the find text, ignoring case. Blank text matches everything. */
export function matchesPantryFilter(item: PantryItem, filter: string): boolean {
  const text = filter.trim().toLowerCase();
  return !text || item.name.toLowerCase().includes(text);
}

/**
 * Groups store cupboard items under headings in aisle order, Pantry items by
 * shelf. Headings we don't know (a category from a newer app version) go last,
 * A–Z. Only headings with matching items are returned, and items are A–Z.
 */
export function groupPantryItems(
  items: readonly PantryItem[],
  shelfOverrides: ShelfOverrides,
  filter = '',
): PantryGroup[] {
  const byHeading = new Map<string, PantryItem[]>();
  for (const item of items) {
    if (!matchesPantryFilter(item, filter)) continue;
    const heading = pantryHeadingOf(item, shelfOverrides);
    byHeading.set(heading, [...(byHeading.get(heading) ?? []), item]);
  }
  const rank = (heading: string) => {
    const i = HEADING_ORDER.indexOf(heading);
    return i === -1 ? HEADING_ORDER.length : i;
  };
  return [...byHeading.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || byName(a, b))
    .map(([heading, group]) => ({
      heading,
      items: [...group].sort((a, b) => byName(a.name, b.name)),
    }));
}
