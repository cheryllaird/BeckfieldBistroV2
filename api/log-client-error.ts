import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getUser } from './_utils/auth.js';
import { createLogger, hashUid } from './_utils/log.js';
import { createRateLimiter } from './_utils/trackRules.js';
import {
  bodySize,
  MAX_REPORT_BYTES,
  parseClientError,
  REPORT_LIMIT,
  REPORT_WINDOW_MS,
} from './_utils/clientErrorRules.js';

// POST /api/log-client-error — an error from the app on a user's device
// (ADR 0025). Body: { message, context, stack?, tag?, pageUnloading? }
// (clientErrorRules.ts).
// Writes one scrubbed JSON line to the Vercel runtime log and stores nothing.
// Answers 204 whether the report was logged or dropped by the rate limit.

export const config = { api: { bodyParser: { sizeLimit: '8kb' } } };

const allow = createRateLimiter(REPORT_LIMIT, REPORT_WINDOW_MS);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const log = createLogger(req, 'log-client-error');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  log.setUser(user.uid, user.email);

  // A body without a declared length (chunked) is refused too, so nothing
  // larger than the limit is ever accepted.
  const rawLength = req.headers['content-length'];
  const declared = rawLength ? Number(rawLength) : NaN;
  if (!(declared <= MAX_REPORT_BYTES) || bodySize(req.body) > MAX_REPORT_BYTES) {
    return res.status(413).json({ error: 'Report too large' });
  }
  const report = parseClientError(req.body);
  if (!report) return res.status(400).json({ error: 'Invalid report' });

  // The limiter key is a hash, never the uid itself.
  if (!allow(hashUid(user.uid, 'rate-limit') ?? user.uid)) return res.status(204).end();

  log.error('client error', undefined, {
    source: 'client',
    context: report.context,
    tag: report.tag,
    pageUnloading: report.pageUnloading,
    error: report.message,
    stack: report.stack,
  });
  return res.status(204).end();
}
