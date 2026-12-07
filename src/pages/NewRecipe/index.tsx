import { useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams, useParams } from 'react-router-dom';
import { ArrowLeft, Camera, Upload, Link, Plus, Loader, WifiOff, X } from 'lucide-react';
import { useStore } from '../../store';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { generateId, sortSourcesByRecentUse } from '../../lib/utils';
import { NetworkError } from '../../lib/apiClient';
import { editedFields } from '../../lib/recipeEdits';
import { extractRecipeFromImage, extractRecipeFromUrl, resizeImage, ORIGINAL_IMAGE_RESIZE, RecipeExtractionError, type ImageExtractionStage } from '../../lib/recipeExtraction';
import type { ImportMeta, Recipe } from '../../types';
import { RecipeForm } from './RecipeForm';
import { ExtractionProgress } from './ExtractionProgress';
import { ImageCropper } from '../../components/ImageCropper';
import { CameraCapture } from '../../components/CameraCapture';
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

  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const [showCamera, setShowCamera] = useState(false);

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
  const extractionRef = useRef<{ method: 'url' | 'photo'; extractionMethod?: string; draft: Partial<Recipe> } | null>(null);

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
      setDraft((prev) => ({ ...prev, ...next }));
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

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const reader = new FileReader();
    reader.onload = () => setCropSrc(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleCropConfirm = async (croppedDataUrl: string) => {
    setCropSrc(null);
    importTracking.begin('photo');
    setStage('preparing');
    setIsExtracting(true);
    setExtractError(null);
    const startedAt = performance.now();
    try {
      const [extracted, resizedDataUrl, originalDataUrl] = await Promise.all([
        extractRecipeFromImage(croppedDataUrl, hasGeminiApiKey, setStage),
        resizeImage(croppedDataUrl),
        // Kept so the source photo stays reachable even after the cover is
        // swapped for a nicer picture of the finished dish.
        resizeImage(croppedDataUrl, ORIGINAL_IMAGE_RESIZE),
      ]);
      const { extractionMethod, ...fields } = extracted;
      extractionRef.current = { method: 'photo', extractionMethod, draft: fields };
      setDraft({ ...fields, coverImage: resizedDataUrl, originalImage: originalDataUrl });
      console.debug(`extract timing: total=${Math.round(performance.now() - startedAt)}ms (crop confirmed to draft set)`);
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
        await addRecipe({ ...recipe, importMeta, id: generateId(), createdAt: now, updatedAt: now });
        importTracking.saved(importMeta.method);
        navigate('/recipes');
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'SAVE_TIMEOUT') {
        // Queued offline: it will save, so it counts as saved.
        if (!isEditMode) importTracking.saved(extractionRef.current?.method ?? 'manual');
        navigate(isEditMode && existingRecipe ? `/recipes/${existingRecipe.id}` : '/recipes');
      } else {
        console.error('Failed to save recipe:', err);
        const code = (err as { code?: string })?.code;
        setSaveError(
          code === 'permission-denied'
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
                <Loader size={14} className="animate-spin" /> Extracting…
              </>
            ) : (
              <>
                <Link size={14} /> Extract recipe
              </>
            )}
          </Button>
        </div>
      )}

      {/* Upload mode */}
      {mode === 'upload' && hasGeminiApiKey && (
        <div className="flex flex-col gap-3 animate-in">
          {!isOnline && (
            <div className="flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-500">
              <WifiOff size={15} className="shrink-0" />
              Photo extraction requires an internet connection. Switch to Manual to add a recipe offline.
            </div>
          )}
          {isOnline && showCamera && (
            <CameraCapture
              onCapture={(dataUrl) => {
                setShowCamera(false);
                setCropSrc(dataUrl);
              }}
              onCancel={() => setShowCamera(false)}
            />
          )}
          {isOnline && (cropSrc ? (
            <ImageCropper
              src={cropSrc}
              onConfirm={handleCropConfirm}
              onCancel={() => setCropSrc(null)}
            />
          ) : (
            <div className={[
              'flex flex-col items-center gap-4 border-2 border-dashed rounded-2xl p-8',
              isExtracting
                ? 'border-amber-300 bg-amber-50'
                : 'border-slate-200',
            ].join(' ')}>
              {isExtracting ? (
                <ExtractionProgress stage={stage} />
              ) : (
                <>
                  <Camera size={32} className="text-slate-400" />
                  <div className="text-center">
                    <p className="text-sm font-medium text-slate-700">Add a recipe photo</p>
                    <p className="text-xs text-slate-400 mt-0.5">We'll fill in the ingredients and method</p>
                  </div>
                  <div className="flex gap-2 w-full">
                    <button
                      type="button"
                      className="flex-1 flex items-center justify-center gap-1.5 py-2.5 text-sm font-medium bg-amber-50 hover:bg-amber-100 text-amber-700 rounded-xl border border-amber-200 transition-colors"
                      onClick={() => setShowCamera(true)}
                    >
                      <Camera size={14} /> Take photo
                    </button>
                    <label className="flex-1 flex items-center justify-center gap-1.5 py-2.5 text-sm font-medium bg-slate-50 hover:bg-slate-100 text-slate-600 rounded-xl border border-slate-200 transition-colors cursor-pointer">
                      <Upload size={14} /> From gallery
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleFileUpload}
                      />
                    </label>
                  </div>
                </>
              )}
            </div>
          ))}
          {uploadError && <p className="text-xs text-red-500">{uploadError}</p>}
        </div>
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
          />
          {saveError && <p className="text-xs text-red-500">{saveError}</p>}
        </>
      )}

    </div>
  );
}
