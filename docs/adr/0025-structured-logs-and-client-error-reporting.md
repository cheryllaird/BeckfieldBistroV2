# 0025. Report client errors to `/api/log-client-error` and log every API call as scrubbed JSON

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Cheryl Laird (PR reviewer)
- **PR:** see issue #280

## Context

When something broke on a user's phone the owner couldn't see it. Client errors stayed in the
browser console, a render crash left a blank screen, and `src/store/index.ts` swallowed many
failures with `.catch(() => {})`. Server logs in `api/` were free-text `console.*` lines that
couldn't be matched to a request or a user, and `api/extract-recipe.ts` logged up to 500
characters of raw Gemini output, which can hold recipe text. The owner ruled out a vendor such as
Sentry and any Firestore storage for errors. Vercel already keeps function logs, only briefly
(about 1 hour on Hobby, 1 day on Pro).

## Decision

- **Server logs:** every `api/` handler logs through `createLogger(req, endpoint)` in
  `api/_utils/log.ts`. Each call writes one JSON line: `level`, `endpoint`, `requestId` (from
  `x-vercel-id`), `uidHash`, `msg` and named fields. `uidHash` is a 16-character HMAC-SHA256 of
  the uid salted with the `LOG_UID_SALT` env var; when that isn't set it's left out, never replaced
  with the raw uid. `/api/track` doesn't add it, so usage counters stay anonymous (ADR 0022).
- **Scrubbing:** `scrub()` removes emails, `AIza…` keys, bearer tokens and JWTs, URL paths and
  queries (keeping the origin, and `/assets/*.js` paths so stack frames stay readable), UUIDs and
  20+ character mixed letter-and-digit ids, plus the caller's own uid and email. It runs on `msg`
  and on every string field. Errors are logged as name and message, never stack or properties.
  Model output is logged as its length and a parse-error shape, never the text.
- **Endpoint contract:** `POST /api/log-client-error`, authenticated with `getUser` (401). Body
  `{ message, context, stack?, tag?, pageUnloading? }` and no other keys (400); `message` ≤ 500
  characters, `stack` ≤ 2048, `context` and `tag` short labels, `pageUnloading` a boolean (#306). Over 4 KB by `Content-Length` or JSON size,
  or no `Content-Length` at all, is 413. Each report becomes one `level: error` line with `source: client`. A best-effort in-memory
  limit (20 reports per user per 10 minutes per function instance) drops the rest; both answer
  204. Nothing is stored.
- **Client:** `reportError(err, context, tag?)` in `src/lib/errorReporting.ts` sends through
  `authedFetch` with `keepalive`. It sends nothing in development or test builds, when signed
  out or offline, for expected network errors, or after 10 reports per page load. No queue.
  Callers: the top-level `ErrorBoundary` (`src/components/ErrorBoundary.tsx`, with a reload
  screen), the window `error` and `unhandledrejection` handlers in `src/lib/connectivity.ts`,
  `logFirestoreError` in `src/lib/firestore.ts`, and the store's background tasks. Firestore SDK
  crashes the app recovers from are still reported, tagged `firestore-sdk-crash` and carrying
  `pageUnloading`: true when the page was already going away (`pagehide` or `beforeunload`).

## Consequences

- The owner must add `LOG_UID_SALT` in Vercel for logs to be linkable by user; without it they
  still work, unlinked. Rotating the salt breaks linking across the change, which is acceptable.
- Retention is Vercel's, so account deletion (ADR 0011) needs no extra step: logs are gone within
  about a day. A log drain would change that and need its own retention and deletion story.
- New `api/` code must log through `createLogger`, never `console.*` with content. New
  silent catches in the store should call `reportError` or say why ignoring is safe.
- Reports are capped and dropped offline, so the logs show that something breaks, not how often.
- The rate limit is per function instance and per account, like `/api/track`'s: someone with many
  throwaway accounts could still flood the logs. Revisit if that happens.

## Alternatives considered

- **Sentry or another vendor:** better tooling, but a new processor for personal data and a
  dependency the owner ruled out for v1.
- **Store errors in Firestore:** durable and queryable, but needs retention, rules and deletion
  work; out of scope.
- **Queue reports offline:** catches more, but stores error text on the device and adds code
  for little gain; the same choice as ADR 0022.
- **Log the raw uid:** simplest to search, but would put a stable identifier in every log line.
