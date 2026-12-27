import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest } from '@vercel/node';
import { createLogger, describeError, hashUid, scrub } from './log';

const UID = 'Xk3d9QmA7bLpR2sT5vWy8zNc1eFg';
// A fake key, assembled at runtime so secret scanners don't flag the fixture.
const FAKE_KEY = ['AIza', 'SyD-1234567890', 'abcdefghijklmnopqrstu'].join('');

describe('scrub', () => {
  it('removes emails, API keys, bearer tokens, URL paths and queries, and uids', () => {
    const input = [
      'user cook.person+tag@example.co.uk failed',
      `key=${FAKE_KEY}`,
      'Authorization: Bearer abc.def-ghi_jkl',
      'jwt eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl',
      'fetching https://www.example.com/recipes/secret-stew?token=abc123&u=me#frag',
      `path users/${UID}/meta/profile`,
      'doc 4f8b2c1e-9a7d-4e3b-8c6f-0123456789ab',
    ].join('\n');
    const out = scrub(input);
    for (const leaked of [
      'cook.person+tag@example.co.uk',
      FAKE_KEY,
      'abc.def-ghi_jkl',
      'eyJhbGciOiJSUzI1NiJ9',
      '/recipes/secret-stew',
      'token=abc123',
      'secret-stew',
      UID,
      '4f8b2c1e-9a7d-4e3b-8c6f-0123456789ab',
    ]) {
      expect(out).not.toContain(leaked);
    }
    expect(out).toContain('https://www.example.com');
  });

  it.each([
    ["https://site.example/r/a'b?token=xyz", 'token=xyz'],
    ['xhttps://host.example/secret?q=1', 'secret'],
    ['chrome-extension://abcdef/content/inject.js', 'inject.js'],
    ['see www.example.com/private/page?q=1 now', 'private'],
  ])('removes the path and query of %s', (input, leaked) => {
    expect(scrub(input)).not.toContain(leaked);
  });

  it('removes values passed to redact, whatever their shape', () => {
    expect(scrub('denied for short-uid-1 (SHORT-UID-1)', ['short-uid-1'])).toBe('denied for [redacted] ([redacted])');
  });

  it('keeps stack frames for the app’s own scripts', () => {
    const frame = 'at fn (https://beckfield.app/assets/index-BdK3f9xQ.js:12:345)';
    expect(scrub(frame)).toBe(frame);
  });

  it('leaves ordinary text alone', () => {
    const text = "TypeError: Cannot read properties of undefined (reading 'title')";
    expect(scrub(text)).toBe(text);
  });
});

describe('hashUid', () => {
  it('is stable for one salt, differs across salts and never contains the uid', () => {
    const a = hashUid(UID, 'salt-a');
    expect(a).toBe(hashUid(UID, 'salt-a'));
    expect(a).not.toBe(hashUid(UID, 'salt-b'));
    expect(a).toHaveLength(16);
    expect(a).not.toContain(UID);
  });

  it('is undefined without a salt', () => {
    expect(hashUid(UID, '')).toBeUndefined();
    expect(hashUid(UID, undefined)).toBeUndefined();
  });
});

describe('describeError', () => {
  it('keeps the name and scrubbed message, never the stack', () => {
    const err = new Error('no access for cook@example.com');
    expect(describeError(err)).toEqual({ errorName: 'Error', error: 'no access for [email]' });
  });
});

describe('createLogger', () => {
  let log: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;
  const req = (headers: Record<string, string> = {}) => ({ headers }) as unknown as VercelRequest;
  const lines = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((c: unknown[]) => JSON.parse(String(c[0])));

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('redacts values added along the way, and keeps doing so after setUser', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const logger = createLogger({ headers: {} } as never, 'x');
    logger.redact('ab-cd_ef-token');
    logger.setUser(UID);
    logger.info('failed on publicRecipes/ab-cd_ef-token');
    expect(log.mock.calls[0][0]).not.toContain('ab-cd_ef-token');
    log.mockRestore();
  });

  it('writes one JSON line with the endpoint, request id and hashed uid', () => {
    vi.stubEnv('LOG_UID_SALT', 'test-salt');
    const logger = createLogger(req({ 'x-vercel-id': 'lhr1::iad1::abcde-1700000000000-0123' }), 'bistro');
    logger.setUser(UID, 'cook@example.com');
    logger.info('hello', { count: 3, note: `for ${UID}` });

    expect(lines(log)).toEqual([
      {
        level: 'info',
        endpoint: 'bistro',
        requestId: 'lhr1::iad1::abcde-1700000000000-0123',
        uidHash: hashUid(UID, 'test-salt'),
        msg: 'hello',
        count: 3,
        note: 'for [redacted]',
      },
    ]);
  });

  it('omits uidHash when LOG_UID_SALT is missing, and never logs the uid', () => {
    vi.stubEnv('LOG_UID_SALT', '');
    const logger = createLogger(req(), 'bistro');
    logger.setUser(UID);
    logger.error('failed', new Error(`missing doc bistros/${UID}`));

    const [line] = lines(error);
    expect(line).not.toHaveProperty('uidHash');
    expect(line).not.toHaveProperty('requestId');
    expect(line).toMatchObject({ level: 'error', msg: 'failed', errorName: 'Error' });
    expect(JSON.stringify(error.mock.calls)).not.toContain(UID);
  });

  it('never lets a field overwrite the fixed keys', () => {
    createLogger(req(), 'track').info('real', { level: 'error', endpoint: 'fake', msg: 'fake' });
    expect(lines(log)[0]).toMatchObject({ level: 'info', endpoint: 'track', msg: 'real' });
  });

  it('drops a malformed request id', () => {
    createLogger(req({ 'x-vercel-id': 'bad id\n{"level":"x"}' }), 'track').info('x');
    expect(lines(log)[0]).not.toHaveProperty('requestId');
  });
});
