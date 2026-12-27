import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookmarkPlus, WifiOff } from 'lucide-react';
import { fetchPublicRecipe, type PublicRecipeResult } from '../../lib/publicRecipe';
import { setPendingSave } from '../../lib/pendingSave';
import { isInAppBrowser } from '../../lib/inAppBrowser';
import { hadSession } from '../../lib/sessionHint';
import { RecipeCover } from '../../components/recipe/RecipeCover';
import { RecipeTabs } from '../../components/recipe/RecipeTabs';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { FloatingActions, FloatingPill } from '../../components/ui/FloatingActions';
import type { PublicRecipe } from '../../types';
import { PublicFooter } from './PublicFooter';
import { OpenInBrowserModal } from './OpenInBrowserModal';

// /r/<token>: a recipe someone shared by public link (ADR 0028). Rendered
// before any sign-in gate (see App.tsx) and must never call Firebase or the
// store, nor import anything that does: the only request is the plain GET in
// lib/publicRecipe. The recipe looks as it does in the app, built from the same
// components.

function useNoIndex(title: string) {
  useEffect(() => {
    document.title = title;
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
      document.title = 'Beckfield Bistro';
    };
  }, [title]);
}

function Message({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <div className="text-sm text-slate-600 max-w-xs">{children}</div>
      {onRetry && <Button variant="secondary" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

function JoinCard() {
  return (
    <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-5 flex flex-col items-center gap-3 text-center">
      <p className="text-sm text-slate-600">
        Save recipes from photos and websites, plan meals and make shopping lists with Beckfield Bistro.
      </p>
      <a
        href="/"
        className="inline-flex items-center justify-center min-h-11 px-5 rounded-[20px] bg-amber-500 text-slate-900 text-sm font-semibold hover:bg-amber-400"
      >
        Join Beckfield Bistro
      </a>
    </div>
  );
}

function RecipeView({ recipe, token }: { recipe: PublicRecipe; token: string }) {
  const navigate = useNavigate();
  const [servings, setServings] = useState(recipe.servings || 1);
  // Only picks the wording: the app itself checks who is signed in.
  const [member] = useState(hadSession);

  const [mustLeaveApp, setMustLeaveApp] = useState(false);

  const signIn = () => {
    setPendingSave({ token, title: recipe.title });
    navigate('/');
  };
  // Stop here rather than on the sign-in page: "Open in browser" keeps this page's address.
  const save = () => (!member && isInAppBrowser() ? setMustLeaveApp(true) : signIn());

  return (
    <article className="flex-1 flex flex-col">
      <RecipeCover recipe={recipe} noReferrer />
      {/* Above the recipe: at the end, the floating Save button covers it on a short one. */}
      {!member && (
        <p className="mb-5 rounded-2xl bg-white border border-slate-100 shadow-sm px-4 py-3 text-sm text-slate-600 text-center">
          Join free to save this recipe, plan meals and make shopping lists.
        </p>
      )}
      <RecipeTabs recipe={recipe} servings={servings} setServings={setServings} />
      <FloatingActions aboveNav={false}>
        <FloatingPill onClick={save}>
          <BookmarkPlus size={18} strokeWidth={2.5} aria-hidden />
          {member ? 'Add to my bistro' : 'Save this recipe'}
        </FloatingPill>
      </FloatingActions>
      {mustLeaveApp && <OpenInBrowserModal onClose={() => setMustLeaveApp(false)} onContinue={signIn} />}
    </article>
  );
}

export default function PublicRecipePage({ token }: { token: string }) {
  const [result, setResult] = useState<PublicRecipeResult | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchPublicRecipe(token).then((r) => { if (!cancelled) setResult(r); });
    return () => { cancelled = true; };
  }, [token, attempt]);

  const retry = () => { setResult(null); setAttempt((n) => n + 1); };
  useNoIndex(result?.status === 'ok' ? `${result.recipe.title} · Beckfield Bistro` : 'Beckfield Bistro');

  return (
    <div className="flex flex-col min-h-dvh bg-slate-50">
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200">
        <div className="max-w-md mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <a href="/" className="shrink-0">
            <img src="/logo-wordmark.png" alt="Beckfield Bistro" className="h-8 w-auto" />
          </a>
          <Badge variant="amber">Shared from Beckfield Bistro</Badge>
        </div>
      </header>

      {/* pb-28 lets the last content scroll clear of the floating Save pill. */}
      <main className="flex-1 flex flex-col max-w-md mx-auto w-full px-4 pt-4 pb-28">
        {result === null && <Message>Loading recipe…</Message>}
        {result?.status === 'ok' && <RecipeView recipe={result.recipe} token={token} />}
        {result?.status === 'not-found' && (
          <Message>
            <p className="font-semibold text-slate-800 mb-1">This link doesn't work</p>
            It may have been mistyped, or the person who shared it may have stopped sharing it.
          </Message>
        )}
        {result?.status === 'offline' && (
          <Message onRetry={retry}>
            <WifiOff size={20} className="mx-auto mb-2 text-slate-400" aria-hidden />
            You're offline. Connect to the internet to see this recipe.
          </Message>
        )}
        {result?.status === 'error' && <Message onRetry={retry}>Couldn't load this recipe. Try again in a moment.</Message>}
        {result && result.status !== 'ok' && <JoinCard />}
        {result && <PublicFooter reportable={result.status === 'ok'} />}
      </main>
    </div>
  );
}
