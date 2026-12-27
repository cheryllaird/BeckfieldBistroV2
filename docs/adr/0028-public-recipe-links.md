# 0028. Serve public recipe links as frozen copies from an unauthenticated API handler

- **Status:** Accepted
- **Date:** 2026-12-14
- **Deciders:** Cheryl Laird (PR reviewer)
- **PR:** issue #202

## Context

Recipes could only be shared with people who already have an account (ADR 0006 bistros, and
`api/share-recipe.ts` email shares). Users want to send one recipe to anyone, as a link that
opens without signing in (#202). Until now every `api/` handler required `getUser`, and
`firestore.rules` is the access boundary for client data (ADR 0002), so a signed-out visitor
has no way to read anything. Recipes can carry content the user doesn't own (cookbook photos,
text and images from websites), and the Terms promised that shared content stays private.

## Decision

- **Frozen copy.** `POST /api/public-recipe { bistroId, recipeId, create }` (signed in with a verified email, bistro
  member only) reads the recipe server-side and stores an allow-listed copy at
  `publicRecipes/{token}`: `{ fromUid, bistroId, recipeId, createdAt, recipe }`. The token is 192
  random bits (`publicRecipeRules.ts`). One link per recipe: posting again with
  `create: true` keeps the token and replaces the copy with the recipe as it is now, so edits go
  public only when a member shares again. Reuses the sanitisers and the
  50-a-day quota from `shareRules.ts`.
- **First unauthenticated handler.** `GET /api/public-recipe?token=` needs no sign-in. It returns
  only the allow-listed fields, rebuilt again on the way out, with `X-Robots-Tag: noindex` and
  `Cache-Control: no-store`, and a best-effort per-instance rate limit keyed by a hash of the
  caller's IP (the `/api/track` limiter). Unknown, malformed, revoked and orphaned tokens all get
  the same `404 { error: 'Not found' }`. No other handler may drop `getUser`.
- **Images and attribution.** The link carries all the recipe's photos (the owner's choice in PR
  review, reversing #202's criteria): the cover, whether stored as a data URL or hotlinked from
  another site, and the original page photos. Page 1 (`originalImage`) is in the copy; pages 2..N
  (ADR 0026) are served by `GET ?token=&page=n`, read from the recipe's own `pages` docs, so there
  is no second copy to delete. Only pages up to the copy's `pageCount` are served, and only image
  data URLs. Never served: the sharer's name, email or uid. The page loads a hotlinked cover with
  `no-referrer` and hides it if it fails. `source`/`sourceUrl` are kept and
  shown. By making a link the user confirms, under the Terms, that they have the right to share;
  there is no tick box (the owner's choice in PR review, reversing #202's criterion). Opening the
  panel only looks a link up: the server creates one only with `create: true`.
- **Revocation.** `DELETE /api/public-recipe?bistroId=&recipeId=` lets any bistro member stop
  sharing. Deleting a recipe calls it when online, and GET also drops a copy whose source recipe
  no longer exists, so a delete made offline still ends the link. Account deletion removes links
  by `fromUid` and links into the user's own bistro (ADR 0011).
- **No expiry.** Links last until revoked. They hold no data about people who haven't signed up,
  so ADR 0012 doesn't apply.
- **No rules entry.** `publicRecipes` has no `firestore.rules` match, so clients are denied, like
  `sharedRecipes`.
- **Client.** `/r/:token` is routed in `App.tsx` before any sign-in or setup gate and lazy-loaded
  (`pages/PublicRecipe`), and draws the recipe with the same components as the recipe page
  (`components/recipe`). It makes one plain `fetch` (`lib/publicRecipe.ts`) and never calls
  Firebase or the store. `App.tsx` still imports `lib/firebase`, so the SDK module loads and
  initialises (no listeners, no reads); on a device where the visitor is already signed in, Auth
  restores their own session as on any app page. Moving the signed-in tree behind a lazy import
  would avoid that at the cost of an extra chunk on every app start. `vercel.json` sends
  `X-Robots-Tag: noindex` on `/r/*` pages as well as the API. The Terms, Privacy and Copyright pages cover public links, and
  `termsVersion` moved so everyone accepts again (ADR 0013).
- **Saving from a link.** The page's one action is "Save this recipe" ("Add to my bistro" when
  `sessionHint` says this device was signed in; wording only). A tap stores the token in
  localStorage for a day (`lib/pendingSave.ts`) and opens the app; once the user is signed in, has
  accepted the Terms and their opening bistro is showing, `PendingRecipeSave` fetches the public
  copy and adds it to that bistro. Only a tap sets the token, never a URL, so opening a link can't
  add anything. The API gains nothing: the copy is the one anyone can read.
- **One way to share.** A recipe's Share offers only the link, for everyone. The email share (a
  private copy, including page 1 of a photo import) remains for recipes selected in the library,
  which have no link of their own.
- To fit the handler under Vercel's 12-function limit, tests move from `api/` to `api/_tests/`,
  and `api/_tests/function-count.test.ts` fails CI before a deploy would.

## Consequences

- Shared recipes can now be seen by people without an account: copyright complaints may point
  at a public link, and the takedown route is deleting `publicRecipes/{token}`.
- GET costs two Firestore reads per view (the copy and an existence check on the recipe). If
  link views grow large, cache the existence check or move to a revocation flag.
- The rate limit is per function instance and best-effort; a determined scraper still needs a
  192-bit token per recipe, so enumeration is not practical.
- Two members publishing the same recipe at the same instant can create two tokens; both work
  and both are removed by Stop sharing. Acceptable rather than adding a transaction.
- A member who leaves or is removed from a bistro keeps any link they already know until
  someone stops sharing it: inherent to frozen copies.
- Recipes in pre-bistro (`users/`) roots can't be published; the app migrates every account
  before use.
- Follow-ups (sub-issues of #202): link previews (OG tags, #203), a "Your public links" list.

- A hotlinked cover means a visitor's browser contacts that site, which sees their IP address, and
  the image disappears if the site moves or blocks it. The Terms cover the
  image. The server never fetches it.
- A saved copy is the recipient's own: Stop sharing doesn't remove it (the Terms say so).
- A link opened outside the installed app (iOS opens Safari) has separate storage, so an existing
  user may have to sign in there; the recipe then syncs to the app.
- A recipe already in the bistro (same title and method) is opened rather than added again. On a
  device whose library hasn't loaded yet, a duplicate is possible.
- Known and accepted for now (security review of PR #305): stopping a link at the same moment another
  member first creates it can miss the new one; Share or Copy makes a new link if another member
  has just stopped the old one; the daily quota counts existing links only; the copy of a recipe
  deleted offline stops being served at once but is only removed when its link is next opened;
  and a page doc changed by hand, which the app never does, shows without sharing again.
- Photos of cookbook pages can be seen by anyone with the link. This is the highest copyright risk
  of the feature: the sharer confirms under the Terms that they may share the photos, and any
  member can stop the link. Nothing removes copies already saved.

## Alternatives considered

- **Live view of the recipe** (serve the current recipe by id): edits and photos would leak
  through, and revoking would need a flag on every recipe. Rejected for the frozen copy.
- **Firestore rules allowing public reads of a collection:** the client would load the
  Firebase SDK for signed-out visitors, and field allow-listing would rest on rules alone.
- **Expiring links:** simpler retention, but recipients' bookmarks would break; nothing in the
  copy is about a person who hasn't signed up.
