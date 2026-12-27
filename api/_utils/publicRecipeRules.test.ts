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
  it('keeps only allow-listed fields: no owner, import metadata or original page photos', () => {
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
  });

  it('leaves out an uploaded cover that may be the photo of the page', () => {
    const upload = { ...stored, coverReplaced: undefined, importMeta: undefined };
    for (const recipe of [
      { ...upload, importMeta: { method: 'photo' } },
      upload,
      { ...upload, originalImage: undefined }, // photo imports before August 2026 kept none
      { ...upload, coverReplaced: 'yes' },
      { ...upload, importMeta: { method: 'url' } }, // a page photo was kept, so a photo import came first
    ]) expect(buildPublicRecipe(recipe)).not.toHaveProperty('coverImage');
  });

  it('keeps an uploaded cover known not to be the page, and any linked one', () => {
    const upload = { ...stored, coverReplaced: undefined, importMeta: undefined };
    expect(buildPublicRecipe({ ...upload, importMeta: { method: 'photo' }, coverReplaced: true }).coverImage).toBe(stored.coverImage);
    for (const method of ['url', 'manual']) {
      expect(buildPublicRecipe({ ...upload, originalImage: undefined, importMeta: { method } }).coverImage).toBe(stored.coverImage);
    }
    expect(buildPublicRecipe({ ...upload, coverImage: 'https://example.com/a.jpg' }).coverImage).toBe('https://example.com/a.jpg');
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
  it('applies the allow-list to the recipe as stored', () => {
    expect(JSON.stringify(publicView({ ...stored, fromName: 'Cook' }))).not.toMatch(/u1|r1|Cook|importMeta/);
  });

  it("returns null for a recipe it can't show", () => {
    expect(publicView(null)).toBeNull();
    expect(publicView({ title: 5 })).toBeNull();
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
