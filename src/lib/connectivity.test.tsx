import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { reportError, recoverIfSdkCrashed } = vi.hoisted(() => ({
  reportError: vi.fn(),
  recoverIfSdkCrashed: vi.fn(),
}));

vi.mock('./errorReporting', () => ({ reportError }));
vi.mock('./firestore', () => ({
  reconnectFirestore: vi.fn(),
  recoverIfSdkCrashed,
}));

vi.mock('./storePersistence', () => ({ flushPersistedState: vi.fn() }));

import { STALE_AFTER_MS, startConnectivityManager } from './connectivity';
import { reconnectFirestore } from './firestore';
import { flushPersistedState } from './storePersistence';
import { isPageUnloading, setPageUnloading } from './pageLifecycle';

let stop: () => void;

beforeEach(() => {
  reportError.mockReset();
  recoverIfSdkCrashed.mockReset();
  stop = startConnectivityManager();
});

afterEach(() => {
  stop();
  setPageUnloading(false);
});

describe('startConnectivityManager error handlers', () => {
  it('reports an uncaught error and still checks it for an SDK crash', () => {
    const error = new Error('boom');
    window.dispatchEvent(new ErrorEvent('error', { error, message: 'boom' }));
    expect(reportError).toHaveBeenCalledWith(error, 'window.error');
    expect(recoverIfSdkCrashed).toHaveBeenCalledWith(error);
  });

  it('falls back to the message when the event has no error object', () => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script failed' }));
    expect(reportError).toHaveBeenCalledWith('Script failed', 'window.error');
  });

  it('reports an unhandled rejection and still checks it for an SDK crash', () => {
    const reason = new Error('INTERNAL ASSERTION FAILED');
    const event = new Event('unhandledrejection') as PromiseRejectionEvent;
    Object.defineProperty(event, 'reason', { value: reason });
    window.dispatchEvent(event);
    expect(reportError).toHaveBeenCalledWith(reason, 'window.unhandledrejection');
    expect(recoverIfSdkCrashed).toHaveBeenCalledWith(reason);
  });
});

describe('startConnectivityManager page lifecycle (ADR 0027)', () => {
  it.each(['pagehide', 'beforeunload'])('marks the page as unloading on %s', (type) => {
    window.dispatchEvent(new Event(type));
    expect(isPageUnloading()).toBe(true);
  });

  it('a page restored from the back/forward cache is alive again', () => {
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pageshow'));
    expect(isPageUnloading()).toBe(false);
  });
});

describe('returning to the app (ADR 0030)', () => {
  let visibility: DocumentVisibilityState;
  const setVisibility = (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const settle = () => vi.advanceTimersByTime(300);

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    vi.mocked(reconnectFirestore).mockClear();
    vi.mocked(flushPersistedState).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('opens one new connection after a while away, however many signals fire', () => {
    setVisibility('hidden');
    vi.advanceTimersByTime(STALE_AFTER_MS);
    setVisibility('visible');
    window.dispatchEvent(new Event('focus'));
    settle();
    window.dispatchEvent(new Event('focus'));
    settle();
    expect(reconnectFirestore).toHaveBeenCalledTimes(1);
  });

  it('keeps the connection after a brief absence', () => {
    setVisibility('hidden');
    vi.advanceTimersByTime(1_000);
    setVisibility('visible');
    settle();
    expect(reconnectFirestore).not.toHaveBeenCalled();
  });

  it('still reconnects later when the app is hidden again before it could', () => {
    setVisibility('hidden');
    vi.advanceTimersByTime(STALE_AFTER_MS);
    setVisibility('visible');
    setVisibility('hidden');
    settle();
    expect(reconnectFirestore).not.toHaveBeenCalled();
    setVisibility('visible');
    settle();
    expect(reconnectFirestore).toHaveBeenCalledTimes(1);
  });

  it('saves the store at once when the app is hidden or closed', () => {
    setVisibility('hidden');
    expect(flushPersistedState).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(flushPersistedState).toHaveBeenCalledTimes(2);
  });
});
