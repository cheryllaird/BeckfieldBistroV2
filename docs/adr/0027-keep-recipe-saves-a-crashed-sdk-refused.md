# 0027. Keep recipe saves a crashed Firestore SDK refused, and ignore crashes while the page unloads

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** the PR reviewer
- **PR:** [#300](https://github.com/cheryllaird/BeckfieldBistroV2/pull/300)

## Context

On 2026-12-11 a user's recipe save failed with the generic "Recipe not saved. Try again in a
moment." right after two deploys. The production logs showed:

- Firestore's fatal "INTERNAL ASSERTION FAILED (ID: ca9)" crash about a minute after each deploy
  went live, reported from the old version's code. A deploy makes the service worker reload every
  open page (`registerType: 'autoUpdate'`, `vite.config.ts`). The crash is most likely the old
  page's streams being torn down as it unloads.
- Ten identical reports per crash: every listener rejects at once, and that used the page's whole
  report budget (10, ADR 0025). The failed save itself was never reported: `handleSave` in
  `src/pages/NewRecipe/index.tsx` only logged to the console.

After the crash, `setDoc` throws synchronously. ADR 0019 kept meal and pantry writes through that
in `src/lib/unsentWrites.ts`, but left recipes to "reject to their caller": `saveRecipe` threw
past `logFirestoreError`, so the save never set off the recovery reload, and the reload lost the
draft. ADR 0019 said to extend the outbox if another collection showed the same loss. The
recovery reload is also limited to once per 5 minutes per tab (`recoverIfSdkCrashed`), and a
crash during a deploy's reload used that allowance up.

## Decision

- **Recipes join the outbox.** When `saveRecipe` (`src/lib/firestore.ts`) gets a synchronous
  throw, it records the recipe in the outbox, reports, starts the recovery and rejects with
  `RecipeSaveRefusedError` (`src/lib/recipeSaveErrors.ts`). The recipe is replayed before the
  listeners attach, as in ADR 0019.
  - If the recipe with its photos doesn't fit in `localStorage`, its text is kept alone. That
    record is replayed with `merge: true`, so an edit kept this way doesn't wipe photos already
    saved.
  - `kept` tells the page whether the recipe was stored. If it was, the page treats the save like
    `SAVE_TIMEOUT` and goes to the library. If not, it asks the user to restart the app.
- **Ignore crashes while the page unloads.** `src/lib/pageLifecycle.ts` marks the page as
  unloading on `beforeunload`/`pagehide` and alive again on `pageshow`
  (`src/lib/connectivity.ts`). While it is unloading, `recoverIfSdkCrashed` neither reloads nor
  records the 5-minute allowance.
- **Make failures visible.** `reportError` sends at most one SDK crash report per page. Failed
  recipe saves are reported as `newRecipe.save`.

## Consequences

- A recipe saved after a crash is sent after the reload instead of being lost. If the reload is
  blocked by the 5-minute allowance, it is sent on the next launch, and the local store shows it
  meanwhile.
- A new multi-photo recipe kept this way has no extra page docs: `saveRecipePages` writes are not
  kept, because they are too large for `localStorage`. Pages 2–4 then show as unavailable.
- A text-only record merged into an existing recipe can't remove a field the edit cleared.
- Recipes with photos can take up much of `localStorage`'s ~5 MB. The record is forgotten once the
  server acknowledges it.
- The deploy-time crash itself still happens, but it is now ignored. If crashes still come right
  after deploys, the next step is shutting Firestore down (`terminate`) before the update
  reloads the page. That needs a switch to `registerType: 'prompt'`: the plugin reloads in
  `autoUpdate` mode itself, with no hook to run first.

## Alternatives considered

- **Keep the outbox in IndexedDB, which has room for photos:** it is asynchronous, so the record
  can lose the race with the reload 300 ms later (ADR 0019's reason).
- **Show a "restart the app" error only:** honest, but the draft is still lost on the reload.
- **Terminate Firestore before the update reload now:** it means changing how updates are applied,
  on a guess about the crash's cause that only a deploy can test. It is kept as the next step.
