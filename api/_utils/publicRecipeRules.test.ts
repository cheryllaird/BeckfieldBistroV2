import { describe, expect, it } from 'vitest';
import { buildPublicRecipe, callerIp, isDocId, isPublicToken, newPublicToken, publicView } from './publicRecipeRules';
import { Invalid } from './shareRules';

const stored = {
  id: 'r1',
  userId: 'u1',
  title: 'Soup',
  source: 'BBC',
  sourceUrl: 'https://www.bbc.co.uk/food/soup',
  coverImage: 'data:image/png;base64,iVBORw0KGgo=',
  originalImage: 'data:image/jpeg;base64,/9j/4AAQ',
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

  it('drops a cover image hotlinked from another site', () => {
    const out = buildPublicRecipe({ ...stored, coverImage: 'https://example.com/pic.jpg' });
    expect(out.coverImage).toBeUndefined();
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
    expect(JSON.stringify(view)).not.toMatch(/u1|Cook|originalImage|b1/);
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
