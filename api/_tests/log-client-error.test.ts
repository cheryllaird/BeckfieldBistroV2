import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const getUser = vi.fn();
vi.mock('../_utils/auth.js', () => ({ getUser: (req: VercelRequest) => getUser(req) }));

import handler from '../log-client-error';
import { REPORT_LIMIT } from '../_utils/clientErrorRules';

const EMAIL = 'cook@example.com';
let uidCounter = 0;

function makeRes() {
  const res = { status: vi.fn(), json: vi.fn(), end: vi.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  res.end.mockReturnValue(res);
  return res;
}

function call(method: string, body: unknown, uid: string | null, headers: Record<string, string> = {}) {
  getUser.mockResolvedValue(uid ? { uid, email: EMAIL, name: 'Cook' } : null);
  const res = makeRes();
  const req = {
    method,
    headers: { authorization: 'Bearer tok', 'x-vercel-id': 'lhr1::abc-123', 'content-length': '300', ...headers },
    body,
  } as unknown as VercelRequest;
  return handler(req, res as unknown as VercelResponse).then(() => res);
}

let uid: string;
let error: ReturnType<typeof vi.spyOn>;
let log: ReturnType<typeof vi.spyOn>;
const report = { message: 'TypeError: boom', context: 'render', stack: 'at App (https://x.app/assets/index-a1.js:1:2)' };

beforeEach(() => {
  // A fresh caller per test: the rate limiter lives for the module's life.
  uid = `uidSecret${++uidCounter}abcdefghijklmnop`;
  getUser.mockReset();
  vi.stubEnv('LOG_UID_SALT', 'salt');
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  for (const spy of [error, log]) {
    const all = JSON.stringify(spy.mock.calls);
    expect(all).not.toContain(uid);
    expect(all).not.toContain(EMAIL);
  }
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/log-client-error', () => {
  it('405s for other methods without checking auth', async () => {
    const res = await call('GET', report, uid);
    expect(res.status).toHaveBeenCalledWith(405);
    expect(getUser).not.toHaveBeenCalled();
  });

  it('401s without a valid token and logs nothing', async () => {
    const res = await call('POST', report, null);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(error).not.toHaveBeenCalled();
  });

  it('logs one scrubbed JSON line per report and answers 204', async () => {
    const res = await call('POST', { ...report, message: `Error: no access for ${EMAIL} on ${uid}` }, uid);
    expect(res.status).toHaveBeenCalledWith(204);
    expect(error).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(error.mock.calls[0][0]));
    expect(line).toMatchObject({
      level: 'error',
      endpoint: 'log-client-error',
      requestId: 'lhr1::abc-123',
      source: 'client',
      context: 'render',
      stack: report.stack,
    });
    expect(line.uidHash).toMatch(/^[\w-]{16}$/);
    expect(line.error).toBe('Error: no access for [redacted] on [redacted]');
  });

  it.each([true, false])('logs pageUnloading: %s from an SDK-crash report', async (pageUnloading) => {
    const res = await call('POST', { ...report, tag: 'firestore-sdk-crash', pageUnloading }, uid);
    expect(res.status).toHaveBeenCalledWith(204);
    expect(JSON.parse(String(error.mock.calls[0][0]))).toMatchObject({ tag: 'firestore-sdk-crash', pageUnloading });
  });

  it('413s a body over 4 KB, by declared length or by content', async () => {
    const big = await call('POST', report, uid, { 'content-length': '5000' });
    expect(big.status).toHaveBeenCalledWith(413);
    const multiByte = await call('POST', { ...report, stack: '€'.repeat(1500) }, uid);
    expect(multiByte.status).toHaveBeenCalledWith(413);
    expect(error).not.toHaveBeenCalled();
  });

  it('413s a body with no declared length', async () => {
    const res = await call('POST', report, uid, { 'content-length': '' });
    expect(res.status).toHaveBeenCalledWith(413);
  });

  it('400s a malformed report', async () => {
    const res = await call('POST', { ...report, recipe: 'Beef stew' }, uid);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(error).not.toHaveBeenCalled();
  });

  it('drops reports over the per-user limit with 204', async () => {
    for (let i = 0; i < REPORT_LIMIT + 3; i++) {
      const res = await call('POST', report, uid);
      expect(res.status).toHaveBeenCalledWith(204);
    }
    expect(error).toHaveBeenCalledTimes(REPORT_LIMIT);
  });
});
