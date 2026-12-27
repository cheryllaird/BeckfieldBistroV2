import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Vercel deploys every file directly in api/ as a function, tests included,
// and the Hobby plan allows 12 per deployment: a 13th fails the deploy while
// lint, tests and build all pass. Keep tests in api/_tests/ and helpers in
// api/_utils/ (underscore folders aren't deployed).
const MAX_FUNCTIONS = 12;

describe('api/ functions', () => {
  it(`stays within Vercel's ${MAX_FUNCTIONS}-function limit, with no tests deployed as functions`, () => {
    const dir = fileURLToPath(new URL('..', import.meta.url));
    const files = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.[cm]?[jt]s$/.test(e.name))
      .map((e) => e.name);
    expect(files.filter((f) => f.includes('.test.'))).toEqual([]);
    expect(files.length).toBeLessThanOrEqual(MAX_FUNCTIONS);
  });
});
