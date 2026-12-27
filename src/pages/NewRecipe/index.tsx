import { useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams, useParams } from 'react-router-dom';
import { ArrowLeft, Upload, Link, Plus, Loader, Sparkles, WifiOff, X } from 'lucide-react';
import { useStore } from '../../store';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { generateId, sortSourcesByRecentUse } from '../../lib/utils';
import { NetworkError } from '../../lib/apiClient';
import { reportError } from '../../lib/errorReporting';
import { RecipeSaveRefusedError } from '../../lib/recipeSaveErrors';
import { editedFields } from '../../lib/recipeEdits';
import { extractRecipeFromImages, extractRecipeFromUrl, resizeImage, ORIGINAL_IMAGE_RESIZE, RecipeExtractionError, type ImageExtractionStage } from '../../lib/recipeExtraction';
import type { ImportMeta, Recipe } from '../../types';
import { RecipeForm } from './RecipeForm';
import { PhotoSource } from './PhotoSource';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { useImportTracking } from './useImportTracking';

type CaptureMode = 'url' | 'upload' | 'manual';
/** The tab an extraction error came from; it only shows on that tab. */
type ExtractError = { mode: 'url' | 'upload'; message: string } | null;

export function NewRecipePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { id: editId } = useParams<{ id: string }>();
  const { addRecipe, updateRecipe, knownSources, recipes, hasGeminiApiKey } = useStore();

  const suggestedSources = useMemo(
    () => sortSourcesByRecentUse(knownSources, recipes),
    [knownSources, recipes],
  );

  const existingRecipe = editId ? recipes.find((r) => r.id === editId) : undefined;
  const isEditMode = !!existingRecipe;

  const { isOnline } = useOnlineStatus();

  const prefillTitle = searchParams.get('title') ?? '';
  const [mode, setMode] = useState<CaptureMode>(prefillTitle || isEditMode ? 'manual' : 'upload');
  const [urlInput, setUrlInput] = useState('');
  const urlInputRef = useRef<HTMLInputElement>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [stage, setStage] = useState<ImageExtractionStage>('preparing');
  const [extractError, setExtractError] = useState<ExtractError>(null);
  const errorFor = (tab: 'url' | 'upload') => (extractError?.mode === tab ? extractError.message : '');
  const urlError = errorFor('url');
  const uploadError = errorFor('upload');

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const [draft, setDraft] = useState<Partial<Recipe>>(
    existingRecipe ?? {
      title: prefillTitle,
      source: '',
      servings: 4,
      prepTime: '',
      totalTime: '',
      ingredients: [],
      steps: [],
      coverImage: '',
    }
  );

  // Snapshot of the last successful extraction, kept to record on save how the
  // recipe was imported and what the user corrected. A new extraction replaces it.
  // extraPages: pages 2..N of a photo import, kept with the recipe (ADR 0026).
  const extractionRef = useRef<{ method: 'url' | 'photo'; extractionMethod?: string; draft: Partial<Recipe>; extraPages?: string[] } | null>(null);

  // Anonymous started/saved/abandoned counts. Editing isn't an import.
  const importTracking = useImportTracking(!editId, !editId && !!prefillTitle);

  const handleUrlExtract = async () => {
    if (!urlInput.trim()) return;
    importTracking.begin('url');
    setIsExtracting(true);
    setExtractError(null);
    try {
      const extracted = await extractRecipeFromUrl(urlInput.trim(), hasGeminiApiKey);
      const { extractionMethod, ...fields } = extracted;
      const next = { ...fields, sourceUrl: urlInput.trim() };
      extractionRef.current = { method: 'url', extractionMethod, draft: next };
      // Replaces the draft: a photo import tried first must not leave its page as this recipe's cover.
      setDraft(next);
      setMode('manual');
    } catch (err) {
      setExtractError({
        mode: 'url',
        message:
          err instanceof RecipeExtractionError || err instanceof NetworkError
            ? err.message
            : "Couldn't read a recipe from that link. Check it opens in your browser, or add the recipe manually.",
      });
    } finally {
      setIsExtracting(false);
    }
  };

  // Reads the picked pages, in order, as one recipe. Page 1 becomes the cover
  // and the kept original; pages 2..N are kept with the recipe too (ADR 0026).
  const handlePhotoExtract = async (pages: string[]) => {
    const [firstPage, ...laterPages] = pages;
    importTracking.begin('photo');
    setStage('preparing');
    setIsExtracting(true);
    setExtractError(null);
    const startedAt = performance.now();
    try {
      const [extracted, resizedDataUrl, originalDataUrl, extraPages] = await Promise.all([
        extractRecipeFromImages(pages, hasGeminiApiKey, setStage),
        resizeImage(firstPage),
        // Kept so the source photo stays reachable even after the cover is
        // swapped for a nicer picture of the finished dish.
        resizeImage(firstPage, ORIGINAL_IMAGE_RESIZE),
        Promise.all(laterPages.map((page) => resizeImage(page, ORIGINAL_IMAGE_RESIZE))),
      ]);
      const { extractionMethod, ...fields } = extracted;
      extractionRef.current = { method: 'photo', extractionMethod, draft: fields, extraPages };
      setDraft({ ...fields, coverImage: resizedDataUrl, originalImage: originalDataUrl });
      console.debug(`extract timing: total=${Math.round(performance.now() - startedAt)}ms (read tapped to draft set)`);
      setMode('manual');
    } catch (err) {
      setExtractError({
        mode: 'upload',
        message:
          err instanceof RecipeExtractionError || err instanceof NetworkError
            ? err.message
            : "Couldn't read a recipe from that photo. Check your API key in Settings, or try a clearer photo.",
      });
    } finally {
      setIsExtracting(false);
    }
  };

  const handleSave = async (recipe: Omit<Recipe, 'id' | 'createdAt' | 'updatedAt' | 'userId'>) => {
    setIsSaving(true);
    setSaveError('');
    try {
      const now = new Date().toISOString();
      if (isEditMode && existingRecipe) {
        await updateRecipe({ ...existingRecipe, ...recipe, updatedAt: now });
        navigate(`/recipes/${existingRecipe.id}`);
      } else {
        const snap = extractionRef.current;
        const importMeta: ImportMeta = snap
          ? {
              method: snap.method,
              ...(snap.extractionMethod ? { extractionMethod: snap.extractionMethod } : {}),
              editedBeforeSave: editedFields(snap.draft, recipe),
            }
          : { method: 'manual' };
        await addRecipe({ ...recipe, importMeta, id: generateId(), createdAt: now, updatedAt: now }, snap?.extraPages);
        importTracking.saved(importMeta.method);
        navigate('/recipes');
      }
    } catch (err) {
      const refused = err instanceof RecipeSaveRefusedError ? err : null;
      if (refused?.kept || (err instanceof Error && err.message === 'SAVE_TIMEOUT')) {
        // Queued offline, or kept on this device after a Firestore crash and sent
        // once the app has restarted (ADR 0027): it will save, so it counts as saved.
        if (!isEditMode) importTracking.saved(extractionRef.current?.method ?? 'manual');
        navigate(isEditMode && existingRecipe ? `/recipes/${existingRecipe.id}` : '/recipes');
      } else {
        console.error('Failed to save recipe:', err);
        const code = (err as { code?: string })?.code;
        // A Firestore error's message can name recipe fields: send only its code.
        void reportError(code ? new Error(`recipe save failed: ${code}`) : err, 'newRecipe.save');
        setSaveError(
          refused
            ? 'Recipe not saved: the app needs to restart. Close and reopen it, then try again.'
            : code === 'permission-denied'
            ? 'Your session has expired. Please sign in again to save recipes.'
            : code === 'invalid-argument' || code === 'resource-exhausted'
            ? 'This recipe is too large to save (likely the photo). Try a smaller image.'
            : "Recipe not saved. Try again in a moment."
        );
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 animate-in">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate(-1)}
          className="text-slate-500 hover:text-slate-800 transition-colors"
          aria-label="Go back"
        >
          <ArrowLeft size={20} />
        </button>
        <h2 className="text-xl font-bold text-slate-800">
          {isEditMode ? 'Edit recipe' : prefillTitle ? 'Digitise recipe' : 'Add recipe'}
        </h2>
      </div>

      {/* Capture mode selector (not shown if prefill from planner or in edit mode) */}
      {!prefillTitle && !isEditMode && (
        <div className="flex bg-slate-100 rounded-xl p-1 gap-0">
          {[
            { key: 'url', label: 'URL', icon: Link, requiresOnline: true },
            { key: 'upload', label: 'Photo', icon: Upload, requiresOnline: true },
            { key: 'manual', label: 'Manual', icon: Plus, requiresOnline: false },
          ].map(({ key, label, icon: Icon, requiresOnline }) => {
            const disabled = requiresOnline && !isOnline;
            return (
              <button
                key={key}
                onClick={() => {
                  if (disabled) return;
                  setMode(key as CaptureMode);
                  // The manual form with an extracted draft is still that import.
                  if (key === 'manual' && !extractionRef.current) importTracking.begin('manual');
                }}
                disabled={disabled}
                aria-disabled={disabled}
                title={disabled ? 'Requires internet connection' : undefined}
                className={[
                  'flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-lg transition-all duration-150',
                  disabled
                    ? 'text-slate-300 cursor-not-allowed'
                    : mode === key
                    ? 'bg-white text-slate-800 shadow-sm'
                    : 'text-slate-500 hover:text-slate-700',
                ].join(' ')}
              >
                <Icon size={13} />
                {label}
              </button>
            );
          })}
        </div>
      )}

      {(mode === 'url' || mode === 'upload') && !hasGeminiApiKey && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-soft px-4 py-3 text-sm text-amber-800">
          <span>Add your Gemini API key to extract recipes.</span>
          <Button size="sm" variant="secondary" onClick={() => navigate('/settings')}>
            Settings
          </Button>
        </div>
      )}

      {/* URL mode */}
      {mode === 'url' && hasGeminiApiKey && (
        <div className="flex flex-col gap-3 animate-in">
          {!isOnline && (
            <div className="flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-500">
              <WifiOff size={15} className="shrink-0" />
              Recipe extraction requires an internet connection. Switch to Manual to add a recipe offline.
            </div>
          )}
          <Input
            label="Recipe URL"
            placeholder="https://cooking.nytimes.com/recipes/…"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            type="url"
            disabled={!isOnline}
            inputRef={urlInputRef}
            trailing={
              urlInput && !isExtracting ? (
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput('');
                    if (urlError) setExtractError(null);
                    urlInputRef.current?.focus();
                  }}
                  className="w-10 h-10 flex items-center justify-center text-slate-400 hover:text-slate-600 transition-colors"
                  aria-label="Clear URL"
                >
                  <X size={15} />
                </button>
              ) : undefined
            }
          />
          {urlError && <p className="text-xs text-red-500">{urlError}</p>}
          <Button fullWidth onClick={handleUrlExtract} disabled={isExtracting || !urlInput.trim() || !isOnline}>
            {isExtracting ? (
              <>
                <Loader size={14} className="animate-spin" /> Creating recipe…
              </>
            ) : (
              <>
                <Sparkles size={14} /> Create recipe
              </>
            )}
          </Button>
        </div>
      )}

      {/* Photo mode */}
      {mode === 'upload' && hasGeminiApiKey && (
        <PhotoSource
          isOnline={isOnline}
          isExtracting={isExtracting}
          stage={stage}
          error={uploadError}
          onPageAdded={() => importTracking.begin('photo')}
          onPagesChanged={() => {
            if (uploadError) setExtractError(null);
          }}
          onExtract={handlePhotoExtract}
        />
      )}

      {/* Form (manual / after extraction) */}
      {mode === 'manual' && (
        <>
          <RecipeForm
            initial={draft}
            knownSources={suggestedSources}
            onSave={handleSave}
            onCancel={() => navigate(-1)}
            isSaving={isSaving}
            saveError={saveError}
          />
        </>
      )}

    </div>
  );
}
