import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { reportError, recoverIfSdkCrashed } = vi.hoisted(() => ({
  reportError: vi.fn(),
  recoverIfSdkCrashed: vi.fn(),
}));

vi.mock('./errorReporting', () => ({ reportError }));
vi.mock('./firestore', () => ({
  ensureFirestoreOnline: vi.fn(),
  flushPendingWrites: vi.fn(),
  recoverIfSdkCrashed,
}));

import { startConnectivityManager } from './connectivity';

let stop: () => void;

beforeEach(() => {
  reportError.mockReset();
  recoverIfSdkCrashed.mockReset();
  stop = startConnectivityManager();
});

afterEach(() => stop());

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
