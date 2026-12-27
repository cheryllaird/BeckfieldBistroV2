import { describe, expect, it } from 'vitest';
import { buildPublicRecipe, callerIp, isDocId, isPublicToken, newPublicToken, publicPageImage, publicPageNumber, publicView } from './publicRecipeRules';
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
  it('keeps only allow-listed fields: no owner or import metadata', () => {
    expect(buildPublicRecipe(stored)).toEqual({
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
    });
  });

  it('keeps a cover image from another website', () => {
    const coverImage = 'https://example.com/pic.jpg';
    expect(buildPublicRecipe({ ...stored, coverImage }).coverImage).toBe(coverImage);
  });

  it('keeps the original page photo only as a stored image, with a sane page count', () => {
    expect(buildPublicRecipe({ ...stored, originalImage: 'https://example.com/p.jpg' })).not.toHaveProperty('originalImage');
    expect(buildPublicRecipe({ ...stored, originalImage: undefined })).not.toHaveProperty('pageCount');
    expect(buildPublicRecipe({ ...stored, pageCount: 9999 }).pageCount).toBe(4);
    for (const bad of [undefined, 1, 'x', -3, null]) {
      expect(buildPublicRecipe({ ...stored, pageCount: bad })).not.toHaveProperty('pageCount');
    }
  });

  it('serves only the pages the copy counts, and only images', () => {
    expect(['2', '3'].map((n) => publicPageNumber(n, 3))).toEqual([2, 3]);
    for (const bad of ['0', '1', '4', '02', '../2', ['2'], undefined]) expect(publicPageNumber(bad, 3)).toBeNull();
    expect(publicPageNumber('2', undefined)).toBeNull();
    expect(publicPageImage({ dataUrl: stored.coverImage })).toBe(stored.coverImage);
    expect(publicPageImage({ dataUrl: 'data:text/html;base64,AAAA' })).toBeNull();
    expect(publicPageImage(undefined)).toBeNull();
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
    expect(JSON.stringify(view)).not.toMatch(/u1|Cook|b1/);
  });

  it('still serves the photos from the stored copy', () => {
    const view = publicView({ recipe: buildPublicRecipe(stored) });
    expect(view).toMatchObject({ coverImage: stored.coverImage, originalImage: stored.originalImage, pageCount: 2 });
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

  it('treats every IPv6 address in a /64 as one caller', () => {
    const key = '2001:db8:0:1::/64';
    for (const ip of ['2001:db8:0:1::5', '2001:DB8:0:1:aaaa:bbbb:cccc:dddd', '2001:0db8:0000:0001::']) {
      expect(callerIp(ip)).toBe(key);
    }
    expect(callerIp('2001:db8:0:2::5')).not.toBe(key);
    expect(callerIp('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });
});
