import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Clock, Users, CalendarPlus } from 'lucide-react';
import { useStore } from '../../store';
import { safePageCount } from '../../lib/recipePages';
import { useSwipeNavigate } from '../../hooks/useSwipeNavigate';
import { Button } from '../../components/ui/Button';
import { FloatingActions, FloatingPill } from '../../components/ui/FloatingActions';
import { PlanDateModal } from './PlanDateModal';
import { ShareModal } from './ShareModal';
import { ImageViewerModal, type ViewerPage } from './ImageViewerModal';
import { IngredientsTab } from './IngredientsTab';
import { MethodSteps } from '../../components/recipe/MethodSteps';
import { RecipeHero } from './RecipeHero';

type Tab = 'ingredients' | 'method';

export function RecipeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { recipes, deleteRecipe, recipePages, loadRecipePages } = useStore();

  const recipe = recipes.find((r) => r.id === id);
  const [tab, setTab] = useState<Tab>('ingredients');
  const [servings, setServings] = useState(recipe?.servings ?? 2);
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [viewingOriginal, setViewingOriginal] = useState(false);
  const pageCount = safePageCount(recipe?.pageCount);

  // Fetch a multi-page import's other pages as soon as the recipe opens, so
  // they're in the local cache for offline use and ready when the viewer opens.
  useEffect(() => {
    if (id && pageCount > 1) loadRecipePages(id).catch(() => {});
  }, [id, pageCount, loadRecipePages]);

  const tabs: Tab[] = ['ingredients', 'method'];
  const tabIndex = tabs.indexOf(tab);
  const tabBodyRef = useRef<HTMLDivElement>(null);

  const swipe = useSwipeNavigate({
    contentRef: tabBodyRef,
    canGoNext: tabIndex < tabs.length - 1,
    canGoPrev: tabIndex > 0,
    onNext: () => setTab(tabs[tabIndex + 1]),
    onPrev: () => setTab(tabs[tabIndex - 1]),
  });

  if (!recipe) {
    return (
      <div className="flex flex-col items-center gap-4 py-20 text-center">
        <p className="text-slate-500">Recipe not found.</p>
        <Button variant="ghost" onClick={() => navigate('/recipes')}>
          <ArrowLeft size={15} /> Back to library
        </Button>
      </div>
    );
  }

  const handleDelete = () => {
    if (confirm(`Delete "${recipe.title}"? This cannot be undone.`)) {
      deleteRecipe(recipe.id);
      navigate('/recipes');
    }
  };

  return (
    // pb-8 on top of <main>'s pb-28 lets the last content scroll clear of the Plan this meal pill.
    <div className="flex-1 flex flex-col gap-0 pb-8 animate-in">
      <RecipeHero
        recipe={recipe}
        onEdit={() => navigate(`/recipes/${recipe.id}/edit`)}
        onViewOriginal={() => {
          setViewingOriginal(true);
          // Retries any page that couldn't be had earlier (e.g. opened offline).
          if (pageCount > 1) loadRecipePages(recipe.id).catch(() => {});
        }}
        onShare={() => setShareModalOpen(true)}
        onDelete={handleDelete}
      />

      {/* Meta info */}
      <div className="flex items-center gap-3 flex-wrap mb-4">
        <span className="inline-flex items-center gap-1 text-sm text-slate-600">
          <Users size={11} /> {recipe.servings} servings
        </span>
        {recipe.prepTime && (
          <span className="inline-flex items-center gap-1 text-sm text-slate-600">
            <Clock size={11} /> Prep: {recipe.prepTime}
          </span>
        )}
        {recipe.totalTime && (
          <span className="inline-flex items-center gap-1 text-sm text-slate-600">
            <Clock size={11} /> {recipe.totalTime}
          </span>
        )}
      </div>

      {/* Tabs */}
      <div className="flex bg-slate-100 rounded-xl p-1 mb-4">
        {tabs.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={[
              'flex-1 py-2 text-sm font-medium rounded-lg transition-all duration-150 capitalize',
              tab === t
                ? 'bg-white text-slate-800 shadow-sm'
                : 'text-slate-500 hover:text-slate-700',
            ].join(' ')}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Swipeable tab content — swipe left/right to switch tabs. flex-1 so
          the gesture target fills the screen on short recipes; no min-h-0, so
          long ones still grow the page rather than being clipped. */}
      <div className="flex-1 flex flex-col overflow-hidden" {...swipe}>
      <div ref={tabBodyRef} className="flex-1 flex flex-col">
      {/* No per-panel fade: the horizontal slide is the tab transition, the
          same as every other swipeable surface. */}
      {tab === 'ingredients' && (
        <IngredientsTab recipe={recipe} servings={servings} setServings={setServings} />
      )}

      {tab === 'method' && <MethodSteps steps={recipe.steps} />}
      </div>
      </div>

      {/* Back button */}
      <div className="mt-8">
        <Button variant="ghost" fullWidth onClick={() => navigate('/recipes')}>
          <ArrowLeft size={15} /> Back to library
        </Button>
      </div>

      {!planModalOpen && !shareModalOpen && !viewingOriginal && (
        <FloatingActions>
          <FloatingPill onClick={() => setPlanModalOpen(true)}>
            <CalendarPlus size={18} strokeWidth={2.5} aria-hidden />
            Plan this meal
          </FloatingPill>
        </FloatingActions>
      )}

      {planModalOpen && (
        <PlanDateModal
          recipe={recipe}
          addedFrom="recipe-detail"
          servings={servings}
          onClose={() => setPlanModalOpen(false)}
        />
      )}

      {shareModalOpen && (
        <ShareModal
          recipe={recipe}
          onClose={() => setShareModalOpen(false)}
        />
      )}

      {viewingOriginal && recipe.originalImage && (
        <ImageViewerModal
          pages={originalPages(recipe.originalImage, pageCount, recipePages[recipe.id])}
          title="Original image"
          onClose={() => setViewingOriginal(false)}
        />
      )}
    </div>
  );
}

/** Page 1 (the recipe's originalImage), then pages 2..N: undefined while still loading. */
function originalPages(first: string, pageCount: number, loaded: (string | null)[] | undefined): ViewerPage[] {
  const rest = Array.from({ length: pageCount - 1 }, (_, i) => (loaded ? loaded[i] ?? null : undefined));
  return [first, ...rest];
}
