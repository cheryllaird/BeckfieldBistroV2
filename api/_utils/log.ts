import { createHmac } from 'node:crypto';
import type { VercelRequest } from '@vercel/node';

// Structured, scrubbed server logs (ADR 0025). Every api/ handler logs through
// createLogger, which writes one JSON line per call to the Vercel runtime log:
//
//   {"level":"error","endpoint":"bistro","requestId":"lhr1::…","uidHash":"…","msg":"…",…}
//
// `requestId` comes from Vercel's x-vercel-id header, so a line can be matched
// to the request in the Vercel dashboard. `uidHash` is a salted HMAC of the
// caller's uid (LOG_UID_SALT); without the salt it is left out rather than
// logging something reversible. Messages and string fields are scrubbed of
// emails, API keys, bearer tokens, URL paths and queries, long opaque ids and
// any value passed to `redact` (the uid, the email). Never log recipe text,
// model output or request bodies: log lengths and error messages instead.

type LogFields = Record<string, string | number | boolean | undefined>;

export interface Logger {
  info(msg: string, fields?: LogFields): void;
  error(msg: string, err?: unknown, fields?: LogFields): void;
  /** Tags later lines with the caller's hashed uid and redacts the raw values. */
  setUser(uid: string, email?: string): void;
  /** Removes this exact value from later lines, e.g. a public link's token. */
  redact(value: string): void;
}

const MAX_FIELD = 2048;

// A script under the app's own /assets/ keeps its path: it is a file name, not
// user data, and a stack frame is useless without it.
const ASSET_PATH = /^\/assets\/[\w.-]+\.m?js(?::\d+){0,2}\)?$/;

const PATTERNS: [RegExp, string | ((m: string, ...g: string[]) => string)][] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [token]'],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[token]'],
  [/AIza[0-9A-Za-z_-]{20,}/g, '[key]'],
  [/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}/g, '[email]'],
  [
    // Any scheme (chrome-extension:// too); everything after the host up to the
    // next whitespace goes, so a quote or bracket can't end the path early.
    /(?<![A-Za-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/[^\s/?#"'<>()]+)(\S*)/gi,
    (_m, origin: string, rest: string) => (rest && !ASSET_PATH.test(rest) ? `${origin}/[path]` : origin + rest),
  ],
  [/(?<![\w/.-])(www\.[A-Za-z0-9.-]+)[/?#]\S*/gi, '$1/[path]'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]'],
  // Firebase uids, Firestore doc ids and similar: 20+ letters and digits, mixed.
  [/\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{20,}\b/g, '[id]'],
];

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Removes personal data and secrets from free text before it is logged.
 * `redact` lists exact values to remove as well (e.g. the caller's uid).
 */
export function scrub(text: string, redact: readonly string[] = []): string {
  let out = text;
  for (const value of redact) {
    if (value.length >= 4) out = out.replace(new RegExp(escapeRegExp(value), 'gi'), '[redacted]');
  }
  for (const [re, replacement] of PATTERNS) {
    out = typeof replacement === 'string' ? out.replace(re, replacement) : out.replace(re, replacement);
  }
  return out;
}

/** Salted, truncated HMAC of a uid; undefined when LOG_UID_SALT isn't set. */
export function hashUid(uid: string, salt = process.env.LOG_UID_SALT): string | undefined {
  if (!salt) return undefined;
  return createHmac('sha256', salt).update(uid).digest('base64url').slice(0, 16);
}

function requestIdOf(req: VercelRequest): string | undefined {
  const raw = req.headers?.['x-vercel-id'];
  const id = Array.isArray(raw) ? raw[0] : raw;
  // Vercel's id is region and request tokens joined by "::"; anything else is dropped.
  return typeof id === 'string' && /^[\w:.-]{1,128}$/.test(id) ? id : undefined;
}

/** The error's class name and scrubbed message, never its stack or properties. */
export function describeError(err: unknown, redact: readonly string[] = []): { errorName?: string; error: string } {
  if (err instanceof Error) {
    return { errorName: err.name, error: scrub(err.message, redact).slice(0, MAX_FIELD) };
  }
  return { error: scrub(String(err), redact).slice(0, MAX_FIELD) };
}

export function createLogger(req: VercelRequest, endpoint: string): Logger {
  const requestId = requestIdOf(req);
  let uidHash: string | undefined;
  let redact: string[] = [];

  const clean = (fields: LogFields = {}): LogFields =>
    Object.fromEntries(
      Object.entries(fields)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, typeof v === 'string' ? scrub(v, redact).slice(0, MAX_FIELD) : v]),
    );

  const write = (level: 'info' | 'error', msg: string, fields: LogFields) => {
    // Fixed keys last, so a field can never overwrite them.
    const line = JSON.stringify({
      ...clean(fields),
      level,
      endpoint,
      ...(requestId && { requestId }),
      ...(uidHash && { uidHash }),
      msg: scrub(msg, redact).slice(0, MAX_FIELD),
    });
    if (level === 'error') console.error(line);
    else console.log(line);
  };

  return {
    info: (msg, fields = {}) => write('info', msg, fields),
    error: (msg, err, fields = {}) =>
      write('error', msg, err === undefined ? fields : { ...describeError(err, redact), ...fields }),
    setUser(uid, email) {
      uidHash = hashUid(uid);
      redact = [...redact, uid, ...(email ? [email] : [])];
    },
    redact(value) {
      redact = [...redact, value];
    },
  };
}
