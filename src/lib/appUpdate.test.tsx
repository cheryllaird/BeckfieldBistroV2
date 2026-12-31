import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyDownloadedUpdate } from './appUpdate';

const postMessage = vi.fn();
let container: EventTarget & { controller: object | null; getRegistration: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.useFakeTimers();
  postMessage.mockReset();
  container = Object.assign(new EventTarget(), {
    controller: {},
    getRegistration: vi.fn().mockResolvedValue({ waiting: { postMessage } }),
  });
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('applyDownloadedUpdate', () => {
  it('switches to a waiting update and asks for a reload', async () => {
    postMessage.mockImplementation(() => container.dispatchEvent(new Event('controllerchange')));
    await expect(applyDownloadedUpdate()).resolves.toBe(true);
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('opens straight away when no update is waiting', async () => {
    container.getRegistration.mockResolvedValue({ waiting: null });
    await expect(applyDownloadedUpdate()).resolves.toBe(false);
  });

  it('does nothing on a page the service worker does not control', async () => {
    container.controller = null;
    await expect(applyDownloadedUpdate()).resolves.toBe(false);
    expect(container.getRegistration).not.toHaveBeenCalled();
  });

  it('does nothing without service worker support', async () => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    await expect(applyDownloadedUpdate()).resolves.toBe(false);
  });

  it('opens the current version when the update does not take over in time', async () => {
    const result = applyDownloadedUpdate();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(result).resolves.toBe(false);
  });

  it('opens the current version when the lookup hangs or fails', async () => {
    container.getRegistration.mockReturnValue(new Promise(() => {}));
    const result = applyDownloadedUpdate();
    await vi.advanceTimersByTimeAsync(500);
    await expect(result).resolves.toBe(false);

    container.getRegistration.mockRejectedValue(new Error('SecurityError'));
    await expect(applyDownloadedUpdate()).resolves.toBe(false);
  });
});
