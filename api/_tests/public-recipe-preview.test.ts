import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import sharp from 'sharp';

const { store, fakeDb } = await vi.hoisted(() => import('./fakeFirestore'));
const db = vi.hoisted(() => ({ down: false }));
vi.mock('../_utils/auth.js', () => ({ initFirebaseAdmin: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => {
    if (db.down) throw new Error('unavailable');
    return fakeDb;
  },
}));
const INDEX = '<html><head><title>Beckfield Bistro</title></head><body><script src="/assets/app.js"></script></body></html>';
vi.mock('node:fs/promises', () => ({ readFile: vi.fn(async () => INDEX) }));

const { default: page } = await import('../public-recipe-page');
const { default: image } = await import('../public-recipe-image');

const TOKEN = 'A'.repeat(32);
const recipe = { title: 'Soup', servings: 4, totalTime: '', ingredients: [], steps: ['Stir'], userId: 'u1' };
let cover: string;
let ip = 0;

async function call(handler: typeof page, token: string, method = 'GET') {
  const res = { status: vi.fn(), json: vi.fn(), send: vi.fn(), setHeader: vi.fn() };
  for (const fn of [res.status, res.json, res.send]) fn.mockReturnValue(res);
  const req = { method, headers: { host: 'bistro.example', 'x-forwarded-for': `203.0.113.${++ip}` }, query: { token } };
  await handler(req as unknown as VercelRequest, res as unknown as VercelResponse);
  return {
    status: res.status.mock.calls[0][0] as number,
    body: res.send.mock.calls[0]?.[0] ?? res.json.mock.calls[0]?.[0],
    headers: Object.fromEntries(res.setHeader.mock.calls) as Record<string, string>,
  };
}

beforeEach(async () => {
  db.down = false;
  store.clear();
  const png = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#c33' } }).png().toBuffer();
  cover = `data:image/png;base64,${png.toString('base64')}`;
  store.set(`publicRecipes/${TOKEN}`, { fromUid: 'u1', bistroId: 'b1', recipeId: 'r1' });
  store.set('bistros/b1/recipes/r1', { ...recipe, coverImage: cover, coverReplaced: true });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('GET /r/<token>', () => {
  it('serves the app with a preview of the recipe, cached for a minute', async () => {
    const r = await call(page, TOKEN);
    expect(r.status).toBe(200);
    expect(r.body).toContain('property="og:title" content="Soup"');
    expect(r.body).toContain('<script src="/assets/app.js">');
    expect(r.body).not.toMatch(/u1|b1/);
    expect(r.headers).toMatchObject({ 'Cache-Control': 'public, max-age=0, s-maxage=60', 'X-Robots-Tag': 'noindex, nofollow' });
  });

  it('serves the same plain page for unknown, malformed and stopped links', async () => {
    store.delete(`publicRecipes/${TOKEN}`);
    for (const token of [TOKEN, 'B'.repeat(32), 'nope']) {
      expect(await call(page, token)).toMatchObject({ status: 200, body: INDEX });
    }
  });

  it('still serves the app, uncached, when the recipe cannot be read', async () => {
    db.down = true;
    const r = await call(page, TOKEN);
    expect(r).toMatchObject({ status: 200, body: INDEX });
    expect(r.headers['Cache-Control']).toBe('no-store');
  });
});

describe('GET /api/public-recipe-image', () => {
  it('serves the uploaded cover as a card-sized JPEG', async () => {
    const r = await call(image, TOKEN);
    expect(r.status).toBe(200);
    expect(r.headers).toMatchObject({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=0, s-maxage=60' });
    expect(await sharp(r.body as Buffer).metadata()).toMatchObject({ format: 'jpeg', width: 1200, height: 630 });
  });

  it('decodes every photo format a cover can be, but never an SVG claiming to be one', async () => {
    const serve = (type: string, bytes: Buffer) => {
      store.set('bistros/b1/recipes/r1', { ...recipe, coverReplaced: true, coverImage: `data:image/${type};base64,${bytes.toString('base64')}` });
      return call(image, TOKEN);
    };
    for (const type of ['png', 'jpeg', 'webp', 'gif'] as const) {
      const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#c33' } }).toFormat(type).toBuffer();
      expect((await serve(type, bytes)).status, type).toBe(200);
    }
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>';
    expect((await serve('png', Buffer.from(svg))).status).toBe(404);
  });

  it('gives the same 404 when there is no cover it may show', async () => {
    const show = (fields: object) => store.set('bistros/b1/recipes/r1', { ...recipe, ...fields });
    const cases = [
      () => show({ coverImage: cover, originalImage: cover }), // may be the photo of the page
      () => show({}),
      () => show({ coverImage: 'https://x.example/a.jpg' }),
      () => show({ coverImage: 'data:image/png;base64,AAAA', coverReplaced: true }), // not really an image
      () => store.delete(`publicRecipes/${TOKEN}`),
    ];
    for (const setUp of cases) {
      setUp();
      const r = await call(image, TOKEN);
      expect(r).toMatchObject({ status: 404, body: { error: 'Not found' } });
      expect(r.headers['Cache-Control']).toBe('no-store');
    }
  });
});
