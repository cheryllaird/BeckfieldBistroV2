import { reconnectFirestore, recoverIfSdkCrashed } from './firestore';
import { reportError } from './errorReporting';
import { setPageUnloading } from './pageLifecycle';
import { flushPersistedState } from './storePersistence';

// Keeps the Firestore realtime connection alive across the lifecycle events that
// routinely put a mobile PWA to sleep.
//
// When a phone is locked or the app is backgrounded, the browser suspends the
// Firestore connection. It does not reliably re-establish on resume, which
// leaves the onSnapshot listeners silent — so changes made on another device
// (e.g. a shopping-list item checked off on a partner's phone) never arrive
// until a full reload. Coming back after STALE_AFTER_MS or more in the background
// therefore opens a new connection (reconnectFirestore, ADR 0030). A shorter
// absence leaves the connection alone, and the SDK reconnects by itself on the
// browser's `online` event.
//
// A resume commonly fires several signals at once (focus AND visibilitychange),
// so the burst is coalesced into a single check on the next tick.

/** How long in the background before the connection is assumed dead. */
export const STALE_AFTER_MS = 5_000;

let started = false;

export function startConnectivityManager(): () => void {
  if (started || typeof window === 'undefined') return () => {};
  started = true;

  // When the app went to the background; null once a return has been handled.
  let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null;
  let returnTimer: ReturnType<typeof setTimeout> | null = null;
  const onReturn = () => {
    if (returnTimer !== null || document.visibilityState === 'hidden') return;
    returnTimer = setTimeout(() => {
      returnTimer = null;
      // Hidden again already: keep hiddenAt for the next time the app is opened.
      if (hiddenAt === null || document.visibilityState === 'hidden') return;
      const away = Date.now() - hiddenAt;
      hiddenAt = null;
      if (away >= STALE_AFTER_MS) reconnectFirestore();
    }, 250);
  };

  // Being backgrounded or closed: save the store to this device now, as saves
  // are otherwise delayed slightly. Changes for the server have already been
  // sent, or are queued in Firestore's IndexedDB and replay on relaunch.
  const onLeaving = () => {
    hiddenAt ??= Date.now();
    void flushPersistedState();
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') onReturn();
    else onLeaving();
  };

  // Fatal Firestore SDK crashes ("INTERNAL ASSERTION FAILED") are thrown from
  // the SDK's internal scheduler, so they surface as uncaught errors or
  // unhandled rejections rather than through any of our own catch handlers.
  // Detect them here and restart the app (see recoverIfSdkCrashed) — without
  // this, sync stays silently dead until the user force-closes the app.
  // Every uncaught error is also reported (ADR 0025); a crash the reload
  // recovers from is still reported, tagged as an SDK crash.
  const onWindowError = (e: ErrorEvent) => {
    const err: unknown = e.error ?? e.message;
    void reportError(err, 'window.error');
    recoverIfSdkCrashed(err);
  };
  const markUnloading = () => setPageUnloading(true);
  const markAlive = () => setPageUnloading(false);
  const onUnhandledRejection = (e: PromiseRejectionEvent) => {
    void reportError(e.reason, 'window.unhandledrejection');
    recoverIfSdkCrashed(e.reason);
  };

  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('error', onWindowError);
  window.addEventListener('unhandledrejection', onUnhandledRejection);
  // pagehide is the most reliable "app is going away" signal on mobile Safari,
  // where it can fire without a preceding visibilitychange when the PWA is
  // swiped away.
  window.addEventListener('pagehide', onLeaving);
  // Once the page starts going away, an SDK crash from its streams being torn
  // down is not a crash to recover from (ADR 0027), and its report says the page
  // was unloading (#306); a page restored from the back/forward cache is alive
  // again.
  window.addEventListener('beforeunload', markUnloading);
  window.addEventListener('pagehide', markUnloading);
  window.addEventListener('pageshow', markAlive);

  return () => {
    window.removeEventListener('focus', onReturn);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('error', onWindowError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
    window.removeEventListener('pagehide', onLeaving);
    window.removeEventListener('beforeunload', markUnloading);
    window.removeEventListener('pagehide', markUnloading);
    window.removeEventListener('pageshow', markAlive);
    if (returnTimer !== null) clearTimeout(returnTimer);
    started = false;
  };
}
