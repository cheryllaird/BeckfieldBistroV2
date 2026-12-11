# 0026. Keep pages 2–4 of a photo import as docs under the recipe

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** PR reviewer
- **PR:** https://github.com/cheryllaird/BeckfieldBistroV2/pull/293

## Context

ADR 0021 lets one recipe be read from up to 4 photos, but only page 1 was kept (as the
recipe's `originalImage`), so "View original image" couldn't show the rest (#279). Each page,
resized like `originalImage` (1200px, JPEG q0.72, `ORIGINAL_IMAGE_RESIZE`), is a data URL of
up to a few hundred KB, so four in the recipe doc would risk Firestore's 1 MiB document limit.
Recipe docs are also streamed to every device by the library listener and copied into the
persisted Zustand store (ADR 0004), so large fields there cost every launch. Older app versions
and recipe sharing read only `originalImage`.

## Decision

- Page 1 stays in `originalImage`, unchanged. Pages 2..N are stored one doc each at
  `bistros/{bid}/recipes/{rid}/pages/{n}` as `{ n, dataUrl }` (n = 2..4), and the recipe gets
  `pageCount: N`. Single-photo and older recipes have no `pageCount` and no page docs.
- `src/lib/firestore.ts` owns the paths: `saveRecipePages`, `loadRecipePages` (local cache
  first, then the server only for pages the cache lacks), and `deleteRecipeDoc(…, pageCount)`,
  which deletes the page docs by id along with the recipe. No listener and no collection-group
  query.
- The store's `addRecipe(recipe, extraPages)` writes them; `recipePages` (session only, not
  persisted) holds loaded pages by recipe id; `loadRecipePages(id)` runs when a multi-page
  recipe opens, so the pages land in Firestore's persistent cache for offline use.
- Pages are only saved once the library lives at `bistros/{uid}`: the one-off migration from
  `users/{uid}` (`api/migrate-bistro.ts`) copies recipe docs, not subcollections.
- Rules: already covered by `match /bistros/{bid}/{collection}/{document=**}` (members only),
  so no rules change. Account deletion already removes them: `recursiveDelete` on
  `bistros/{uid}` and `users/{uid}` (ADR 0011), now covered by `api/_tests/delete-account.test.ts`.
- `pageCount` is member-writable, so every reader clamps it to 1..4 (`safePageCount`,
  `src/lib/recipePages.ts`) before looping over pages.
- Shared copies keep page 1 only (`api/_utils/shareRules.ts` passes no `pageCount`).

## Consequences

- Recipe docs stay small; the extra pages cost reads only when a multi-page recipe is opened.
- Offline, a page shows only if this device saved it or opened the recipe online before (it's
  then in Firestore's local cache). Otherwise the viewer says the page isn't on this device yet.
  Firestore's cache is LRU, so a long-unopened recipe's pages can drop out of it.
- A recipe deleted by an older app version leaves its page docs behind (that version doesn't
  know about them). They are only reachable by bistro members and go with the bistro or account.
  Revisit with a cleanup if that ever matters.
- Anything that copies or moves recipes (sharing, migration, legacy sync) must decide whether
  to bring pages along; today none do.

## Alternatives considered

- **All pages in the recipe doc (array of data URLs):** risks the 1 MiB limit with 4 pages and
  bloats every library snapshot and the persisted store.
- **Page 1 duplicated into `pages/1`:** simpler reads, but stores the largest image twice.
- **Firebase Storage:** a new service, rules and deletion path for a few images per recipe.
- **Persisting loaded pages in the Zustand store:** would survive cache eviction, but needs
  per-bistro pruning in the scope cache; Firestore's cache already does this job.
