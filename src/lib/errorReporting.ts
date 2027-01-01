import { auth } from './firebase';
import { authedFetch, NetworkError } from './apiClient';

// Sends errors from the app to /api/log-client-error (ADR 0025), so the owner
// can see in the Vercel logs what broke on a user's phone. A report holds only
// the error's message (500 characters), its stack (2 KB), a fixed context
// label from our code and an optional tag: never recipe text, props or state.
// An SDK crash also says whether the page was unloading at the time.
// The server scrubs it again before logging.
//
// Best-effort and never queued: development and test builds, a signed-out
// user, an offline device and expected network failures send nothing, and at
// most 10 reports go out per page load, only one of them a Firestore SDK
// crash. It never throws.

export const MAX_REPORTS_PER_SESSION = 10;
const MAX_MESSAGE = 500;
const MAX_STACK = 2048;
const MAX_BODY_BYTES = 4000;

/** A Firestore SDK crash the app recovers from by reloading (see recoverIfSdkCrashed). */
export const SDK_CRASH_TAG = 'firestore-sdk-crash';

let sent = 0;
// One SDK crash throws from every listener at once: report it once per page, so
// it doesn't use up the page's budget and hide what fails next (ADR 0027).
let crashReported = false;

// True once this page has started to unload (a reload, a deploy's update, or
// leaving the app), so a crash report says whether it came from the page going
// away or the one just loaded. A page restored from the back/forward cache, or
// still here after a cancelled `beforeunload`, is live again: `pageshow` clears
// it for the first; the second stays marked, which is rare enough to accept.
let pageUnloading = false;
if (typeof window !== 'undefined') {
  const markUnloading = () => { pageUnloading = true; };
  window.addEventListener('pagehide', markUnloading);
  window.addEventListener('beforeunload', markUnloading);
  window.addEventListener('pageshow', () => { pageUnloading = false; });
}

/** For tests: reset the per-session cap and the unloading flag. */
export function resetErrorReporting(): void {
  sent = 0;
  crashReported = false;
  pageUnloading = false;
}

// Failures of the connection rather than the app: nothing to fix, and they
// would use up the session's reports.
function isExpectedNetworkError(err: unknown, message: string): boolean {
  if (err instanceof NetworkError) return true;
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  if (code === 'unavailable' || code === 'auth/network-request-failed') return true;
  return /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?)$/.test(message);
}

// Noise the browser raises that isn't an error in our code.
const IGNORED = [/^Script error\.?$/, /^ResizeObserver loop/];

function describe(err: unknown): { message: string; stack?: string } {
  if (err instanceof Error) return { message: `${err.name}: ${err.message}`, stack: err.stack };
  if (typeof err === 'string') return { message: err.slice(0, 200) };
  // Never serialise other values: a rejected object could be a recipe.
  return { message: `non-error: ${Object.prototype.toString.call(err)}` };
}

const byteLength = (s: string) => new TextEncoder().encode(s).length;

/**
 * Reports an unexpected error. `context` is a short fixed label naming where it
 * happened (e.g. `store.switchScope`), never data. Fire and forget.
 */
export async function reportError(err: unknown, context: string, tag?: string): Promise<void> {
  try {
    if (!import.meta.env.PROD) return;
    if (sent >= MAX_REPORTS_PER_SESSION) return;
    const { message: rawMessage, stack: rawStack } = describe(err);
    const bare = err instanceof Error ? err.message : rawMessage;
    if (isExpectedNetworkError(err, bare) || IGNORED.some((re) => re.test(bare))) return;
    const user = auth?.currentUser;
    if (!user) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const crashTag = `${rawMessage}\n${rawStack ?? ''}`.includes('INTERNAL ASSERTION FAILED') ? SDK_CRASH_TAG : undefined;
    if (crashTag) {
      if (crashReported) return;
      crashReported = true;
    }
    const message = rawMessage.slice(0, MAX_MESSAGE);
    let stack = rawStack?.slice(0, MAX_STACK);
    const finalTag = tag ?? crashTag;
    const body = () => JSON.stringify({
      message,
      context,
      ...(stack && { stack }),
      ...(finalTag && { tag: finalTag }),
      ...(finalTag === SDK_CRASH_TAG && { pageUnloading }),
    });
    // Multi-byte text can push a report past the server's 4 KB limit; trim the stack.
    while (stack && byteLength(body()) > MAX_BODY_BYTES) stack = stack.slice(0, Math.floor(stack.length * 0.75));

    sent++;
    await authedFetch(user, '/api/log-client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body(),
      // Survives the reload that follows an SDK crash.
      keepalive: true,
    });
  } catch {
    // Reporting must never cause an error of its own.
  }
}
