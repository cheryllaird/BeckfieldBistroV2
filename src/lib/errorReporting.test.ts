import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authState, authedFetch } = vi.hoisted(() => ({
  authState: { currentUser: null as unknown },
  authedFetch: vi.fn(),
}));

vi.mock('./firebase', () => ({ auth: authState }));
vi.mock('./apiClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./apiClient')>()),
  authedFetch: (...args: unknown[]) => authedFetch(...args),
}));

import { NetworkError } from './apiClient';
import { MAX_REPORTS_PER_SESSION, reportError, resetErrorReporting, SDK_CRASH_TAG } from './errorReporting';
import { setPageUnloading } from './pageLifecycle';

const user = { uid: 'u1' };
const sentBody = (i = 0) => JSON.parse(authedFetch.mock.calls[i][2].body as string);

beforeEach(() => {
  vi.stubEnv('PROD', true);
  authState.currentUser = user;
  resetErrorReporting();
  setPageUnloading(false);
  authedFetch.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('reportError', () => {
  it('posts the message, stack and context with keepalive', async () => {
    const err = new TypeError('x is undefined');
    await reportError(err, 'store.switchScope');

    expect(authedFetch).toHaveBeenCalledTimes(1);
    const [sentUser, path, init] = authedFetch.mock.calls[0];
    expect(sentUser).toBe(user);
    expect(path).toBe('/api/log-client-error');
    expect(init).toMatchObject({ method: 'POST', keepalive: true });
    expect(sentBody()).toEqual({ message: 'TypeError: x is undefined', stack: err.stack, context: 'store.switchScope' });
  });

  it('cuts the message to 500 characters and the stack to 2 KB', async () => {
    const err = new Error('m'.repeat(900));
    err.stack = 's'.repeat(5000);
    await reportError(err, 'render');
    expect(sentBody().message).toHaveLength(500);
    expect(sentBody().stack).toHaveLength(2048);
  });

  it('keeps a multi-byte report under the server’s 4 KB limit', async () => {
    const err = new Error('€'.repeat(400));
    err.stack = '€'.repeat(2048);
    await reportError(err, 'render');
    expect(new TextEncoder().encode(authedFetch.mock.calls[0][2].body).length).toBeLessThanOrEqual(4000);
  });

  it('tags a Firestore SDK crash instead of hiding it', async () => {
    await reportError(new Error('FIRESTORE (11.0.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: ca9)'), 'window.error');
    expect(sentBody().tag).toBe(SDK_CRASH_TAG);
  });

  // connectivity.test.tsx covers the flag flipping on pagehide and beforeunload.
  it.each([true, false])('says whether the page was unloading when the SDK crashed: %s', async (unloading) => {
    setPageUnloading(unloading);
    await reportError(new Error('FIRESTORE (12.19.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: ca9)'), 'window.error');
    expect(sentBody()).toMatchObject({ tag: SDK_CRASH_TAG, pageUnloading: unloading });
  });

  it('leaves pageUnloading out of every other report', async () => {
    setPageUnloading(true);
    await reportError(new Error('save failed'), 'newRecipe.save');
    expect(sentBody()).not.toHaveProperty('pageUnloading');
  });

  it('reports an SDK crash once per page, leaving the budget for what fails next (ADR 0027)', async () => {
    const crash = () => new Error('FIRESTORE (12.19.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: ca9)');
    for (let i = 0; i < 10; i++) await reportError(crash(), 'window.unhandledrejection');
    await reportError(new Error('save failed'), 'newRecipe.save');

    expect(authedFetch).toHaveBeenCalledTimes(2);
    expect(sentBody(0).tag).toBe(SDK_CRASH_TAG);
    expect(sentBody(1)).toMatchObject({ message: 'Error: save failed', context: 'newRecipe.save' });
  });

  it(`sends at most ${MAX_REPORTS_PER_SESSION} reports per session`, async () => {
    for (let i = 0; i < MAX_REPORTS_PER_SESSION + 5; i++) await reportError(new Error(`e${i}`), 'render');
    expect(authedFetch).toHaveBeenCalledTimes(MAX_REPORTS_PER_SESSION);
  });

  it.each([
    ['NetworkError', new NetworkError()],
    ['fetch TypeError', new TypeError('Failed to fetch')],
    ['Safari fetch TypeError', new TypeError('Load failed')],
    ['Firestore unavailable', Object.assign(new Error('offline'), { code: 'unavailable' })],
    ['cross-origin script error', 'Script error.'],
  ])('skips an expected %s', async (_label, err) => {
    await reportError(err, 'render');
    expect(authedFetch).not.toHaveBeenCalled();
  });

  it('does nothing outside production builds', async () => {
    vi.stubEnv('PROD', false);
    await reportError(new Error('x'), 'render');
    expect(authedFetch).not.toHaveBeenCalled();
  });

  it('drops the report when signed out', async () => {
    authState.currentUser = null;
    await reportError(new Error('x'), 'render');
    expect(authedFetch).not.toHaveBeenCalled();
  });

  it('drops the report when offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await reportError(new Error('x'), 'render');
    expect(authedFetch).not.toHaveBeenCalled();
  });

  it('never rejects, even when sending fails', async () => {
    authedFetch.mockRejectedValue(new Error('server down'));
    await expect(reportError(new Error('x'), 'render')).resolves.toBeUndefined();
  });

  it('sends only the type of a non-Error value, never its contents', async () => {
    await reportError({ title: 'Beef stew', ingredients: ['beef'] }, 'window.unhandledrejection');
    expect(sentBody().message).toBe('non-error: [object Object]');
    expect(authedFetch.mock.calls[0][2].body).not.toContain('stew');
  });
});
