// Recency-based reconcile helpers used by the store's snapshot listeners and
// pantry writes. Pure functions, no store state.
import type { PantryItem, Recipe } from '../types';

// Reconciles an incoming Firestore snapshot with the current local copy of a
// collection, resolving per-item conflicts by recency (`updatedAt`). This is the
// fix for "I changed something, reopened, and the change was gone": the realtime
// listener used to replace local state wholesale, so a stale snapshot — e.g. the
// server hadn't yet received an edit made while the mobile connection was dormant
// — would clobber the correct local state and then re-persist the stale data
// over it.
//
// Used for recipes, meal entries and pantry items. The shopping list — the
// collection two devices actually edit concurrently — uses the stronger
// field-level merge in lib/shoppingSync.ts instead.
//
// Rules:
//  • An item present on both sides keeps whichever copy has the newer
//    `updatedAt`. A locally-newer item (an unsynced edit) wins and is collected
//    in `toResend` so it gets pushed back to the server and both sides converge.
//  • Items only in the snapshot are taken as-is (created/edited on another
//    device, or confirmed by the server).
//  • Items only in the local copy are dropped — matching the previous
//    replace-everything behaviour, so an item deleted on another device stays
//    deleted rather than resurrecting. Genuinely unsynced local additions are
//    still present in the snapshot because Firestore's persistent cache replays
//    pending writes, so they are not lost here. Writes a crashed SDK refused
//    never reached that cache; replayUnsentWrites (lib/unsentWrites.ts, ADR
//    0019) re-sends them before the listeners attach, so the same holds.
//
// `updatedAt` is compared as a number with missing treated as 0, so a stamped
// local edit always beats an older un-stamped server copy.
export function reconcileByRecency<T extends { id: string }>(
  incoming: T[],
  local: T[],
  timeOf: (item: T) => number,
): { merged: T[]; toResend: T[] } {
  const localById = new Map(local.map((i) => [i.id, i]));
  const toResend: T[] = [];
  const merged = incoming.map((inc) => {
    const loc = localById.get(inc.id);
    if (loc && timeOf(loc) > timeOf(inc)) {
      toResend.push(loc);
      return loc;
    }
    return inc;
  });
  return { merged, toResend };
}

// Time accessors for reconcileByRecency. Most collections stamp a numeric epoch
// in `updatedAt`; recipes carry an ISO-8601 `updatedAt` string (set on every
// save), so parse it. Missing/unparseable stamps sort oldest (0).
export const byUpdatedAt = (i: { updatedAt?: number }) => i.updatedAt ?? 0;
export const byUpdatedAtISO = (r: Recipe) => {
  const t = Date.parse(r.updatedAt);
  return Number.isNaN(t) ? 0 : t;
};

// Stamps `updatedAt` on items whose synced content actually changed, so the
// recency-based reconcile above (reconcileByRecency) can tell a real edit from an untouched item.
// `contentEqual` defines what counts as a change for the collection; pure
// reordering is deliberately excluded by its callers, because order is carried
// by the `order` field and a snapshot that only differs in order ties on
// `updatedAt`, so the incoming (server) ordering is taken.
export function stampChanged<T extends { id: string; updatedAt?: number }>(
  prev: T[],
  next: T[],
  now: number,
  contentEqual: (a: T, b: T) => boolean,
): T[] {
  const prevById = new Map(prev.map((i) => [i.id, i]));
  return next.map((item) => {
    const before = prevById.get(item.id);
    if (before && contentEqual(before, item)) return item;
    return { ...item, updatedAt: now };
  });
}

export const pantryContentEqual = (a: PantryItem, b: PantryItem) =>
  a.name === b.name &&
  a.normalizedName === b.normalizedName &&
  a.category === b.category &&
  (a.inStock !== false) === (b.inStock !== false);
