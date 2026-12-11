import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getIdToken = vi.fn();
vi.mock('./firebase', () => ({ auth: { currentUser: { getIdToken: (f?: boolean) => getIdToken(f) } } }));
const reportError = vi.fn();
vi.mock('./errorReporting', () => ({ reportError: (...args: unknown[]) => reportError(...args) }));

import {
  extractRecipeFromImages,
  extractRecipeFromUrl,
  CONNECTION_LOST_MESSAGE,
  GEMINI_BUSY_MESSAGE,
  RecipeExtractionError,
  MAX_BODY_CHARS,
  TOO_MANY_PAGES_MESSAGE,
  TOO_MUCH_TO_SEND_MESSAGE,
} from './recipeExtraction';

beforeEach(() => {
  reportError.mockReset();
  getIdToken.mockReset().mockResolvedValue('tok');
  // resizeImage needs a real canvas; the image path is exercised with a stub.
  vi.stubGlobal(
    'Image',
    class {
      width = 10;
      height = 10;
      onload: () => void = () => undefined;
      set src(_: string) {
        queueMicrotask(() => this.onload());
      }
    },
  );
  vi.spyOn(document, 'createElement').mockImplementation(
    () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => undefined }), toDataURL: () => 'data:image/jpeg;base64,AAAA' }) as unknown as HTMLCanvasElement,
  );
  vi.spyOn(console, 'debug').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('connection drops during extraction', () => {
  it('URL: a rejected fetch says the connection was lost', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(extractRecipeFromUrl('https://example.com/r', true)).rejects.toMatchObject({
      name: 'RecipeExtractionError',
      message: CONNECTION_LOST_MESSAGE,
    });
  });

  it('photo: a rejected fetch says the connection was lost', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Load failed')));
    await expect(extractRecipeFromImages(['data:image/jpeg;base64,AAAA'], true)).rejects.toMatchObject({
      message: CONNECTION_LOST_MESSAGE,
    });
  });

  it('a body that fails mid-read says the connection was lost', async () => {
    const res = { ok: true, json: () => Promise.reject(new TypeError('network error')) };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res));
    await expect(extractRecipeFromUrl('https://example.com/r', true)).rejects.toThrow(CONNECTION_LOST_MESSAGE);
  });

  it('server errors still show the server message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Nope' }), { status: 422 })));
    const err = await extractRecipeFromUrl('https://example.com/r', true).catch((e) => e);
    expect(err).toBeInstanceOf(RecipeExtractionError);
    expect(err.message).toBe('Nope');
  });
});

describe('error bodies that are not ours', () => {
  const platformError = (status: number, code: string) =>
    new Response(JSON.stringify({ error: { code, message: 'An error occurred with your deployment' } }), {
      status,
      headers: { 'Content-Type': 'application/json', 'x-vercel-error': code },
    });

  it('photo: an object-shaped error never shows as "[object Object]"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(platformError(500, 'FUNCTION_INVOCATION_FAILED')));
    const err = await extractRecipeFromImages(['data:image/jpeg;base64,AAAA'], true).catch((e) => e);
    expect(err).toBeInstanceOf(RecipeExtractionError);
    expect(err.message).toBe("Couldn't read a recipe. Try again, or add it manually.");
    expect(err.message).not.toContain('[object');
  });

  it('reports the status and platform code, not the body text', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(platformError(502, 'NO_RESPONSE_FROM_FUNCTION')));
    await extractRecipeFromUrl('https://example.com/r', true).catch(() => undefined);
    expect(reportError).toHaveBeenCalledTimes(1);
    const [err, context] = reportError.mock.calls[0];
    expect((err as Error).message).toBe('extract-recipe answered 502 (NO_RESPONSE_FROM_FUNCTION)');
    expect(context).toBe('extract.request');
  });

  it('a code that is not code-shaped is left out of the report', async () => {
    const res = new Response(JSON.stringify({ error: { code: 'some recipe text' } }), { status: 500 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res));
    await extractRecipeFromUrl('https://example.com/r', true).catch(() => undefined);
    expect((reportError.mock.calls[0][0] as Error).message).toBe('extract-recipe answered 500');
  });

  it('an empty string error falls back to the readable message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: '' }), { status: 400 })));
    await expect(extractRecipeFromUrl('https://example.com/r', true)).rejects.toThrow("Couldn't read a recipe");
  });

  it('our own error messages are not reported', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Nope' }), { status: 422 })));
    await extractRecipeFromUrl('https://example.com/r', true).catch(() => undefined);
    expect(reportError).not.toHaveBeenCalled();
  });
});

describe('server time limits (#275)', () => {
  it('photo: a platform 504 with a non-JSON body says Gemini is busy', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT', { status: 504 })));
    await expect(extractRecipeFromImages(['data:image/jpeg;base64,AAAA'], true)).rejects.toMatchObject({
      name: 'RecipeExtractionError',
      message: GEMINI_BUSY_MESSAGE,
    });
  });

  it('other non-JSON errors keep the generic message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Internal error', { status: 500 })));
    await expect(extractRecipeFromUrl('https://example.com/r', true)).rejects.toThrow("Couldn't read a recipe. Try again, or add it manually.");
  });
});

describe('extractRecipeFromImages stages', () => {
  it('reports preparing then reading, with reading before the request is sent', async () => {
    const events: string[] = [];
    const fetchMock = vi.fn().mockImplementation(async () => {
      events.push('fetch');
      return new Response(JSON.stringify({ recipe: { title: 'T' } }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    await extractRecipeFromImages(['data:image/jpeg;base64,AAAA'], true, (s) => events.push(s)).catch(() => undefined);
    expect(events.slice(0, 3)).toEqual(['preparing', 'reading', 'fetch']);
  });

  it('works without a stage callback', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Load failed')));
    await expect(extractRecipeFromImages(['data:image/jpeg;base64,AAAA'], true)).rejects.toMatchObject({
      message: CONNECTION_LOST_MESSAGE,
    });
  });
});

describe('several pages (#277)', () => {
  // A fake canvas whose output starts with the page it drew and grows with
  // quality, so tests can see page order and re-compression.
  let pageChars: (quality: number) => number;
  const resizes: number[] = [];
  beforeEach(() => {
    resizes.length = 0;
    pageChars = () => 8;
    vi.stubGlobal(
      'Image',
      class {
        width = 4000;
        height = 3000;
        private source = '';
        onload: () => void = () => undefined;
        get src() { return this.source; }
        set src(v: string) {
          this.source = v;
          queueMicrotask(() => this.onload());
        }
      },
    );
    vi.spyOn(document, 'createElement').mockImplementation(() => {
      let drawn = '';
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: (img: { src: string }) => { drawn = img.src; } }),
        toDataURL: (_: string, quality: number) => {
          resizes.push(quality);
          const tag = drawn.split(',')[1];
          return `data:image/jpeg;base64,${tag}${'A'.repeat(Math.max(0, pageChars(quality) - tag.length))}`;
        },
      } as unknown as HTMLCanvasElement;
    });
  });

  const page = (tag: string, type = 'image/jpeg') => `data:${type};base64,${tag}`;
  const ok = () => vi.fn().mockResolvedValue(new Response(JSON.stringify({ title: 'Soup' }), { status: 200 }));
  const sentBody = (fetchMock: ReturnType<typeof vi.fn>) => String((fetchMock.mock.calls[0][1] as RequestInit).body);

  it('sends 3 pages as one request, in the order given', async () => {
    const fetchMock = ok();
    vi.stubGlobal('fetch', fetchMock);
    const recipe = await extractRecipeFromImages([page('UEEx'), page('UEEy', 'image/png'), page('UEEz')], true);

    expect(recipe.title).toBe('Soup');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { images } = JSON.parse(sentBody(fetchMock)) as { images: { base64: string; mediaType: string }[] };
    expect(images).toHaveLength(3);
    expect(images.map((i) => i.base64.slice(0, 4))).toEqual(['UEEx', 'UEEy', 'UEEz']);
    expect(images.every((i) => i.mediaType === 'image/jpeg')).toBe(true);
    expect(resizes).toEqual([0.8, 0.8, 0.8]); // multi-page size
  });

  it('one page keeps the full-size upload', async () => {
    vi.stubGlobal('fetch', ok());
    await extractRecipeFromImages([page('UEEx')], true);
    expect(resizes).toEqual([0.9]);
  });

  it('refuses a 5th page before sending anything', async () => {
    const fetchMock = ok();
    vi.stubGlobal('fetch', fetchMock);
    await expect(extractRecipeFromImages(Array.from({ length: 5 }, () => page('UEEx')), true)).rejects.toThrow(TOO_MANY_PAGES_MESSAGE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('re-compresses once when the pages are too big, then sends', async () => {
    pageChars = (q) => (q >= 0.8 ? MAX_BODY_CHARS / 3 : 1000);
    const fetchMock = ok();
    vi.stubGlobal('fetch', fetchMock);
    await extractRecipeFromImages([page('UEEx'), page('UEEy'), page('UEEz'), page('UEE0')], true);

    expect(resizes).toEqual([0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7]);
    expect(sentBody(fetchMock).length).toBeLessThan(MAX_BODY_CHARS);
  });

  it('still too big after re-compressing: asks the user to remove a page, sends nothing', async () => {
    pageChars = () => MAX_BODY_CHARS / 2;
    const fetchMock = ok();
    vi.stubGlobal('fetch', fetchMock);
    await expect(extractRecipeFromImages([page('UEEx'), page('UEEy'), page('UEEz')], true)).rejects.toThrow(TOO_MUCH_TO_SEND_MESSAGE);
    expect(resizes.filter((q) => q === 0.7)).toHaveLength(3); // re-compressed exactly once
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a 413 from the platform shows the same message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE', { status: 413 })));
    await expect(extractRecipeFromImages([page('UEEx')], true)).rejects.toMatchObject({
      name: 'RecipeExtractionError',
      message: TOO_MUCH_TO_SEND_MESSAGE,
    });
  });
});
