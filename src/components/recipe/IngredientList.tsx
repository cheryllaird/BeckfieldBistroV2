import type { Ingredient, IngredientSection } from '../../types';
import { scaleIngredient } from '../../lib/utils';
import { formatQuantity } from '../../lib/ingredients';

interface Props {
  ingredients: Ingredient[];
  ingredientSections?: IngredientSection[];
  /** The servings the recipe was written for. */
  baseServings: number;
  /** The servings to show quantities for. */
  servings: number;
}

/** A recipe's ingredients, by section, scaled to `servings`. Shared by the recipe page and public links. */
export function IngredientList({ ingredients, ingredientSections, baseServings, servings }: Props) {
  const sections = ingredientSections?.length ? ingredientSections : [{ title: '', ingredients }];

  return (
    <div className="flex flex-col gap-4">
      {sections.map((section, sIdx) => (
        <div key={sIdx}>
          {section.title && (
            <h4 className="text-xs font-semibold text-amber-700 uppercase tracking-wide mb-1">
              {section.title}
            </h4>
          )}
          <ul className="flex flex-col divide-y divide-slate-100">
            {section.ingredients.map((ing, index) => {
              const scaled = baseServings > 0 ? scaleIngredient(ing, baseServings, servings) : ing;
              return (
                <li key={index} className="flex items-baseline justify-between py-2.5">
                  <span className="text-sm text-slate-700">{scaled.name}</span>
                  <span className="text-sm font-medium text-slate-900 ml-4 shrink-0">
                    {scaled.quantity > 0 ? formatQuantity(scaled.quantity) : ''}{' '}
                    {scaled.unit}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
