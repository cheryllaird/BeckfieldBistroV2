import { useState, type ReactNode } from 'react';
import { ExternalLink, UtensilsCrossed } from 'lucide-react';
import { recipeSourceLabel } from '../../lib/utils';
import type { PublicRecipe } from '../../types';

interface Props {
  recipe: PublicRecipe;
  /** Hide this page's address from the site a hotlinked cover comes from (public links, ADR 0028). */
  noReferrer?: boolean;
  /** Shown over the cover's top right corner, e.g. the options menu. */
  children?: ReactNode;
}

/** Cover image with the title/source overlay. Shared by the recipe page and public links. */
export function RecipeCover({ recipe, noReferrer, children }: Props) {
  const [imgError, setImgError] = useState(false);

  return (
    <div className="relative -mx-4 -mt-4 aspect-[16/9] max-h-[50vh] bg-slate-100 mb-4 overflow-hidden">
      {recipe.coverImage && !imgError ? (
        <img
          // Before src, so the request it starts already follows the policy.
          referrerPolicy={noReferrer ? 'no-referrer' : undefined}
          src={recipe.coverImage}
          alt={recipe.title}
          className="w-full h-full object-cover"
          onError={() => setImgError(true)}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-slate-300">
          <UtensilsCrossed size={64} />
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent" />

      {children}

      <div className="absolute bottom-0 left-0 right-0 p-4">
        <h1 className="text-xl font-bold text-white leading-tight">{recipe.title}</h1>
        {recipe.sourceUrl ? (
          <a
            href={recipe.sourceUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="inline-flex items-center gap-1 text-sm text-white/70 mt-0.5 hover:text-white transition-colors"
          >
            {recipeSourceLabel(recipe)}
            <ExternalLink size={12} />
          </a>
        ) : (
          <p className="text-sm text-white/70 mt-0.5">{recipeSourceLabel(recipe)}</p>
        )}
      </div>
    </div>
  );
}
