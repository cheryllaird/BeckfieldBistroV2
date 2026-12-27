import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Clock, Users } from 'lucide-react';
import { useSwipeNavigate } from '../../hooks/useSwipeNavigate';
import type { PublicRecipe } from '../../types';
import { IngredientsTab } from './IngredientsTab';
import { MethodSteps } from './MethodSteps';

type Tab = 'ingredients' | 'method';
const TABS: Tab[] = ['ingredients', 'method'];

interface Props {
  recipe: PublicRecipe;
  servings: number;
  setServings: Dispatch<SetStateAction<number>>;
}

/** Servings and times, then the Ingredients and Method tabs. Shared by the recipe page and public links. */
export function RecipeTabs({ recipe, servings, setServings }: Props) {
  const [tab, setTab] = useState<Tab>('ingredients');
  const tabIndex = TABS.indexOf(tab);
  const tabBodyRef = useRef<HTMLDivElement>(null);

  const swipe = useSwipeNavigate({
    contentRef: tabBodyRef,
    canGoNext: tabIndex < TABS.length - 1,
    canGoPrev: tabIndex > 0,
    onNext: () => setTab(TABS[tabIndex + 1]),
    onPrev: () => setTab(TABS[tabIndex - 1]),
  });

  return (
    <>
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

      <div className="flex bg-slate-100 rounded-xl p-1 mb-4">
        {TABS.map((t) => (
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
          long ones still grow the page rather than being clipped. No per-panel
          fade: the horizontal slide is the tab transition, the same as every
          other swipeable surface. */}
      <div className="flex-1 flex flex-col overflow-hidden" {...swipe}>
        <div ref={tabBodyRef} className="flex-1 flex flex-col">
          {tab === 'ingredients' && (
            <IngredientsTab recipe={recipe} servings={servings} setServings={setServings} />
          )}
          {tab === 'method' && <MethodSteps steps={recipe.steps} />}
        </div>
      </div>
    </>
  );
}
