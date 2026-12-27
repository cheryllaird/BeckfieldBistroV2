import { beforeEach, describe, expect, it, vi } from 'vitest';
import { coverMayBePagePhoto, fetchPublicRecipe, publicLinkUrl, publicTokenOf } from './publicRecipe';

const ok = (recipe: unknown) => vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ recipe }), { status: 200 }));
const base = { title: 'Soup', source: 'BBC', servings: 2, prepTime: '', totalTime: '', ingredients: [], steps: ['Stir'] };

beforeEach(() => vi.clearAllMocks());

describe('public link paths', () => {
  it('builds and parses /r/<token>', () => {
    expect(publicLinkUrl('abc', 'https://bistro.example')).toBe('https://bistro.example/r/abc');
    expect(publicTokenOf('/r/abc_-1')).toBe('abc_-1');
    expect(publicTokenOf('/r/abc/')).toBe('abc');
    expect(publicTokenOf('/r/')).toBeNull();
    expect(publicTokenOf('/r/a/b')).toBeNull();
    expect(publicTokenOf('/recipes/abc')).toBeNull();
  });
});

describe('coverMayBePagePhoto', () => {
  it('is an uploaded cover not known to be something else', () => {
    const upload = { coverImage: 'data:image/jpeg;base64,c' };
    expect(coverMayBePagePhoto(upload)).toBe(true);
    expect(coverMayBePagePhoto({ ...upload, importMeta: { method: 'photo' } })).toBe(true);
    expect(coverMayBePagePhoto({ ...upload, importMeta: { method: 'photo' }, coverReplaced: true })).toBe(false);
    expect(coverMayBePagePhoto({ ...upload, importMeta: { method: 'manual' } })).toBe(false);
    expect(coverMayBePagePhoto({ coverImage: 'https://example.com/a.jpg' })).toBe(false);
    expect(coverMayBePagePhoto({})).toBe(false);
  });
});

describe('fetchPublicRecipe', () => {
  it('returns the recipe', async () => {
    ok(base);
    expect(await fetchPublicRecipe('t')).toEqual({ status: 'ok', recipe: expect.objectContaining({ title: 'Soup' }) });
  });

  it('never renders an unsafe link or image, whatever the response says', async () => {
    ok({ ...base, sourceUrl: 'javascript:alert(1)', coverImage: 'javascript:alert(1)' });
    const r = await fetchPublicRecipe('t');
    expect(r.status === 'ok' && r.recipe.sourceUrl).toBeUndefined();
    expect(r.status === 'ok' && r.recipe.coverImage).toBeUndefined();
  });

  it('keeps a cover image from another website', async () => {
    ok({ ...base, coverImage: 'https://elsewhere.example/a.jpg' });
    const r = await fetchPublicRecipe('t');
    expect(r.status === 'ok' && r.recipe.coverImage).toBe('https://elsewhere.example/a.jpg');
  });

  it('maps 404, server errors, bad bodies and network failures to statuses', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response('{}', { status: 404 }));
    expect((await fetchPublicRecipe('t')).status).toBe('not-found');
    vi.mocked(fetch).mockResolvedValueOnce(new Response('{}', { status: 500 }));
    expect((await fetchPublicRecipe('t')).status).toBe('error');
    vi.mocked(fetch).mockResolvedValueOnce(new Response('{"recipe":{"title":1}}', { status: 200 }));
    expect((await fetchPublicRecipe('t')).status).toBe('error');
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect((await fetchPublicRecipe('t')).status).toBe('offline');
  });

  it('sends no request while the browser is offline', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect((await fetchPublicRecipe('t')).status).toBe('offline');
    expect(fetch).not.toHaveBeenCalled();
    onLine.mockRestore();
  });
});
