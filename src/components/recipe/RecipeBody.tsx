import type { PublicRecipe } from '../../types';
import { IngredientList } from './IngredientList';
import { MethodSteps } from './MethodSteps';

/** Ingredients then method, one after the other, as a read-only page shows them. */
export function RecipeBody({ recipe }: { recipe: PublicRecipe }) {
  return (
    <div className="flex flex-col gap-6">
      <section>
        <h2 className="text-base font-semibold text-slate-800 mb-2">Ingredients</h2>
        <IngredientList
          ingredients={recipe.ingredients}
          ingredientSections={recipe.ingredientSections}
          baseServings={recipe.servings}
          servings={recipe.servings}
        />
      </section>
      <section>
        <h2 className="text-base font-semibold text-slate-800 mb-3">Method</h2>
        <MethodSteps steps={recipe.steps} />
      </section>
    </div>
  );
}
