import { describe, expect, it } from 'vitest';
import { buildPublicRecipe, callerIp, isDocId, isPublicToken, newPublicToken, publicView } from './publicRecipeRules';
import { Invalid, sanitizeRecipe } from './shareRules';

const stored = {
  id: 'r1',
  userId: 'u1',
  title: 'Soup',
  source: 'BBC',
  sourceUrl: 'https://www.bbc.co.uk/food/soup',
  coverImage: 'data:image/png;base64,iVBORw0KGgo=',
  originalImage: 'data:image/jpeg;base64,/9j/4AAQ',
  coverReplaced: true,
  pageCount: 2,
  servings: 4,
  prepTime: '10 mins',
  totalTime: '30 mins',
  ingredients: [{ name: 'leek', quantity: 2, unit: '', originalText: '2 leeks' }],
  steps: ['Chop', 'Simmer'],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  importMeta: { method: 'url' },
};

describe('public tokens', () => {
  it('makes unguessable 192-bit tokens that pass the format check', () => {
    const a = newPublicToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(isPublicToken(a)).toBe(true);
    expect(newPublicToken()).not.toBe(a);
  });

  it('refuses anything else as a token or doc id', () => {
    for (const bad of [undefined, 1, '', 'short', 'a'.repeat(33), `${'a'.repeat(31)}/`, ['x']]) {
      expect(isPublicToken(bad)).toBe(false);
    }
    expect(isDocId('recipe-123_x')).toBe(true);
    expect(isDocId('a/b')).toBe(false);
    expect(isDocId('..')).toBe(false);
    expect(isDocId('')).toBe(false);
  });
});

describe('buildPublicRecipe', () => {
  it('keeps only allow-listed fields: no original photo, owner or import metadata', () => {
    expect(buildPublicRecipe(stored)).toEqual({
      title: 'Soup',
      source: 'BBC',
      sourceUrl: 'https://www.bbc.co.uk/food/soup',
      coverImage: 'data:image/png;base64,iVBORw0KGgo=',
      servings: 4,
      prepTime: '10 mins',
      totalTime: '30 mins',
      ingredients: [{ name: 'leek', quantity: 2, unit: '', originalText: '2 leeks' }],
      steps: ['Chop', 'Simmer'],
    });
  });

  it('keeps a cover image from another website', () => {
    const coverImage = 'https://example.com/pic.jpg';
    expect(buildPublicRecipe({ ...stored, coverImage }).coverImage).toBe(coverImage);
    expect(buildPublicRecipe({ ...stored, coverImage, coverReplaced: undefined }).coverImage).toBe(coverImage);
  });

  it("drops a photo import's cover unless the user replaced it", () => {
    expect(buildPublicRecipe({ ...stored, coverReplaced: undefined }).coverImage).toBeUndefined();
    expect(buildPublicRecipe({ ...stored, coverReplaced: 'yes' }).coverImage).toBeUndefined();
  });

  it('still knows which covers were replaced after the recipe is shared to another user', () => {
    expect(buildPublicRecipe(sanitizeRecipe(stored)).coverImage).toBe(stored.coverImage);
    const pagePhoto = sanitizeRecipe({ ...stored, coverReplaced: undefined });
    expect(buildPublicRecipe(pagePhoto).coverImage).toBeUndefined();
  });

  it('keeps an uploaded cover on a recipe that was not a photo import', () => {
    const out = buildPublicRecipe({ ...stored, originalImage: undefined, coverReplaced: undefined });
    expect(out.coverImage).toBe(stored.coverImage);
  });

  it('drops a cover that is not an image or an http(s) link', () => {
    expect(buildPublicRecipe({ ...stored, coverImage: 'javascript:alert(1)' }).coverImage).toBeUndefined();
    expect(buildPublicRecipe({ ...stored, coverImage: 'data:text/html;base64,AAAA' }).coverImage).toBeUndefined();
  });

  it('drops a source link that is not http(s)', () => {
    expect(buildPublicRecipe({ ...stored, sourceUrl: 'javascript:alert(1)' }).sourceUrl).toBeUndefined();
  });

  it('rejects a recipe with no title', () => {
    expect(() => buildPublicRecipe({ ...stored, title: ' ' })).toThrow(Invalid);
  });
});

describe('publicView', () => {
  it('re-applies the allow-list to a stored copy', () => {
    const view = publicView({ fromUid: 'u1', bistroId: 'b1', recipe: { ...stored, fromName: 'Cook' } });
    expect(view).not.toHaveProperty('fromUid');
    expect(view).not.toHaveProperty('coverReplaced');
    expect(JSON.stringify(view)).not.toMatch(/u1|Cook|originalImage|b1/);
  });

  it('still serves the cover from the stored copy, which has no import details', () => {
    expect(publicView({ recipe: buildPublicRecipe(stored) })?.coverImage).toBe(stored.coverImage);
  });

  it('returns null for a damaged copy', () => {
    expect(publicView(null)).toBeNull();
    expect(publicView({ recipe: { title: 5 } })).toBeNull();
  });
});

describe('callerIp', () => {
  it('takes the first forwarded address', () => {
    expect(callerIp('203.0.113.9, 10.0.0.1')).toBe('203.0.113.9');
    expect(callerIp(['198.51.100.2'])).toBe('198.51.100.2');
    expect(callerIp(undefined)).toBe('unknown');
  });
});
