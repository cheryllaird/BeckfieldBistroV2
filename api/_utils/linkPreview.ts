import { createHash } from 'node:crypto';
import type { PublicRecipe } from './publicRecipeRules.js';

// The preview card a chat app shows for a public link (#203, ADR 0028). Chat
// apps read the page's HTML without running it, so api/public-recipe-page.ts
// adds these tags to the built index.html. The recipe's words are the user's:
// everything put into the page goes through `escapeHtml`.

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

function describe(recipe: PublicRecipe): string {
  return [
    recipe.servings > 0 && `Serves ${recipe.servings}`,
    oneLine(recipe.totalTime),
    'Shared from Beckfield Bistro',
  ].filter(Boolean).join(' · ');
}

/** The preview's image: the cover when the link shows one, else the app's logo. */
function image(recipe: PublicRecipe, token: string, origin: string): { url: string; large: boolean } {
  const cover = recipe.coverImage;
  if (!cover) return { url: `${origin}/pwa-512x512.png`, large: false };
  if (!cover.startsWith('data:')) return { url: cover, large: true };
  // Previews can't use a data URL. `v` changes with the photo, as chat apps cache by address.
  const v = createHash('sha256').update(cover).digest('hex').slice(0, 8);
  return { url: `${origin}/api/public-recipe-image?token=${token}&v=${v}`, large: true };
}

/** index.html with the recipe's title, description and preview tags. */
export function withPreview(html: string, recipe: PublicRecipe, token: string, origin: string): string {
  const title = escapeHtml(oneLine(recipe.title));
  const description = escapeHtml(describe(recipe));
  const { url, large } = image(recipe, token, origin);
  const tags = [
    ['property', 'og:type', 'article'],
    ['property', 'og:site_name', 'Beckfield Bistro'],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ['property', 'og:url', escapeHtml(`${origin}/r/${token}`)],
    ['property', 'og:image', escapeHtml(url)],
    ['name', 'twitter:card', large ? 'summary_large_image' : 'summary'],
  ].map(([attr, name, content]) => `<meta ${attr}="${name}" content="${content}" />`).join('\n    ');
  // Replacer functions: in a replacement string, a "$&" in a title would be expanded.
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${title} · Beckfield Bistro</title>`)
    .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${description}" />`)
    .replace('</head>', () => `  ${tags}\n  </head>`);
}

/**
 * This deployment's own address, for the absolute URLs a preview needs. Vercel
 * only routes hosts that belong to the project here; the pattern is a second check.
 */
export function originOf(host: string | undefined): string | null {
  if (!host || !/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return null;
  return `${/^localhost(:|$)/.test(host) ? 'http' : 'https'}://${host}`;
}
