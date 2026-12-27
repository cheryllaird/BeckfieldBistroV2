import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { originOf, withPreview } from './linkPreview';
import type { PublicRecipe } from './publicRecipeRules';

const html = readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf8');
const recipe: PublicRecipe = {
  title: 'Leek soup', source: 'BBC', servings: 4, prepTime: '', totalTime: '40 mins', ingredients: [], steps: ['Simmer'],
};
const TOKEN = 'A'.repeat(32);
const ORIGIN = 'https://bistro.example';
const page = (r: Partial<PublicRecipe> = {}) => withPreview(html, { ...recipe, ...r }, TOKEN, ORIGIN);
const meta = (out: string, name: string) => new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`).exec(out)?.[1];

describe('withPreview', () => {
  it("adds the recipe's card to the real index.html, and leaves the app's script in place", () => {
    const out = page();
    expect(meta(out, 'og:title')).toBe('Leek soup');
    expect(meta(out, 'og:description')).toBe('Serves 4 · 40 mins · Shared from Beckfield Bistro');
    expect(meta(out, 'description')).toBe('Serves 4 · 40 mins · Shared from Beckfield Bistro');
    expect(meta(out, 'og:url')).toBe(`${ORIGIN}/r/${TOKEN}`);
    expect(out).toContain('<title>Leek soup · Beckfield Bistro</title>');
    expect(out).toContain('<div id="root"></div>');
    expect(out).toContain('src="/src/main.tsx"');
  });

  it('leaves out servings and time the recipe does not have', () => {
    expect(meta(page({ servings: 0, totalTime: '' }), 'og:description')).toBe('Shared from Beckfield Bistro');
  });

  it("escapes the recipe's words everywhere", () => {
    const out = page({ title: `"><script>alert('1')</script> $& $\``, totalTime: '"><img src=x onerror=alert(2)>' });
    expect(out).not.toMatch(/<script>alert|<img/);
    expect(out.match(/<script/g)).toHaveLength(html.match(/<script/g)!.length);
    expect(meta(out, 'og:title')).toBe('&#34;&#62;&#60;script&#62;alert(&#39;1&#39;)&#60;/script&#62; $&#38; $`');
  });

  it('shows an uploaded cover through the image endpoint, at an address that changes with the photo', () => {
    const a = page({ coverImage: 'data:image/jpeg;base64,AAAA' });
    const b = page({ coverImage: 'data:image/jpeg;base64,BBBB' });
    expect(meta(a, 'og:image')).toMatch(new RegExp(`^${ORIGIN}/api/public-recipe-image\\?token=${TOKEN}&#38;v=[0-9a-f]{8}$`));
    expect(meta(a, 'og:image')).not.toBe(meta(b, 'og:image'));
    expect(meta(a, 'twitter:card')).toBe('summary_large_image');
    expect(a).not.toContain('data:image');
  });

  it('links to a cover from another website, and falls back to the logo with none', () => {
    expect(meta(page({ coverImage: 'https://x.example/a.jpg?w=1&h=2' }), 'og:image')).toBe('https://x.example/a.jpg?w=1&#38;h=2');
    expect(meta(page(), 'og:image')).toBe(`${ORIGIN}/pwa-512x512.png`);
    expect(meta(page(), 'twitter:card')).toBe('summary');
  });
});

describe('originOf', () => {
  it('accepts a plain host only', () => {
    expect(originOf('bistro.example')).toBe('https://bistro.example');
    expect(originOf('localhost:3000')).toBe('http://localhost:3000');
    for (const bad of [undefined, '', 'a"b', 'x.example/path', 'a b']) expect(originOf(bad)).toBeNull();
  });
});
