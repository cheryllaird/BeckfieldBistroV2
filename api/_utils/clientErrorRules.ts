// Pure validation for api/log-client-error.ts (ADR 0025), free of Firebase so it
// can be unit-tested. A report carries a short error message, a stack, a fixed
// context label chosen by the app's code, an optional tag and, for a Firestore
// SDK crash, whether the page was unloading (a boolean). Nothing else is
// accepted: no recipe text, props, state or URLs beyond what a stack contains,
// and the handler scrubs those too.

export const MAX_REPORT_BYTES = 4096;
export const MAX_MESSAGE = 500;
export const MAX_STACK = 2048;

/** Reports one signed-in user may send to one function instance per window. */
export const REPORT_LIMIT = 20;
export const REPORT_WINDOW_MS = 10 * 60_000;

const ALLOWED_KEYS = new Set(['message', 'stack', 'context', 'tag', 'pageUnloading']);
const LABEL = /^[A-Za-z][\w.:-]{0,63}$/;

export interface ClientErrorReport {
  message: string;
  stack?: string;
  context: string;
  tag?: string;
  /** Whether the page was being unloaded when the error happened. */
  pageUnloading?: boolean;
}

/** The body's size in bytes as JSON; Infinity when it can't be serialised. */
export function bodySize(body: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(body ?? null), 'utf8');
  } catch {
    return Infinity;
  }
}

/**
 * The report the body describes, or null for anything malformed: a non-object,
 * unknown keys, a missing message, oversized fields, a context/tag that isn't
 * a short label or a pageUnloading that isn't a boolean.
 */
export function parseClientError(body: unknown): ClientErrorReport | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (!keys.every((k) => ALLOWED_KEYS.has(k))) return null;
  const { message, stack, context, tag, pageUnloading } = body as Record<string, unknown>;
  if (typeof message !== 'string' || !message || message.length > MAX_MESSAGE) return null;
  if (typeof context !== 'string' || !LABEL.test(context)) return null;
  if (stack !== undefined && (typeof stack !== 'string' || stack.length > MAX_STACK)) return null;
  if (tag !== undefined && (typeof tag !== 'string' || !LABEL.test(tag))) return null;
  if (pageUnloading !== undefined && typeof pageUnloading !== 'boolean') return null;
  return {
    message,
    context,
    ...(stack ? { stack } : {}),
    ...(tag ? { tag } : {}),
    ...(pageUnloading === undefined ? {} : { pageUnloading }),
  };
}
