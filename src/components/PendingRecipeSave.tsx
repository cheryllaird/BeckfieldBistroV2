import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import { scopeOf, useStore } from '../store';
import { needsTermsAcceptance } from '../lib/legal';
import { clearPendingSave, getPendingSave } from '../lib/pendingSave';
import { fetchPublicRecipe } from '../lib/publicRecipe';
import { Button } from './ui/Button';

type State =
  | { kind: 'idle' | 'saving' | 'retry' | 'gone' | 'failed' }
  | { kind: 'saved'; id: string; title: string; bistro: string; alreadyThere: boolean };

/**
 * Whether the user is far enough in to receive a recipe: Terms accepted, their
 * library at its final home, and the bistro they open with is the one showing.
 */
const useReady = () =>
  useStore((s) => {
    const scope = scopeOf(s);
    return (
      !!scope &&
      !!s.bistros[scope] &&
      s.bistroMigrated &&
      s.termsAcceptedVersion !== undefined &&
      !needsTermsAcceptance(s.termsAcceptedVersion) &&
      (!s.defaultBistroId || s.defaultBistroId === scope)
    );
  });

/** Adds the recipe a visitor chose to save from a public link, once they're signed in (ADR 0028). */
export function PendingRecipeSave() {
  const ready = useReady();
  const savePublicRecipe = useStore((s) => s.savePublicRecipe);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // Where the user is when the save finishes, which can be some time after it started.
  const pathRef = useRef(pathname);
  useEffect(() => { pathRef.current = pathname; }, [pathname]);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const running = useRef(false);

  const save = useCallback(async () => {
    const pending = getPendingSave();
    if (!pending || running.current) return;
    running.current = true;
    setState({ kind: 'saving' });
    try {
      const result = await fetchPublicRecipe(pending.token);
      if (result.status === 'offline' || result.status === 'error') {
        setState({ kind: 'retry' });
        return;
      }
      if (result.status === 'not-found') {
        clearPendingSave();
        setState({ kind: 'gone' });
        return;
      }
      clearPendingSave();
      const { id, bistro, alreadyThere } = await savePublicRecipe(result.recipe);
      setState({ kind: 'saved', id, title: result.recipe.title, bistro, alreadyThere });
      // Only from the library, where they land: anywhere else they may have started a recipe, unsaved.
      if (pathRef.current === '/recipes' || pathRef.current === '/') navigate(`/recipes/${id}`);
    } catch {
      setState({ kind: 'failed' });
    } finally {
      running.current = false;
    }
  }, [navigate, savePublicRecipe]);

  useEffect(() => {
    if (ready) void save();
  }, [ready, save]);

  if (state.kind === 'idle') return null;

  const dismiss = () => {
    clearPendingSave();
    setState({ kind: 'idle' });
  };

  return (
    <div className="max-w-md mx-auto w-full p-4">
      <div role="status" className="flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-xl p-3">
        <p className="flex-1 text-sm text-slate-700">
          {state.kind === 'saving' && 'Adding the shared recipe…'}
          {state.kind === 'retry' && "Couldn't add the shared recipe. Check your connection and try again."}
          {state.kind === 'gone' && "That recipe is no longer being shared, so it wasn't added."}
          {state.kind === 'failed' && "The shared recipe wasn't saved. Open the link and try again."}
          {state.kind === 'saved' && (
            <>
              <strong>{state.title}</strong> {state.alreadyThere ? 'is already in' : 'was added to'}{' '}
              <strong>{state.bistro}</strong>.
            </>
          )}
        </p>
        {state.kind === 'retry' && <Button size="sm" onClick={save}>Try again</Button>}
        {state.kind === 'saved' && pathname !== `/recipes/${state.id}` && (
          <Button size="sm" onClick={() => navigate(`/recipes/${state.id}`)}>View</Button>
        )}
        {state.kind !== 'saving' && (
          <button onClick={dismiss} className="text-slate-400 hover:text-slate-600" aria-label="Dismiss">
            <X size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
