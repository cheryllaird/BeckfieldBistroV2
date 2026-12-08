import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Archive, Plus } from 'lucide-react';
import { useStore } from '../../store';
import { generateId } from '../../lib/utils';
import { categorize, categoryKey, normalizeIngredientName } from '../../lib/ingredients';
import type { ShoppingCategory } from '../../types';
import { groupPantryItems } from './groupPantryItems';
import { PantryAddFilter } from './PantryAddFilter';
import { PantryCategorySection } from './PantryCategorySection';

export function PantryPage() {
  const navigate = useNavigate();
  const {
    pantryItems,
    categoryOverrides,
    shelfOverrides,
    foldedPantryHeadings,
    addPantryItem,
    updatePantryItem,
    removePantryItem,
    rememberCategory,
    togglePantryHeading,
  } = useStore();
  const [input, setInput] = useState('');
  const [duplicate, setDuplicate] = useState(false);
  // While finding, every matching heading opens; folds made then last only
  // until the text changes, so the saved folds are left alone.
  const [findFolds, setFindFolds] = useState<string[]>([]);
  const finding = input.trim() !== '';
  const groups = groupPantryItems(pantryItems, shelfOverrides, input);

  const handleInput = (value: string) => {
    setInput(value);
    setDuplicate(false);
    setFindFolds([]);
  };

  const handleAdd = () => {
    const name = input.trim();
    if (!name) return;
    const normalizedName = normalizeIngredientName(name);
    // Checked against every item, not just the ones the find text shows.
    if (pantryItems.some((p) => p.normalizedName === normalizedName)) {
      setDuplicate(true);
      return;
    }
    addPantryItem({
      id: generateId(),
      name,
      normalizedName,
      category: categorize(name, categoryOverrides),
      createdAt: new Date().toISOString(),
    });
    handleInput('');
  };

  const handleCategoryChange = (id: string, category: ShoppingCategory) => {
    const item = pantryItems.find((p) => p.id === id);
    if (!item || item.category === category) return;
    updatePantryItem({ ...item, category });
    rememberCategory({
      itemName: item.name,
      ingredientKey: categoryKey(item.name),
      fromCategory: item.category,
      toCategory: category,
      source: 'pantry',
    });
  };

  const isOpen = (heading: string) =>
    !(finding ? findFolds : foldedPantryHeadings).includes(heading);

  const toggle = (heading: string) => {
    if (!finding) {
      togglePantryHeading(heading);
      return;
    }
    setFindFolds((f) => (f.includes(heading) ? f.filter((h) => h !== heading) : [...f, heading]));
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate(-1)}
          className="text-slate-400 hover:text-slate-600 transition-colors"
          aria-label="Go back"
        >
          <ArrowLeft size={20} />
        </button>
        <h2 className="text-xl font-bold text-slate-800">Store cupboard</h2>
      </div>

      <p className="text-sm text-slate-400">
        Ingredients you always have in stock. These are skipped when adding meals to your shopping list. Switch one off when you run out.
      </p>

      <PantryAddFilter value={input} onChange={handleInput} onAdd={handleAdd} duplicate={duplicate} />

      {pantryItems.length === 0 && !finding ? (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <Archive size={40} className="text-slate-200" />
          <div>
            <p className="text-base font-semibold text-slate-700">Nothing here yet</p>
            <p className="text-sm text-slate-400 mt-1">
              Add oils, spices, and staples you always have in stock.
            </p>
          </div>
        </div>
      ) : groups.length === 0 ? (
        <button
          type="button"
          onClick={handleAdd}
          className="self-start min-h-11 flex items-center gap-2 px-3 rounded-xl text-sm font-medium text-amber-700 bg-amber-soft active:bg-amber-100"
        >
          <Plus size={16} /> Add “{input.trim()}”
        </button>
      ) : (
        <div className="flex flex-col gap-3">
          {groups.map((group) => (
            <PantryCategorySection
              key={group.heading}
              heading={group.heading}
              items={group.items}
              open={isOpen(group.heading)}
              onToggle={() => toggle(group.heading)}
              onCategoryChange={handleCategoryChange}
              onRemove={removePantryItem}
            />
          ))}
        </div>
      )}
    </div>
  );
}
