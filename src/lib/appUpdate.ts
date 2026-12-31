// Applies app updates only as the app opens, never while it is in use (ADR 0029).
//
// A new version downloads in the background and waits (`registerType: 'prompt'`
// in vite.config.ts). Nothing here may import Firebase or the store: main.tsx
// loads this on public links too (ADR 0028).

/** How long opening the app may be held up looking for, then switching to, a downloaded update. */
const LOOKUP_TIMEOUT_MS = 500;
const SWITCH_TIMEOUT_MS = 2000;

function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * Switches to an update downloaded on an earlier visit. Call before the first
 * render. Resolves true when the page must reload to run the new version, and
 * false when there is nothing to apply or it couldn't be applied in time (the
 * app then opens on the version it has). Never rejects.
 */
export async function applyDownloadedUpdate(): Promise<boolean> {
  try {
    const sw = navigator.serviceWorker;
    // No controller: this page came from the network, so it is already the latest.
    if (!sw?.controller) return false;
    const registration = await within(sw.getRegistration(), LOOKUP_TIMEOUT_MS);
    const waiting = registration?.waiting;
    if (!waiting) return false;
    const switched = new Promise<true>((resolve) => {
      sw.addEventListener('controllerchange', () => resolve(true), { once: true });
    });
    waiting.postMessage({ type: 'SKIP_WAITING' });
    return (await within(switched, SWITCH_TIMEOUT_MS)) ?? false;
  } catch {
    return false;
  }
}
