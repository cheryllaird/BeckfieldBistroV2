import type { Dispatch, SetStateAction } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Ingredient, IngredientSection } from '../../types';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';

const blankIngredient = (): Ingredient => ({ name: '', quantity: 0, unit: '', originalText: '' });

interface Props {
  sections: IngredientSection[];
  setSections: Dispatch<SetStateAction<IngredientSection[]>>;
}

/** Edits a recipe's ingredient sections: section titles plus name/qty/unit rows. */
export function IngredientSectionsEditor({ sections, setSections }: Props) {
  const addSection = () =>
    setSections((prev) => [...prev, { title: '', ingredients: [blankIngredient()] }]);

  const updateSectionTitle = (sIdx: number, title: string) =>
    setSections((prev) => prev.map((s, i) => (i === sIdx ? { ...s, title } : s)));

  const removeSection = (sIdx: number) =>
    setSections((prev) => prev.filter((_, i) => i !== sIdx));

  const addIngredient = (sIdx: number) =>
    setSections((prev) =>
      prev.map((s, i) => (i === sIdx ? { ...s, ingredients: [...s.ingredients, blankIngredient()] } : s))
    );

  const updateIngredient = (sIdx: number, iIdx: number, field: keyof Ingredient, value: string | number) =>
    setSections((prev) =>
      prev.map((s, si) =>
        si === sIdx
          ? { ...s, ingredients: s.ingredients.map((ing, ii) => (ii === iIdx ? { ...ing, [field]: value } : ing)) }
          : s
      )
    );

  const removeIngredient = (sIdx: number, iIdx: number) =>
    setSections((prev) =>
      prev.map((s, si) =>
        si === sIdx ? { ...s, ingredients: s.ingredients.filter((_, ii) => ii !== iIdx) } : s
      )
    );

  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-sm font-semibold text-slate-700 uppercase tracking-wide">Ingredients</h3>
      {sections.map((section, sIdx) => (
        <div key={sIdx} className="flex flex-col gap-2">
          {/* Section header row */}
          <div className="flex items-center gap-2">
            <Input
              placeholder={sections.length > 1 ? 'Section name, e.g. For the dressing' : 'Section name (optional)'}
              value={section.title}
              onChange={(e) => updateSectionTitle(sIdx, e.target.value)}
              className="flex-1 text-sm font-medium"
            />
            {sections.length > 1 && (
              <button
                onClick={() => removeSection(sIdx)}
                className="text-slate-300 hover:text-red-400 transition-colors shrink-0"
                aria-label="Remove section"
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>

          {/* Ingredients in this section */}
          <div className={sections.length > 1 ? 'pl-3 border-l-2 border-amber-100 flex flex-col gap-2' : 'flex flex-col gap-2'}>
            {section.ingredients.map((ing, iIdx) => (
              <div key={iIdx} className="flex gap-2 items-start">
                <div className="grid grid-cols-[1fr_70px_60px] gap-1.5 flex-1">
                  <Input
                    placeholder="Ingredient"
                    value={ing.name}
                    onChange={(e) => updateIngredient(sIdx, iIdx, 'name', e.target.value)}
                  />
                  <Input
                    placeholder="Qty"
                    type="number"
                    min={0}
                    step={0.1}
                    value={ing.quantity || ''}
                    onChange={(e) => updateIngredient(sIdx, iIdx, 'quantity', parseFloat(e.target.value) || 0)}
                  />
                  <Input
                    placeholder="Unit"
                    value={ing.unit}
                    onChange={(e) => updateIngredient(sIdx, iIdx, 'unit', e.target.value)}
                  />
                </div>
                <button
                  onClick={() => removeIngredient(sIdx, iIdx)}
                  className="mt-2 text-slate-300 hover:text-red-400 transition-colors shrink-0"
                  aria-label="Remove ingredient"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            <Button variant="ghost" size="sm" onClick={() => addIngredient(sIdx)}>
              <Plus size={13} /> Add ingredient
            </Button>
          </div>
        </div>
      ))}
      <Button variant="ghost" size="sm" onClick={addSection}>
        <Plus size={13} /> Add section
      </Button>
    </section>
  );
}
