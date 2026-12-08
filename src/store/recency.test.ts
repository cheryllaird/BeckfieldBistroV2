import { describe, expect, it } from 'vitest';
import { makeRecipe } from '../test/factories';
import {
  byUpdatedAt,
  byUpdatedAtISO,
  reconcileByRecency,
} from './recency';

type Item = { id: string; v: string; updatedAt?: number };

describe('reconcileByRecency', () => {
  it('keeps a locally-newer copy and queues it for resend', () => {
    const { merged, toResend } = reconcileByRecency<Item>(
      [{ id: 'a', v: 'server', updatedAt: 1 }],
      [{ id: 'a', v: 'local', updatedAt: 2 }],
      byUpdatedAt,
    );
    expect(merged).toEqual([{ id: 'a', v: 'local', updatedAt: 2 }]);
    expect(toResend).toEqual([{ id: 'a', v: 'local', updatedAt: 2 }]);
  });

  it('takes the incoming copy on a tie or when it is newer', () => {
    const { merged, toResend } = reconcileByRecency<Item>(
      [
        { id: 'a', v: 'server', updatedAt: 2 },
        { id: 'b', v: 'server', updatedAt: 5 },
      ],
      [
        { id: 'a', v: 'local', updatedAt: 2 },
        { id: 'b', v: 'local', updatedAt: 3 },
      ],
      byUpdatedAt,
    );
    expect(merged.map((i) => i.v)).toEqual(['server', 'server']);
    expect(toResend).toEqual([]);
  });

  it('takes snapshot-only items and drops local-only items', () => {
    const { merged } = reconcileByRecency<Item>(
      [{ id: 'new', v: 'server' }],
      [{ id: 'gone', v: 'local', updatedAt: 9 }],
      byUpdatedAt,
    );
    expect(merged).toEqual([{ id: 'new', v: 'server' }]);
  });

  it('lets a stamped local edit beat an un-stamped server copy', () => {
    const { merged } = reconcileByRecency<Item>(
      [{ id: 'a', v: 'server' }],
      [{ id: 'a', v: 'local', updatedAt: 1 }],
      byUpdatedAt,
    );
    expect(merged[0].v).toBe('local');
  });
});

describe('byUpdatedAtISO', () => {
  it('parses ISO stamps and treats unparseable ones as 0', () => {
    expect(byUpdatedAtISO(makeRecipe({ updatedAt: '2026-01-01T00:00:00.000Z' }))).toBe(
      Date.parse('2026-01-01T00:00:00.000Z'),
    );
    expect(byUpdatedAtISO(makeRecipe({ updatedAt: 'nope' }))).toBe(0);
  });
});
