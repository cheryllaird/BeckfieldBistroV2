import { useEffect, useState } from 'react';
import { Clock, ExternalLink, Users, WifiOff } from 'lucide-react';
import { fetchPublicRecipe, type PublicRecipeResult } from '../../lib/publicRecipe';
import { RecipeBody } from '../../components/recipe/RecipeBody';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import type { PublicRecipe } from '../../types';

// /r/<token>: a recipe someone shared by public link (ADR 0028). Rendered
// before any sign-in gate (see App.tsx) and must never call Firebase or the
// store: the only request is the plain GET in lib/publicRecipe.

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

function JoinFooter() {
  return (
    <div className="mt-10 rounded-2xl bg-white border border-slate-100 shadow-sm p-5 flex flex-col items-center gap-3 text-center">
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

function Message({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <div className="text-sm text-slate-600 max-w-xs">{children}</div>
      {onRetry && <Button variant="secondary" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

function Source({ recipe }: { recipe: PublicRecipe }) {
  if (!recipe.source && !recipe.sourceUrl) return null;
  const label = recipe.source || recipe.sourceUrl;
  return (
    <p className="text-sm text-slate-600">
      Source:{' '}
      {recipe.sourceUrl ? (
        <a
          href={recipe.sourceUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="inline-flex items-center gap-1 text-amber-700 underline break-all"
        >
          {label} <ExternalLink size={12} aria-hidden />
        </a>
      ) : (
        <span className="font-medium">{label}</span>
      )}
    </p>
  );
}

function RecipeView({ recipe }: { recipe: PublicRecipe }) {
  const [imgError, setImgError] = useState(false);
  return (
    <article className="flex flex-col gap-4">
      {recipe.coverImage && !imgError && (
        // The cover may be on another site: no-referrer, so that site never sees the app's address.
        <img
          src={recipe.coverImage}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full aspect-[4/3] object-cover rounded-2xl"
        />
      )}
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold text-slate-900">{recipe.title}</h1>
        <Source recipe={recipe} />
        <div className="flex items-center gap-3 flex-wrap text-sm text-slate-600">
          {recipe.servings > 0 && (
            <span className="inline-flex items-center gap-1"><Users size={12} aria-hidden /> {recipe.servings} servings</span>
          )}
          {recipe.prepTime && (
            <span className="inline-flex items-center gap-1"><Clock size={12} aria-hidden /> Prep: {recipe.prepTime}</span>
          )}
          {recipe.totalTime && (
            <span className="inline-flex items-center gap-1"><Clock size={12} aria-hidden /> {recipe.totalTime}</span>
          )}
        </div>
      </div>
      <RecipeBody recipe={recipe} />
    </article>
  );
}

export function PublicRecipePage({ token }: { token: string }) {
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
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-md mx-auto px-4 py-5 flex flex-col gap-4">
        <header className="flex items-center justify-between gap-2">
          <a href="/" className="text-base font-bold text-slate-900">Beckfield Bistro</a>
          <Badge variant="amber">Shared from Beckfield Bistro</Badge>
        </header>

        {result === null && <Message>Loading recipe…</Message>}
        {result?.status === 'ok' && <RecipeView recipe={result.recipe} />}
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

        <JoinFooter />
      </div>
    </div>
  );
}

export default PublicRecipePage;
