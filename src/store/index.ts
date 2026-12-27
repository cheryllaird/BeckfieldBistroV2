import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { signOut as firebaseSignOut } from 'firebase/auth';
import type { User as FirebaseUser } from 'firebase/auth';
import { auth } from '../lib/firebase';
import { idbStorage } from '../lib/idbStorage';
import { createMemoryStorage, isDevPreview } from '../lib/devPreview';
import { LEGAL } from '../lib/legal';
import { shouldShowTipPrompt } from '../lib/tips';
import { clearFirestoreCache, deleteAccountOnServer } from '../lib/account';
import {
  subscribeToUserData,
  replayUnsentWrites,
  saveRecipe,
  deleteRecipeDoc,
  saveRecipePages,
  loadRecipePages as fetchRecipePages,
  saveMealEntry,
  deleteMealEntryDoc,
  patchShoppingItems,
  deleteShoppingItemDoc,
  savePantryItem,
  savePantryItems,
  deletePantryItemDoc,
  saveKnownSources,
  saveGeminiApiKey,
  saveTermsAcceptance,
  sendRecipeShare,
  subscribeToIncomingShares,
  acceptShare as firestoreAcceptShare,
  dismissShare as firestoreDismissShare,
  logCategoryOverride as firestoreLogCategoryOverride,
  saveCategoryOverride,
  deleteCategoryOverride,
  saveShelfOverride,
  deleteShelfOverride,
  flushPendingWrites,
  setDataRoot,
  subscribeToBistroAccess,
  subscribeToBistro,
  saveDefaultBistro,
  type BistroAccess,
} from '../lib/firestore';
import {
  fetchIncomingInvites,
  acceptInvite as apiAcceptInvite,
  declineInvite as apiDeclineInvite,
  renameBistro as apiRenameBistro,
  inviteMember as apiInviteMember,
  revokeInvite as apiRevokeInvite,
  removeMember as apiRemoveMember,
  leaveBistro as apiLeaveBistro,
  migrateBistroStep,
  syncLegacyStep,
  placeholderBistro,
} from '../lib/bistro';
import {
  EMPTY_SCOPE,
  clearScopeCache,
  loadScopeCache,
  pickScopeData,
  saveScopeCache,
} from '../lib/scopeCache';
import {
  diffShoppingLists,
  nextClock,
  reconcileShoppingSnapshot,
} from '../lib/shoppingSync';
import { categoryKey, defaultCategory, defaultShelf } from '../lib/ingredients';
import { clearUnsentWrites } from '../lib/unsentWrites';
import { reportError } from '../lib/errorReporting';
import { safePageCount } from '../lib/recipePages';
import { RecipeSaveRefusedError } from '../lib/recipeSaveErrors';
import { generateId } from '../lib/utils';
import { clearPendingSave } from '../lib/pendingSave';
import { requestPublicLink, revokePublicLink } from '../lib/publicLinks';
import {
  byUpdatedAt,
  byUpdatedAtISO,
  pantryContentEqual,
  reconcileByRecency,
  stampChanged,
} from './recency';
import type {
  Recipe,
  MealEntry,
  ShoppingItem,
  ShoppingListType,
  PantryItem,
  AppState,
  SharedRecipe,
  PublicRecipe,
  BistroInvite,
  CategoryChange,
  PantryShelf,
  MigrationState,
} from '../types';

// Module-level refs so they're never serialized into Zustand state or storage.
// Data listeners follow the bistro being viewed; session listeners (shares,
// bistro access, bistro docs) follow the signed-in account.
let _unsubscribeUserData: (() => void) | null = null;
let _unsubscribeShares: (() => void) | null = null;
let _unsubscribeAccess: (() => void) | null = null;
const _bistroUnsubs = new Map<string, () => void>();
// Bistros the user is leaving right now, so the access listener dropping them
// isn't reported as "you were removed".
const _leaving = new Set<string>();
// The bistro list the server last confirmed this session (null until it has).
let _serverAccessIds: Set<string> | null = null;
// Bistros whose listeners were refused, waiting on the server's access list to
// say whether that was a real removal.
const _deniedBistros = new Set<string>();
let _migrationRunning = false;
// The legacy catch-up sync runs at most once per app session.
let _legacySyncStarted = false;
// Bumped by every switchBistro so a slower, superseded switch can't land last.
let _switchToken = 0;
// Where an in-flight switch is heading (null when none is).
let _switchTarget: string | null = null;
// Whether this session's launch bistro has been decided: the default bistro is
// applied once, at launch, and never after the user has switched themselves.
let _launchScopeSettled = false;

/** The bistro whose data is loaded: the active one, else the user's own. */
export const scopeOf = (s: Pick<AppState, 'activeBistroId' | 'user'>) =>
  s.activeBistroId ?? s.user?.uid;

interface Store extends AppState {
  incomingShares: SharedRecipe[];
  pendingInvites: BistroInvite[];
  migration: MigrationState | null;
  // Name of a bistro the user was just removed from while viewing it.
  removedFromBistro: string | null;
  // Ko-fi thank-you note (lib/tips.ts). Shown is per device and persisted so
  // the note appears once; the milestone is set only while the note is up.
  tipPromptShown: boolean;
  tipPromptMilestone: number | null;
  dismissTipPrompt: () => void;
  // The in-app Ko-fi donation panel (components/SupportPanelModal). Session only.
  supportPanelOpen: boolean;
  openSupportPanel: () => void;
  closeSupportPanel: () => void;

  // Recipe actions
  /** `extraPages` are pages 2..N of a multi-page photo import (ADR 0026). */
  addRecipe: (recipe: Omit<Recipe, 'userId'>, extraPages?: string[]) => Promise<void>;
  updateRecipe: (recipe: Recipe) => Promise<void>;
  deleteRecipe: (id: string) => void;
  // Pages 2..N of multi-page photo imports, by recipe id, once loaded; null
  // for a page that couldn't be had. Session only: offline copies live in
  // Firestore's local cache, which loadRecipePages reads first.
  recipePages: Record<string, (string | null)[]>;
  loadRecipePages: (recipeId: string) => Promise<void>;

  // Meal plan actions
  addMealEntry: (entry: MealEntry) => void;
  updateMealEntry: (entry: MealEntry) => void;
  deleteMealEntry: (id: string) => void;

  // Shopping list actions
  setShoppingItems: (items: ShoppingItem[]) => void;
  toggleShoppingItem: (id: string) => void;
  addShoppingItem: (item: ShoppingItem) => void;
  removeShoppingItem: (id: string) => void;
  moveShoppingItem: (id: string, to: ShoppingListType) => void;
  reorderShoppingItems: (items: ShoppingItem[]) => void;
  clearCheckedItems: () => void;

  // Pantry actions
  addPantryItem: (item: PantryItem) => void;
  updatePantryItem: (item: PantryItem) => void;
  removePantryItem: (id: string) => void;
  setPantryItemStock: (id: string, inStock: boolean) => void;
  reorderPantryItems: (items: PantryItem[]) => void;

  // Auth actions
  signIn: (firebaseUser: FirebaseUser) => void;
  resubscribe: () => void;
  /** `expired`: Firebase ended the session, so the same person is about to sign in again. */
  signOut: (opts?: { expired?: boolean }) => Promise<void>;
  // Permanently deletes the account and its data, then clears this device.
  // Rejects (with nothing deleted) if the confirming sign-in is cancelled.
  deleteAccount: () => Promise<void>;
  setSplashDone: () => void;

  // Source actions
  addSource: (source: string) => void;

  // Settings actions
  setGeminiApiKey: (key: string) => Promise<void>;
  // Records acceptance of the current Terms (lib/legal.ts).
  acceptTerms: () => void;

  // Sharing actions
  sendRecipe: (recipe: Recipe, toEmail: string) => Promise<void>;
  /** The recipe's public link (ADR 0028), or a null token when it has none and `create` is false. */
  /** The token of the recipe's public link, made if there isn't one yet. */
  getPublicLink: (recipeId: string) => Promise<string>;
  stopPublicLink: (recipeId: string) => Promise<void>;
  /** Copies a recipe from a public link into the open bistro, unless it's already there. */
  savePublicRecipe: (recipe: PublicRecipe) => Promise<{ id: string; bistro: string; alreadyThere: boolean }>;
  acceptShare: (share: SharedRecipe) => Promise<string>;
  dismissShare: (shareId: string) => Promise<void>;
  acceptAllShares: () => Promise<void>;
  dismissAllShares: () => Promise<void>;

  // Category actions
  /**
   * Files an ingredient under an aisle from now on, wherever it's added, and
   * logs the change. Choosing the built-in aisle again forgets the override.
   */
  rememberCategory: (change: CategoryChange) => void;
  /**
   * Remember the Pantry shelf the bistro files an ingredient on. Choosing the
   * shelf the keyword tables would pick forgets the override.
   */
  rememberShelf: (itemName: string, shelf: PantryShelf) => void;

  // Bistro actions
  switchBistro: (bistroId: string) => Promise<void>;
  // null: open whichever bistro was open last.
  setDefaultBistro: (bistroId: string | null) => void;
  refreshInvites: () => Promise<void>;
  acceptInvite: (invite: BistroInvite) => Promise<string>;
  declineInvite: (inviteId: string) => Promise<void>;
  renameBistro: (bistroId: string, name: string) => Promise<void>;
  inviteMember: (bistroId: string, email: string) => Promise<void>;
  revokeInvite: (inviteId: string) => Promise<void>;
  removeMember: (bistroId: string, uid: string) => Promise<void>;
  leaveBistro: (bistroId: string) => Promise<void>;
  dismissRemovedNotice: () => void;
  retryMigration: () => void;
  // Leave the setup screen after a failed migration and keep using the legacy
  // paths (safe: nothing has cut over). The next launch tries again.
  skipMigration: () => void;
}

// Per-collection timers that debounce empty snapshots (see
// applyCollectionSnapshot below). Cleared whenever listeners are torn down so
// a stale timer from a previous account/session can never fire against the
// next account's freshly loaded data.
const _pendingEmptyTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearPendingEmptyTimers() {
  _pendingEmptyTimers.forEach(clearTimeout);
  _pendingEmptyTimers.clear();
}

// Tombstone docs already hard-deleted this session, so each is only purged
// once no matter how many snapshots report it. Cleared on sign-in/out.
const _purgedTombstoneIds = new Set<string>();

// Routes every shopping-list mutation through the diff engine in
// lib/shoppingSync.ts: the store keeps the freshly-stamped list, and only the
// field groups that actually changed are written to Firestore as merge
// patches (removed items become tombstones). See shoppingSync.ts for why this
// is what makes two-device offline editing safe.
function applyShoppingListUpdate(
  next: ShoppingItem[],
  set: (partial: Partial<Store>) => void,
  get: () => Store,
) {
  const s = get();
  const clock = nextClock(s.shoppingItems, s.shoppingTombstones);
  const { items, patches, tombstones } = diffShoppingLists(
    s.shoppingItems,
    next,
    clock,
    s.shoppingTombstones,
  );
  set({ shoppingItems: items, shoppingTombstones: tombstones });
  const scope = scopeOf(s);
  if (scope && patches.length) patchShoppingItems(scope, patches);
}

// Applies an incoming Firestore snapshot to the store, debouncing empty
// results so a transient "collection looks empty" read doesn't wipe out data
// that's about to be confirmed as non-empty a moment later — the "flash empty
// then reappear with stale state" bug seen on Android/iOS PWA refreshes.
//
// Non-empty snapshots are applied immediately and unconditionally. Note that
// `fromCache` is *not* used as a trust signal here: with persistentLocalCache
// enabled, snapshots carrying genuinely fresh edits made on another device are
// routinely reported `fromCache: true` (the cache is how synced data is
// served), so gating on it just freezes other devices on old data — which was
// the actual cause of "edits on device A never show up on device B".
//
// An empty snapshot while local data exists is ambiguous — it could be that
// transient mid-sync read, or a genuine clear/delete-all (made locally or on
// another device). Resolve the ambiguity with a short debounce: a follow-up
// non-empty snapshot cancels the pending empty (it was transient) and is
// applied instead; if nothing else arrives, the empty result was genuine and
// gets applied once the timer fires.
function applyCollectionSnapshot<T>(
  key: string,
  incoming: T[],
  localLen: number,
  apply: () => void,
) {
  const pending = _pendingEmptyTimers.get(key);
  if (pending) {
    clearTimeout(pending);
    _pendingEmptyTimers.delete(key);
  }

  if (incoming.length > 0 || localLen === 0) {
    apply();
    return;
  }

  _pendingEmptyTimers.set(
    key,
    setTimeout(() => {
      _pendingEmptyTimers.delete(key);
      apply();
    }, 1500),
  );
}

type SetState = (partial: Partial<Store>) => void;

// Attaches realtime Firestore listeners for one bistro's data, keeping the
// store live-synced with edits made on every device and by every member.
function attachDataListeners(bistroId: string, ownUid: string, set: SetState, get: () => Store) {
  // Writes refused by a crashed SDK before the last recovery reload go first,
  // so the first snapshot includes them and the reconcile below keeps them.
  replayUnsentWrites(bistroId, ownUid);
  _unsubscribeUserData = subscribeToUserData(bistroId, ownUid, {
    onRecipes: (recipes) => {
      applyCollectionSnapshot('recipes', recipes, get().recipes.length, () => {
        const { merged, toResend } = reconcileByRecency(recipes, get().recipes, byUpdatedAtISO);
        set({ recipes: merged });
        if (toResend.length) toResend.forEach((r) => saveRecipe(bistroId, r).catch((e) => reportError(e, 'store.resendRecipe')));
      });
    },
    onMealEntries: (mealEntries) => {
      applyCollectionSnapshot('mealEntries', mealEntries, get().mealEntries.length, () => {
        const { merged, toResend } = reconcileByRecency(mealEntries, get().mealEntries, byUpdatedAt);
        set({ mealEntries: merged });
        if (toResend.length) toResend.forEach((e) => saveMealEntry(bistroId, e));
      });
    },
    onShoppingItems: (incoming) => {
      // `incoming` is raw docs, tombstoned ones included — deletions arrive as
      // explicit `deleted: true` docs, never as absence, so a non-empty
      // snapshot is always safe to apply immediately.
      applyCollectionSnapshot('shoppingItems', incoming, get().shoppingItems.length, () => {
        const { items, tombstones, resend, purgeIds } = reconcileShoppingSnapshot(
          incoming,
          get().shoppingItems,
          get().shoppingTombstones,
          Date.now(),
        );
        set({ shoppingItems: items, shoppingTombstones: tombstones });
        // Re-push the field groups the local copy won so the server catches
        // up. Resent patches carry the same clocks, so when they echo back
        // they tie and the incoming copy is taken — convergence terminates,
        // no write loop.
        if (resend.length) patchShoppingItems(bistroId, resend);
        // Garbage-collect tombstones past retention (once per session each).
        for (const id of purgeIds) {
          if (_purgedTombstoneIds.has(id)) continue;
          _purgedTombstoneIds.add(id);
          deleteShoppingItemDoc(bistroId, id);
        }
      });
    },
    onPantryItems: (pantryItems) => {
      applyCollectionSnapshot('pantryItems', pantryItems, get().pantryItems.length, () => {
        const { merged, toResend } = reconcileByRecency(pantryItems, get().pantryItems, byUpdatedAt);
        set({ pantryItems: merged });
        if (toResend.length) toResend.forEach((item) => savePantryItem(bistroId, item));
      });
    },
    onCategoryOverrides: (overrides) => {
      applyCollectionSnapshot('categoryOverrides', overrides, Object.keys(get().categoryOverrides).length, () =>
        set({ categoryOverrides: Object.fromEntries(overrides.map((o) => [o.ingredientKey, o.category])) }),
      );
    },
    onShelfOverrides: (overrides) => {
      applyCollectionSnapshot('shelfOverrides', overrides, Object.keys(get().shelfOverrides).length, () =>
        set({ shelfOverrides: Object.fromEntries(overrides.map((o) => [o.ingredientKey, o.shelf])) }),
      );
    },
    onKnownSources: (knownSources) => {
      applyCollectionSnapshot('knownSources', knownSources, get().knownSources.length, () =>
        set({ knownSources }),
      );
    },
    onHasGeminiApiKey: (hasGeminiApiKey) => set({ hasGeminiApiKey }),
    onTermsAcceptedVersion: (termsAcceptedVersion) => set({ termsAcceptedVersion }),
    onDefaultBistroId: (defaultBistroId) => {
      if (defaultBistroId !== get().defaultBistroId) set({ defaultBistroId });
      // A fresh sign-in only learns the default from here, so apply it now.
      openLaunchBistro(set, get);
    },
    onError: (err) => {
      // Possibly lost access to someone else's bistro; the access list decides.
      if ((err as { code?: string }).code === 'permission-denied') {
        onBistroDenied(bistroId, set, get);
      }
    },
  });
}

function detachDataListeners() {
  _unsubscribeUserData?.();
  _unsubscribeUserData = null;
  // Cancel pending empty-snapshot timers so they can't fire against the next
  // scope's freshly loaded data.
  clearPendingEmptyTimers();
  _purgedTombstoneIds.clear();
}

// Account-wide listeners: incoming recipe shares, the bistros this account can
// open, and each of those bistros' docs (names, members).
function attachSessionListeners(
  user: NonNullable<AppState['user']>,
  set: SetState,
  get: () => Store,
) {
  if (user.email) {
    _unsubscribeShares = subscribeToIncomingShares(user.email, (incomingShares) =>
      set({ incomingShares }),
    );
  }
  _unsubscribeAccess = subscribeToBistroAccess(user.uid, (access) => {
    if (access) onAccess(access, set, get);
  });
  get().refreshInvites().catch((e) => reportError(e, 'store.refreshInvites'));
}

function detachSessionListeners() {
  _unsubscribeShares?.();
  _unsubscribeShares = null;
  _unsubscribeAccess?.();
  _unsubscribeAccess = null;
  _bistroUnsubs.forEach((unsub) => unsub());
  _bistroUnsubs.clear();
  _serverAccessIds = null;
  _deniedBistros.clear();
  _legacySyncStarted = false;
  _launchScopeSettled = false;
  // Abandon any switch in flight.
  _switchToken++;
  _switchTarget = null;
}

// Opens the default bistro, once per session, if the user has chosen one and
// hasn't switched bistros themselves since launch. Without a default, the
// bistro that was open last (the persisted activeBistroId) stays open.
function openLaunchBistro(set: SetState, get: () => Store) {
  if (_launchScopeSettled) return;
  const s = get();
  if (!s.user || !s.bistroMigrated) return;
  _launchScopeSettled = true;
  const target = s.defaultBistroId;
  if (target && target !== (_switchTarget ?? scopeOf(s))) {
    switchScope(target, true, set, get).catch((e) => reportError(e, 'store.switchScope'));
  }
}

function onAccess(access: BistroAccess, set: SetState, get: () => Store) {
  const user = get().user;
  if (!user) return;

  if (access.migrated) {
    if (!get().bistroMigrated) setBistroMigrated(set, get);
    syncLegacyLibrary();
  } else if (!get().bistroMigrated) {
    runMigration(set, get);
  }

  // Keep one doc listener per accessible bistro; the own bistro is implicit.
  const ids = new Set([user.uid, ...access.bistroIds]);
  for (const id of ids) {
    if (_bistroUnsubs.has(id)) continue;
    _bistroUnsubs.set(
      id,
      subscribeToBistro(
        id,
        (bistro) => {
          if (bistro) {
            set({ bistros: { ...get().bistros, [id]: bistro } });
          } else if (id === user.uid) {
            // Own bistro before it's been named or shared: its doc doesn't exist yet.
            set({ bistros: { ...get().bistros, [id]: placeholderBistro(user) } });
          } else {
            loseBistro(id, set, get);
          }
        },
        (err) => {
          // The listener has ended; drop it so the next access snapshot
          // re-subscribes. Only a refusal can mean removal, and even that
          // waits for the access list (an SDK crash or a launch before
          // sign-in has finished errors here too, for members).
          _bistroUnsubs.delete(id);
          if ((err as { code?: string }).code === 'permission-denied') onBistroDenied(id, set, get);
        },
      ),
    );
  }
  // A cached access list can predate joining a bistro (an invite accepted on
  // another device, or before the cache caught up), so only the server's word
  // counts as losing one. Without this, relaunching into a bistro could bounce
  // the user back to their own. A genuine removal always arrives from the
  // server here: the member list and the access list change in one transaction.
  if (access.fromCache) return;
  _serverAccessIds = ids;
  // Refused listeners for bistros the server says we still belong to were a
  // false alarm: listen to the open one's data again.
  for (const id of _deniedBistros) {
    _deniedBistros.delete(id);
    if (ids.has(id) && !_switchTarget && scopeOf(get()) === id) {
      detachDataListeners();
      attachDataListeners(id, user.uid, set, get);
    }
  }
  // Known bistros we've lost, plus a persisted active or default one we no
  // longer have access to — deduped, so each is handled once.
  const lost = new Set(Object.keys(get().bistros));
  const { activeBistroId: active, defaultBistroId: preferred } = get();
  if (active) lost.add(active);
  if (preferred) lost.add(preferred);
  for (const id of lost) if (!ids.has(id)) loseBistro(id, set, get);
}

// A listener on someone else's bistro was refused. That's what removal looks
// like, but also what a listener started before sign-in has finished sees, so
// only drop the bistro once the server's access list agrees; until then keep
// the user where they are.
function onBistroDenied(id: string, set: SetState, get: () => Store) {
  const user = get().user;
  if (!user || id === user.uid) return;
  if (_serverAccessIds && !_serverAccessIds.has(id)) loseBistro(id, set, get);
  else _deniedBistros.add(id);
}

// Drops a bistro the user can no longer open: removed by another member, or
// left. If it was being viewed, fall back to the user's own bistro.
function loseBistro(id: string, set: SetState, get: () => Store) {
  const user = get().user;
  if (!user || id === user.uid) return;
  _bistroUnsubs.get(id)?.();
  _bistroUnsubs.delete(id);
  const { [id]: lost, ...rest } = get().bistros;
  set({ bistros: rest });
  clearScopeCache(user.uid, id).catch((e) => reportError(e, 'store.clearScopeCache'));
  if (get().defaultBistroId === id) {
    set({ defaultBistroId: null });
    saveDefaultBistro(user.uid, null);
  }
  if (get().activeBistroId === id) {
    // The same loss can be reported twice (access list and doc listener);
    // don't let the second, which no longer knows the name, overwrite it.
    if (!_leaving.has(id)) {
      set({ removedFromBistro: lost?.name ?? get().removedFromBistro ?? 'a bistro' });
    }
    // Don't park its data: we just cleared that cache and have lost access.
    switchScope(user.uid, false, set, get).catch((e) => reportError(e, 'store.switchScope'));
  }
}

// Points the data listeners at another bistro, loading its parked copy (if
// any) so the switch is instant and works offline. `park` saves the bistro
// being left for next time.
async function switchScope(bistroId: string, park: boolean, set: SetState, get: () => Store) {
  const s = get();
  const user = s.user;
  const current = scopeOf(s);
  // Compare against where we're heading, not where we are: during a switch
  // the state still shows the bistro being left.
  if (!user || !s.bistroMigrated || bistroId === (_switchTarget ?? current)) return;

  if (bistroId === current) {
    // Back to the bistro whose data is still loaded: cancel the switch in
    // flight and listen to it again, rather than reloading it from the cache.
    _switchToken++;
    _switchTarget = null;
    detachDataListeners();
    attachDataListeners(current, user.uid, set, get);
    return;
  }

  const token = ++_switchToken;
  _switchTarget = bistroId;
  detachDataListeners();
  if (park && current) saveScopeCache(user.uid, current, pickScopeData(s)).catch((e) => reportError(e, 'store.saveScopeCache'));
  const data = await loadScopeCache(user.uid, bistroId);
  if (token !== _switchToken) return; // superseded by a later switch

  _switchTarget = null;
  set({ ...data, activeBistroId: bistroId === user.uid ? null : bistroId });
  attachDataListeners(bistroId, user.uid, set, get);
}

// The account's library now lives at bistros/{uid}/…: flip the data root and
// re-point the live listeners. The loaded data is unchanged (it's a copy).
function setBistroMigrated(set: SetState, get: () => Store) {
  setDataRoot(true);
  set({ bistroMigrated: true, migration: null });
  const s = get();
  const scope = scopeOf(s);
  if (_unsubscribeUserData && s.user && scope) {
    detachDataListeners();
    attachDataListeners(scope, s.user.uid, set, get);
  }
}

// Brings across anything an older app version (still writing to the legacy
// users/{uid}/… paths) changed since this account's library was copied. Runs
// in the background; the changes arrive through the normal data listeners.
// Failures are left for the next launch.
async function syncLegacyLibrary() {
  if (_legacySyncStarted) return;
  _legacySyncStarted = true;
  try {
    for (let round = 0; round < 5; round++) {
      if ((await syncLegacyStep()).done) return;
    }
  } catch (err) {
    // Safe to drop: the sync is idempotent and runs again next launch.
    // Reported in case it fails every time (network errors are skipped).
    void reportError(err, 'store.syncLegacyLibrary');
  }
}

// Drives the one-time copy (api/migrate-bistro.ts) round by round. The app is
// held on MigrationScreen meanwhile so nothing is written to the legacy paths
// after they've been copied.
async function runMigration(set: SetState, get: () => Store) {
  if (_migrationRunning || get().bistroMigrated) return;
  _migrationRunning = true;
  set({ migration: { status: 'running', copied: 0 } });
  try {
    // Push any queued offline writes to the legacy paths first, so the copy
    // includes them. Bounded: waitForPendingWrites never settles offline.
    await Promise.race([flushPendingWrites(), new Promise((r) => setTimeout(r, 10_000))]);
    for (let round = 0; ; round++) {
      const { done, copied } = await migrateBistroStep(round === 0);
      if (done) break;
      set({ migration: { status: 'running', copied } });
    }
    setBistroMigrated(set, get);
  } catch (err) {
    set({
      migration: {
        status: 'error',
        copied: get().migration?.copied ?? 0,
        error: err instanceof Error ? err.message : 'Could not set up your bistro.',
      },
    });
  } finally {
    _migrationRunning = false;
  }
}


/** Same title and method; with no method to go by, the same ingredients too. */
function isSameRecipe(a: PublicRecipe, b: PublicRecipe): boolean {
  const ingredients = (r: PublicRecipe) => JSON.stringify(r.ingredients.map((i) => [(i.name ?? '').trim(), i.quantity, (i.unit ?? '').trim()]));
  return (
    a.title === b.title &&
    JSON.stringify(a.steps) === JSON.stringify(b.steps) &&
    (b.steps.length > 0 || ingredients(a) === ingredients(b))
  );
}

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
      recipes: [],
      mealEntries: [],
      shoppingItems: [],
      shoppingTombstones: {},
      pantryItems: [],
      categoryOverrides: {},
      shelfOverrides: {},
      knownSources: [],
      hasGeminiApiKey: false,
      termsAcceptedVersion: undefined,
      isAuthenticated: false,
      user: null,
      splashDone: false,
      incomingShares: [],
      activeBistroId: null,
      defaultBistroId: null,
      bistroMigrated: false,
      bistros: {},
      pendingInvites: [],
      migration: null,
      removedFromBistro: null,
      tipPromptShown: false,
      tipPromptMilestone: null,
      supportPanelOpen: false,
      recipePages: {},

      addRecipe: async (recipe, extraPages = []) => {
        // userId records who added it; the bistro it lives in is the scope.
        const uid = get().user?.uid ?? '';
        const scope = scopeOf(get());
        // Extra pages are kept only once the library is at bistros/{uid}: the
        // one-off copy from the legacy users/{uid} paths doesn't bring
        // subcollections across.
        const pages = get().bistroMigrated ? extraPages : [];
        const recipeWithUser: Recipe = { ...recipe, userId: uid, pageCount: pages.length ? pages.length + 1 : undefined };
        set((s) => ({
          recipes: [recipeWithUser, ...s.recipes],
          recipePages: pages.length ? { ...s.recipePages, [recipe.id]: pages } : s.recipePages,
          knownSources: s.knownSources.includes(recipeWithUser.source)
            ? s.knownSources
            : [...s.knownSources, recipeWithUser.source],
        }));
        // Marked shown as soon as it's triggered, so it never comes back even if
        // the user leaves before dismissing it.
        const ownCount = uid ? get().recipes.filter((r) => r.userId === uid).length : 0;
        if (shouldShowTipPrompt(ownCount, get().tipPromptShown)) {
          set({ tipPromptShown: true, tipPromptMilestone: ownCount });
        }
        if (scope) {
          // Pages first: both queue offline, and the recipe write may time out.
          if (pages.length) saveRecipePages(scope, recipe.id, pages);
          await saveRecipe(scope, recipeWithUser);
          saveKnownSources(scope, get().knownSources);
        }
      },

      loadRecipePages: async (recipeId) => {
        const recipe = get().recipes.find((r) => r.id === recipeId);
        const scope = scopeOf(get());
        const count = safePageCount(recipe?.pageCount);
        const have = get().recipePages[recipeId];
        if (!scope || count < 2 || (have && have.length === count - 1 && have.every(Boolean))) return;
        const pages = await fetchRecipePages(scope, recipeId, count);
        set((s) => ({ recipePages: { ...s.recipePages, [recipeId]: pages } }));
      },

      dismissTipPrompt: () => set({ tipPromptMilestone: null }),
      openSupportPanel: () => set({ supportPanelOpen: true }),
      closeSupportPanel: () => set({ supportPanelOpen: false }),

      updateRecipe: async (recipe) => {
        const sourceIsNew = !get().knownSources.includes(recipe.source);
        set((s) => ({
          recipes: s.recipes.map((r) => (r.id === recipe.id ? recipe : r)),
          knownSources: sourceIsNew ? [...s.knownSources, recipe.source] : s.knownSources,
        }));
        const scope = scopeOf(get());
        if (scope) {
          await saveRecipe(scope, recipe);
          if (sourceIsNew) saveKnownSources(scope, get().knownSources);
        }
      },

      deleteRecipe: (id) => {
        const pageCount = get().recipes.find((r) => r.id === id)?.pageCount;
        set((s) => {
          const recipePages = { ...s.recipePages };
          delete recipePages[id];
          return { recipes: s.recipes.filter((r) => r.id !== id), recipePages };
        });
        const scope = scopeOf(get());
        if (scope) {
          deleteRecipeDoc(scope, id, pageCount);
          // Best-effort: the server also stops serving a link whose recipe is gone,
          // so a delete made offline still ends it (ADR 0028).
          if (typeof navigator === 'undefined' || navigator.onLine !== false) {
            revokePublicLink(scope, id).catch(() => {});
          }
        }
      },

      addMealEntry: (entry) => {
        const stamped: MealEntry = { ...entry, updatedAt: Date.now() };
        set((s) => ({ mealEntries: [...s.mealEntries, stamped] }));
        const scope = scopeOf(get());
        if (scope) saveMealEntry(scope, stamped);
      },

      updateMealEntry: (entry) => {
        const stamped: MealEntry = { ...entry, updatedAt: Date.now() };
        set((s) => ({
          mealEntries: s.mealEntries.map((e) => (e.id === entry.id ? stamped : e)),
        }));
        const scope = scopeOf(get());
        if (scope) saveMealEntry(scope, stamped);
      },

      deleteMealEntry: (id) => {
        set((s) => ({ mealEntries: s.mealEntries.filter((e) => e.id !== id) }));
        const scope = scopeOf(get());
        if (scope) deleteMealEntryDoc(scope, id);
      },

      setShoppingItems: (items) => applyShoppingListUpdate(items, set, get),

      toggleShoppingItem: (id) => {
        const s = get();
        const item = s.shoppingItems.find((i) => i.id === id);
        if (!item) return;
        // Patch only the checked group: a toggle replayed from an offline
        // queue can then never clobber a rename/reorder made elsewhere.
        const clock = nextClock(s.shoppingItems, s.shoppingTombstones);
        const updated: ShoppingItem = { ...item, checked: !item.checked, checkedAt: clock };
        set({
          shoppingItems: s.shoppingItems.map((i) => (i.id === id ? updated : i)),
        });
        const scope = scopeOf(s);
        if (scope) patchShoppingItems(scope, [{ id, checked: updated.checked, checkedAt: clock }]);
      },

      addShoppingItem: (item) =>
        applyShoppingListUpdate([...get().shoppingItems, item], set, get),

      removeShoppingItem: (id) =>
        applyShoppingListUpdate(
          get().shoppingItems.filter((i) => i.id !== id),
          set,
          get,
        ),

      // Moves an item to the other list as a plain, unticked manual item,
      // placed after the destination's unticked items (order is the array
      // index, so position in the array is the order).
      moveShoppingItem: (id, to) => {
        const all = get().shoppingItems;
        const item = all.find((i) => i.id === id);
        if (!item) return;
        const moved: ShoppingItem = {
          ...item,
          listType: to,
          checked: false,
          manual: true,
          mealSources: undefined,
          ingredientKey: undefined,
        };
        const rest = all.filter((i) => i.id !== id);
        const inDest = (i: ShoppingItem) => (i.listType ?? 'immediate') === to;
        let at = rest.findLastIndex((i) => inDest(i) && !i.checked) + 1;
        if (at === 0) {
          const firstDest = rest.findIndex(inDest);
          at = firstDest === -1 ? rest.length : firstDest;
        }
        applyShoppingListUpdate([...rest.slice(0, at), moved, ...rest.slice(at)], set, get);
      },

      reorderShoppingItems: (items) => applyShoppingListUpdate(items, set, get),

      clearCheckedItems: () =>
        applyShoppingListUpdate(
          get().shoppingItems.filter((i) => !i.checked),
          set,
          get,
        ),

      addPantryItem: (item) => {
        const stamped: PantryItem = { ...item, updatedAt: Date.now() };
        set((s) => ({ pantryItems: [...s.pantryItems, stamped] }));
        const scope = scopeOf(get());
        if (scope) savePantryItem(scope, stamped);
      },

      updatePantryItem: (item) => {
        const stamped: PantryItem = { ...item, updatedAt: Date.now() };
        set((s) => ({ pantryItems: s.pantryItems.map((p) => (p.id === item.id ? stamped : p)) }));
        const scope = scopeOf(get());
        if (scope) savePantryItem(scope, stamped);
      },

      removePantryItem: (id) => {
        set((s) => ({ pantryItems: s.pantryItems.filter((i) => i.id !== id) }));
        const scope = scopeOf(get());
        if (scope) deletePantryItemDoc(scope, id);
      },

      setPantryItemStock: (id, inStock) => {
        const item = get().pantryItems.find((p) => p.id === id);
        if (!item) return;
        const stamped: PantryItem = { ...item, inStock, updatedAt: Date.now() };
        set((s) => ({ pantryItems: s.pantryItems.map((p) => (p.id === id ? stamped : p)) }));
        const scope = scopeOf(get());
        if (scope) savePantryItem(scope, stamped);
      },

      reorderPantryItems: (items) => {
        // Reordering changes only position (carried by `order`), not item
        // content, so no updatedAt bump — see stampChanged.
        const stamped = stampChanged(get().pantryItems, items, Date.now(), pantryContentEqual);
        set({ pantryItems: stamped });
        const scope = scopeOf(get());
        if (scope) savePantryItems(scope, stamped);
      },

      signIn: (firebaseUser) => {
        const existingUid = get().user?.uid;

        // If listeners are already live for this same account — the normal
        // launch path, where resubscribe() attached them from the persisted
        // session and Firebase then confirmed the same user — keep them.
        // Tearing down and re-adding the same listeners back-to-back
        // churns watch-target adds/removes on the Listen stream, the race
        // behind Firestore's fatal "INTERNAL ASSERTION FAILED (ID: ca9)"
        // (firebase-js-sdk#9267), and buys nothing.
        // A launch switch to the default bistro counts as live listeners too:
        // the data listeners are detached only while its cache loads.
        const keepListeners =
          (_unsubscribeUserData !== null || _switchTarget !== null) &&
          existingUid === firebaseUser.uid;

        if (!keepListeners) {
          // Tear down any previous listeners (e.g. switching accounts)
          detachDataListeners();
          detachSessionListeners();
        }

        set({
          isAuthenticated: true,
          user: {
            uid: firebaseUser.uid,
            name: firebaseUser.displayName ?? 'User',
            email: firebaseUser.email ?? '',
            avatar: firebaseUser.photoURL ?? undefined,
          },
          // Only wipe collections when switching accounts. Require existingUid
          // to be defined so an unhydrated store (existingUid === undefined)
          // doesn't satisfy `undefined !== uid` and incorrectly wipe data.
          ...(existingUid && existingUid !== firebaseUser.uid && {
            ...EMPTY_SCOPE,
            hasGeminiApiKey: false,
            termsAcceptedVersion: undefined,
            incomingShares: [],
            activeBistroId: null,
            defaultBistroId: null,
            bistroMigrated: false,
            bistros: {},
            pendingInvites: [],
            migration: null,
            removedFromBistro: null,
          }),
        });

        if (!keepListeners) {
          const s = get();
          setDataRoot(s.bistroMigrated);
          attachDataListeners(scopeOf(s)!, firebaseUser.uid, set, get);
          attachSessionListeners(s.user!, set, get);
        } else {
          // resubscribe() ran before Firebase had restored the session, so its
          // invite fetch (which needs an ID token) couldn't go out. Retry now.
          get().refreshInvites().catch((e) => reportError(e, 'store.refreshInvites'));
        }
      },

      // Re-attaches Firestore listeners for a cached user without resetting
      // auth state. Called on page load when persisted auth exists so that
      // IndexedDB data is available immediately, before Firebase validates.
      resubscribe: () => {
        const s = get();
        if (!s.user || _unsubscribeUserData || _switchTarget) return;
        setDataRoot(s.bistroMigrated);
        const target = s.defaultBistroId;
        if (s.bistroMigrated && target && target !== scopeOf(s)) {
          // Open the default bistro straight away rather than attaching to the
          // last one first and switching once its profile has loaded.
          _launchScopeSettled = true;
          switchScope(target, true, set, get).catch((e) => reportError(e, 'store.switchScope'));
        } else {
          attachDataListeners(scopeOf(s)!, s.user.uid, set, get);
        }
        attachSessionListeners(s.user, set, get);
      },

      signOut: async ({ expired = false } = {}) => {
        // Tear down listeners before clearing state so no orphaned callbacks fire
        detachDataListeners();
        detachSessionListeners();
        clearUnsentWrites();
        if (!expired) clearPendingSave(); // a shared recipe this person asked for isn't the next person's
        const { user, bistros } = get();
        if (user) {
          // Reporting is pointless here (the user is signing out, so the report
          // would be dropped); a cache left behind is only a local copy of data
          // the user could already see, and is overwritten on next sign-in.
          for (const id of Object.keys(bistros)) clearScopeCache(user.uid, id).catch(() => {});
        }
        if (auth) await firebaseSignOut(auth);
        set({
          isAuthenticated: false,
          user: null,
          ...EMPTY_SCOPE,
          hasGeminiApiKey: false,
          termsAcceptedVersion: undefined,
          incomingShares: [],
          activeBistroId: null,
          defaultBistroId: null,
          bistroMigrated: false,
          bistros: {},
          pendingInvites: [],
          migration: null,
          removedFromBistro: null,
          tipPromptMilestone: null,
          supportPanelOpen: false,
          recipePages: {},
        });
      },

      deleteAccount: async () => {
        await deleteAccountOnServer();
        // The account is gone; clear this device the same way as signing out,
        // drop Firestore's offline copy, and reload into the sign-in screen.
        // Safe to ignore: the account is already deleted on the server and the
        // reload below drops all signed-in state. Anything left in the offline
        // cache is this device's copy of the deleted account's own data, and
        // there's no user left to report as.
        await get().signOut().catch(() => {});
        await clearFirestoreCache().catch(() => {});
        window.location.replace('/');
      },

      setSplashDone: () => set({ splashDone: true }),

      addSource: (source) => {
        set((s) => ({
          knownSources: s.knownSources.includes(source)
            ? s.knownSources
            : [...s.knownSources, source],
        }));
        const scope = scopeOf(get());
        if (scope) saveKnownSources(scope, get().knownSources);
      },

      acceptTerms: () => {
        const user = get().user;
        if (!user) return;
        // Applied locally first and queued for the server, so it works offline.
        set({ termsAcceptedVersion: LEGAL.termsVersion });
        saveTermsAcceptance(user.uid, LEGAL.termsVersion);
      },

      setGeminiApiKey: async (key) => {
        if (!get().user) return;
        const hasGeminiApiKey = await saveGeminiApiKey(key);
        set({ hasGeminiApiKey });
      },

      getPublicLink: (recipeId) => {
        const scope = scopeOf(get());
        if (!scope) return Promise.reject(new Error('Not signed in'));
        return requestPublicLink(scope, recipeId);
      },

      stopPublicLink: (recipeId) => {
        const scope = scopeOf(get());
        if (!scope) return Promise.reject(new Error('Not signed in'));
        return revokePublicLink(scope, recipeId);
      },

      savePublicRecipe: async (recipe) => {
        const scope = scopeOf(get());
        if (!scope) throw new Error('Not signed in');
        const bistro = get().bistros[scope]?.name ?? 'your bistro';
        // The sharer's own members, or someone saving the same link twice.
        const existing = get().recipes.find((r) => isSameRecipe(r, recipe));
        if (existing) return { id: existing.id, bistro, alreadyThere: true };

        const id = generateId();
        const now = new Date().toISOString();
        try {
          await get().addRecipe({
            ...recipe,
            // A link never shows a page photo as the cover, so this one may be shared on.
            ...(recipe.coverImage ? { coverReplaced: true } : {}),
            id, createdAt: now, updatedAt: now,
          });
        } catch (err) {
          // Queued offline, or kept on this device until the app restarts (ADR 0027): it will save.
          const willSave =
            (err instanceof RecipeSaveRefusedError && err.kept) || (err instanceof Error && err.message === 'SAVE_TIMEOUT');
          if (!willSave) throw err;
        }
        return { id, bistro, alreadyThere: false };
      },

      sendRecipe: async (recipe, toEmail) => {
        const user = get().user;
        if (!user) return;
        const share: Omit<SharedRecipe, 'id'> = {
          fromUid: user.uid,
          fromName: user.name,
          fromAvatar: user.avatar,
          toEmail,
          recipe: {
            title: recipe.title,
            source: recipe.source,
            sourceUrl: recipe.sourceUrl,
            coverImage: recipe.coverImage,
            originalImage: recipe.originalImage,
            servings: recipe.servings,
            prepTime: recipe.prepTime,
            totalTime: recipe.totalTime,
            ingredients: recipe.ingredients,
            ingredientSections: recipe.ingredientSections,
            steps: recipe.steps,
            createdAt: recipe.createdAt,
            updatedAt: recipe.updatedAt,
          },
          createdAt: new Date().toISOString(),
        };
        await sendRecipeShare(share);
      },

      acceptShare: async (share) => {
        const uid = get().user?.uid;
        const scope = scopeOf(get());
        if (!uid || !scope) return '';
        const newId = await firestoreAcceptShare(share.id, scope, uid, share.recipe);
        set((s) => ({ incomingShares: s.incomingShares.filter((sh) => sh.id !== share.id) }));
        return newId;
      },

      dismissShare: async (shareId) => {
        await firestoreDismissShare(shareId);
        set((s) => ({ incomingShares: s.incomingShares.filter((sh) => sh.id !== shareId) }));
      },

      acceptAllShares: async () => {
        const uid = get().user?.uid;
        const scope = scopeOf(get());
        if (!uid || !scope) return;
        const shares = get().incomingShares;
        await Promise.all(
          shares.map((share) => firestoreAcceptShare(share.id, scope, uid, share.recipe)),
        );
        set({ incomingShares: [] });
      },

      dismissAllShares: async () => {
        const shares = get().incomingShares;
        await Promise.all(shares.map((share) => firestoreDismissShare(share.id)));
        set({ incomingShares: [] });
      },

      rememberCategory: ({ itemName, ingredientKey, fromCategory, toCategory, source }) => {
        if (!ingredientKey || fromCategory === toCategory) return;
        const overrides = { ...get().categoryOverrides };
        // Back to where the keyword tables would put it: nothing to remember.
        const isDefault = toCategory === defaultCategory(itemName);
        if (isDefault) delete overrides[ingredientKey];
        else overrides[ingredientKey] = toCategory;
        set({ categoryOverrides: overrides });

        const scope = scopeOf(get());
        if (!scope) return;
        if (isDefault) deleteCategoryOverride(scope, ingredientKey);
        else saveCategoryOverride(scope, { ingredientKey, category: toCategory, updatedAt: Date.now() });
        firestoreLogCategoryOverride(scope, {
          itemName,
          ingredientKey,
          source,
          fromCategory,
          toCategory,
          timestamp: new Date().toISOString(),
        });
      },

      rememberShelf: (itemName, shelf) => {
        const ingredientKey = categoryKey(itemName);
        if (!ingredientKey) return;
        const overrides = { ...get().shelfOverrides };
        const isDefault = shelf === defaultShelf(itemName);
        if (isDefault) delete overrides[ingredientKey];
        else overrides[ingredientKey] = shelf;
        set({ shelfOverrides: overrides });

        const scope = scopeOf(get());
        if (!scope) return;
        if (isDefault) deleteShelfOverride(scope, ingredientKey);
        else saveShelfOverride(scope, { ingredientKey, shelf, updatedAt: Date.now() });
      },

      // ── bistros ───────────────────────────────────────────────────────────

      switchBistro: (bistroId) => {
        // The user's own choice: a default arriving later mustn't override it.
        _launchScopeSettled = true;
        return switchScope(bistroId, true, set, get);
      },

      setDefaultBistro: (bistroId) => {
        const user = get().user;
        if (!user) return;
        set({ defaultBistroId: bistroId });
        saveDefaultBistro(user.uid, bistroId);
      },

      refreshInvites: async () => {
        if (!get().user) return;
        const pendingInvites = await fetchIncomingInvites();
        set({ pendingInvites });
      },

      acceptInvite: async (invite) => {
        const bistroId = await apiAcceptInvite(invite.id);
        set({ pendingInvites: get().pendingInvites.filter((i) => i.id !== invite.id) });
        return bistroId;
      },

      declineInvite: async (inviteId) => {
        await apiDeclineInvite(inviteId);
        set({ pendingInvites: get().pendingInvites.filter((i) => i.id !== inviteId) });
      },

      renameBistro: async (bistroId, name) => {
        await apiRenameBistro(bistroId, name.trim());
        const bistro = get().bistros[bistroId];
        if (bistro) set({ bistros: { ...get().bistros, [bistroId]: { ...bistro, name: name.trim() } } });
      },

      inviteMember: async (bistroId, email) => {
        await apiInviteMember(bistroId, email.trim().toLowerCase());
      },

      revokeInvite: async (inviteId) => {
        await apiRevokeInvite(inviteId);
      },

      removeMember: async (bistroId, uid) => {
        await apiRemoveMember(bistroId, uid);
      },

      leaveBistro: async (bistroId) => {
        const user = get().user;
        if (!user) return;
        _leaving.add(bistroId);
        try {
          await apiLeaveBistro(bistroId);
          if (get().activeBistroId === bistroId) await switchScope(user.uid, false, set, get);
          clearScopeCache(user.uid, bistroId).catch((e) => reportError(e, 'store.clearScopeCache'));
        } finally {
          _leaving.delete(bistroId);
        }
      },

      dismissRemovedNotice: () => set({ removedFromBistro: null }),

      retryMigration: () => {
        runMigration(set, get);
      },

      skipMigration: () => {
        if (get().migration?.status === 'error') set({ migration: null });
      },
    }),
    {
      name: 'bistro-storage-v2',
      // IndexedDB-backed storage (see idbStorage). localStorage's ~5MB quota was
      // overflowed by recipes' embedded base64 images, which made the persist
      // write throw inside set() and reverted state on refresh. IndexedDB has a
      // far larger quota, so the full state — images included — persists for a
      // reliable offline library. The adapter also swallows write errors so a
      // persist failure can never throw out of a store action.
      // The dev-only page preview persists to memory, so it never touches
      // the real app's IndexedDB state on the same origin.
      storage: createJSONStorage(() => (isDevPreview ? createMemoryStorage() : idbStorage)),
      // Persist auth identity AND data collections so the library loads
      // immediately from storage when offline, without waiting for Firestore's
      // own IndexedDB cache (which requires a live auth token to initialise and
      // can be absent on the first offline session).
      // incomingShares is excluded: it requires a network fetch and is stale
      // as soon as a share is accepted/dismissed on another device.
      partialize: (s) => ({
        splashDone: s.splashDone,
        user: s.user,
        isAuthenticated: s.isAuthenticated,
        recipes: s.recipes,
        mealEntries: s.mealEntries,
        shoppingItems: s.shoppingItems,
        // Persisted so a delete made offline survives an app restart — the
        // tombstone must outlive the session to keep beating stale copies.
        shoppingTombstones: s.shoppingTombstones,
        pantryItems: s.pantryItems,
        categoryOverrides: s.categoryOverrides,
        shelfOverrides: s.shelfOverrides,
        knownSources: s.knownSources,
        hasGeminiApiKey: s.hasGeminiApiKey,
        // So an offline relaunch doesn't wait on the profile to know it's accepted.
        termsAcceptedVersion: s.termsAcceptedVersion,
        // Which bistro this device is viewing, and whether the account's data
        // has moved to bistros/{uid}/…, so the offline-first boot attaches to
        // the right paths before the network has answered.
        activeBistroId: s.activeBistroId,
        defaultBistroId: s.defaultBistroId,
        bistroMigrated: s.bistroMigrated,
        bistros: s.bistros,
        tipPromptShown: s.tipPromptShown,
      }),
    },
  ),
);
