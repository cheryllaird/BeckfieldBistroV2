import { useState } from 'react';
import { Loader } from 'lucide-react';
import type { Recipe, IngredientSection } from '../../types';
import { FloatingActions, FloatingPill } from '../../components/ui/FloatingActions';
import { Input } from '../../components/ui/Input';
import { SourceInput } from './SourceInput';
import { CoverImagePicker } from './CoverImagePicker';
import { IngredientSectionsEditor } from './IngredientSectionsEditor';
import { MethodStepsEditor } from './MethodStepsEditor';

/**
 * Tidies a hand-typed recipe link. Accepts a bare host ("bbcgoodfood.com/x")
 * and assumes https. Returns '' when blank, or null when it isn't a usable URL.
 */
function normaliseUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withProtocol);
    return url.hostname.includes('.') ? url.toString() : null;
  } catch {
    return null;
  }
}

interface Props {
  initial: Partial<Recipe>;
  knownSources: string[];
  onSave: (recipe: Omit<Recipe, 'id' | 'createdAt' | 'updatedAt' | 'userId'>) => void;
  onCancel: () => void;
  isSaving?: boolean;
  /** Shown just above the floating Save button, where the user is looking. */
  saveError?: string;
}

export function RecipeForm({ initial, knownSources, onSave, onCancel, isSaving, saveError }: Props) {
  const [title, setTitle] = useState(initial.title ?? '');
  const [source, setSource] = useState(initial.source ?? '');
  const [sourceUrl, setSourceUrl] = useState(initial.sourceUrl ?? '');
  const [servings, setServings] = useState(initial.servings ?? 4);
  const [prepTime, setPrepTime] = useState(initial.prepTime ?? '');
  const [totalTime, setTotalTime] = useState(initial.totalTime ?? '');
  const [coverImage, setCoverImage] = useState(initial.coverImage ?? '');
  const [sections, setSections] = useState<IngredientSection[]>(() => {
    if (initial.ingredientSections?.length) return initial.ingredientSections;
    if (initial.ingredients?.length) return [{ title: '', ingredients: initial.ingredients }];
    return [{ title: '', ingredients: [{ name: '', quantity: 0, unit: '', originalText: '' }] }];
  });
  const [steps, setSteps] = useState<string[]>(
    initial.steps?.length ? initial.steps : ['']
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const validate = () => {
    const e: Record<string, string> = {};
    if (!title.trim()) e.title = 'Title is required';
    if (servings < 1) e.servings = 'Servings must be at least 1';
    if (normaliseUrl(sourceUrl) === null) e.sourceUrl = 'Enter a valid link, e.g. bbcgoodfood.com/recipe';
    return e;
  };

  const handleSave = () => {
    const errs = validate();
    if (Object.keys(errs).length) { setErrors(errs); return; }
    const filledSections = sections
      .map((s) => ({
        title: s.title.trim(),
        ingredients: s.ingredients
          .filter((i) => i.name.trim())
          .map((i) => ({
            ...i,
            originalText: i.originalText.trim() || `${i.quantity}${i.unit} ${i.name}`.trim(),
          })),
      }))
      .filter((s) => s.ingredients.length > 0);
    const flatIngredients = filledSections.flatMap((s) => s.ingredients);
    const cover = coverImage.trim();
    const coverChanged = cover !== (initial.coverImage ?? '').trim();
    onSave({
      title: title.trim(),
      source: source.trim() || 'Unknown',
      servings,
      prepTime: prepTime.trim(),
      totalTime: totalTime.trim(),
      coverImage: cover || undefined,
      originalImage: initial.originalImage,
      coverReplaced: (cover && (coverChanged || initial.coverReplaced)) ? true : undefined,
      sourceUrl: normaliseUrl(sourceUrl) || undefined,
      ingredientSections: filledSections,
      ingredients: flatIngredients,
      steps: steps.filter((s) => s.trim()),
    });
  };

  return (
    // pb-8 on top of <main>'s pb-28 lets the last field scroll clear of the floating Cancel/Save.
    <div className="flex flex-col gap-5 pb-8">
      {/* Basic info */}
      <section className="flex flex-col gap-3">
        <Input
          label="Recipe title *"
          placeholder="e.g. Spaghetti Carbonara"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          error={errors.title}
        />

        {/* Source with suggestions */}
        <SourceInput value={source} onChange={setSource} suggestions={knownSources} />

        {/* Optional link to go with the source — e.g. a book plus its listing */}
        <Input
          label="Source link"
          type="url"
          inputMode="url"
          placeholder="https://cooking.nytimes.com/recipes/…"
          value={sourceUrl}
          onChange={(e) => setSourceUrl(e.target.value)}
          error={errors.sourceUrl}
          hint="Optional — the source name links here when set"
        />

        <div className="grid grid-cols-3 gap-3">
          <Input
            label="Servings *"
            type="number"
            min={1}
            value={servings}
            onChange={(e) => setServings(Number(e.target.value))}
            error={errors.servings}
          />
          <Input
            label="Prep time"
            type="text"
            placeholder="e.g. 15 mins"
            value={prepTime}
            onChange={(e) => setPrepTime(e.target.value)}
          />
          <Input
            label="Total time"
            type="text"
            placeholder="e.g. 45 mins"
            value={totalTime}
            onChange={(e) => setTotalTime(e.target.value)}
          />
        </div>

        <CoverImagePicker value={coverImage} onChange={setCoverImage} />
      </section>

      <IngredientSectionsEditor sections={sections} setSections={setSections} />

      <MethodStepsEditor steps={steps} setSteps={setSteps} />

      {/* Actions float above the bottom nav, in the same place as the Library's Add recipe pill. */}
      <FloatingActions
        above={saveError ? <p role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-2 text-xs text-red-600 shadow-lg">{saveError}</p> : undefined}
      >
        <FloatingPill variant="secondary" className="flex-1" onClick={onCancel} disabled={isSaving}>
          Cancel
        </FloatingPill>
        <FloatingPill className="flex-1" onClick={handleSave} disabled={isSaving}>
          {isSaving ? (
            <><Loader size={16} className="animate-spin" aria-hidden /> Saving…</>
          ) : (
            'Save recipe'
          )}
        </FloatingPill>
      </FloatingActions>
    </div>
  );
}
