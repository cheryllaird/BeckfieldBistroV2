import type { Dispatch, SetStateAction } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { Recipe } from '../../types';
import { IngredientList } from '../../components/recipe/IngredientList';

interface IngredientsTabProps {
  recipe: Recipe;
  servings: number;
  setServings: Dispatch<SetStateAction<number>>;
}

export function IngredientsTab({ recipe, servings, setServings }: IngredientsTabProps) {
  return (
    <div>
      {/* Serving adjuster */}
      <div className="flex items-center justify-between bg-amber-50 border border-amber-100 rounded-xl px-4 py-3 mb-4">
        <span className="text-sm font-medium text-slate-700">Adjust servings</span>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setServings((s) => Math.max(1, s - 1))}
            className="w-7 h-7 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50 shadow-sm"
            aria-label="Decrease servings"
          >
            <Minus size={13} />
          </button>
          <span className="text-base font-bold text-amber-700 w-6 text-center">
            {servings}
          </span>
          <button
            onClick={() => setServings((s) => s + 1)}
            className="w-7 h-7 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50 shadow-sm"
            aria-label="Increase servings"
          >
            <Plus size={13} />
          </button>
        </div>
      </div>

      <IngredientList
        ingredients={recipe.ingredients}
        ingredientSections={recipe.ingredientSections}
        baseServings={recipe.servings}
        servings={servings}
      />
    </div>
  );
}
