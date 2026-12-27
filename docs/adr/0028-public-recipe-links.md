# 0028. Serve public recipe links from an unauthenticated API handler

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

- **A link points at the recipe; it isn't a copy.** `POST /api/public-recipe { bistroId, recipeId,
  create }` (signed in with a verified email, bistro member only) stores
  `publicRecipes/{token}`: `{ fromUid, bistroId, recipeId, createdAt }`. The token is 192 random
  bits (`publicRecipeRules.ts`). One link per recipe. Opening
  the Share dialog makes it if there is none (the owner's choice, 2026-12-27), so the link is there to
  see and copy at once; until it is sent, nobody else has the token. After Stop sharing, a new one is
  made only by asking for it or opening Share again. Without `create: true` the endpoint only looks
  a link up. The link always shows the recipe as it is now, so a corrected
  quantity reaches everyone who has it. Reuses the 50-a-day quota from `shareRules.ts`.
- **First unauthenticated handler.** `GET /api/public-recipe?token=` needs no sign-in. It reads the
  link, then the recipe, and returns only fields rebuilt from an allow-list, with
  `X-Robots-Tag: noindex` and `Cache-Control: no-store`, and a best-effort per-instance rate limit
  keyed by a hash of the caller's IP (the `/api/track` limiter). Unknown, malformed, revoked and
  orphaned tokens all get the same `404 { error: 'Not found' }`. Only the recipe's allow-listed fields are read from
  Firestore. No handler outside this ADR may drop `getUser`.
- **Link previews (#203).** Chat apps read a page's HTML without running it, so `vercel.json`
  rewrites `/r/:token` to `api/public-recipe-page.ts`. It serves the built `index.html` (bundled by
  `includeFiles`) with the recipe's title, servings, time and cover as escaped `og:` tags. Any
  failure, and any unknown or stopped link, gets the plain page, and the app takes it from there.
  A preview image can't be a data URL, so `api/public-recipe-image.ts` serves an uploaded cover
  re-encoded as a 1200×630 JPEG. It decodes only photo formats, whatever the data URL claims: an
  SVG can take minutes to draw. Both are signed-out and read through the same `loadPublicRecipe`,
  so a cover withheld from the page is withheld here too, and the card shows the logo. They are
  cached at the edge for 60 seconds, so a stopped link's preview ends within about a minute. The
  service worker leaves `/r/` to the network.
- **No photos of the original page.** `originalImage` and the `pages` docs (ADR 0026) are never
  served: they are often cookbook pages, and the visitor already gets the recipe as text. A photo
  import's cover *starts as* the page photo, and imports before August 2026 kept no `originalImage`
  to tell them by. So an uploaded cover is served only when `Recipe.coverReplaced` is true (set by
  `RecipeForm` when the user picks one, and on copies saved from a link) or `importMeta` says the
  recipe came from a URL or was typed in and it has no `originalImage` (one there means a photo
  import came first and may have left its cover; the server reads that field only to check). That errs towards leaving out a good cover on an older
  recipe until the user replaces it. The Share dialog doesn't mention this (the owner's choice, to keep
  it short). A cover hotlinked from another site is
  served; the page loads it with `no-referrer` and hides it if it fails.
- **Attribution.** `source`/`sourceUrl` are shown; the sharer's name, email and uid never are. By
  making a link, which opening Share does, the user confirms, under the Terms, that they have the right to share; there is no
  tick box (the owner's choice, reversing #202's criterion).
- **Revocation.** `DELETE /api/public-recipe?bistroId=&recipeId=` lets any bistro member stop
  sharing, after a confirmation, since links already sent stop for good. Deleting a recipe calls it
  when online, and GET drops a link whose recipe no longer exists, so a delete made offline still
  ends it. Account deletion removes links by `fromUid` and links into the user's own bistro (ADR 0011).
- **No expiry.** Links last until revoked. They hold no data about people who haven't signed up,
  so ADR 0012 doesn't apply.
- **No rules entry.** `publicRecipes` has no `firestore.rules` match, so clients are denied, like
  `sharedRecipes`.
- **The public page never loads the app.** `App.tsx` lazy-loads the signed-in app
  (`AuthenticatedApp.tsx`), the public page and the legal pages as separate chunks. Loading the
  Firebase SDK is not harmless: on phones and Safari, Auth contacts Google as soon as it
  initialises. So nothing `main.tsx`, `App.tsx` or `pages/PublicRecipe` imports statically may reach
  `lib/firebase` or the store; `PublicRecipe.test.tsx` fails if it does. `ErrorBoundary` imports
  error reporting only on a crash. The service worker, which downloads the whole app, isn't
  registered on `/r/`. Cost: one more request on a first visit to the app; after that the service
  worker has every chunk. `vercel.json` sends `X-Robots-Tag: noindex` on `/r/*` as well as the API.
- **Saving from a link.** The page's main action is "Save this recipe" ("Add to my bistro" when
  `sessionHint` says this device was signed in; wording only). A tap stores the token and title in
  localStorage for a day (`lib/pendingSave.ts`) and opens the sign-in page, which skips the splash,
  names the recipe and offers a way back. Once the user is signed in, has accepted the Terms and
  their opening bistro is showing, `PendingRecipeSave` fetches the recipe and adds it. Only a tap
  sets the token, never a URL, so opening a link can't add anything.
- **Other apps' built-in browsers.** Google refuses sign-in inside them and it is our only sign-in,
  so Save there asks the visitor to open the page in their own browser (`lib/inAppBrowser.ts`, a
  user-agent list), with a way to try anyway in case the guess is wrong.
- **One way to share.** A recipe's Share offers only the link, for everyone. The email share remains
  for recipes selected in the library, until #310 replaces it.
- To fit the handler under Vercel's 12-function limit, tests move from `api/` to `api/_tests/`,
  and `api/_tests/function-count.test.ts` fails CI before a deploy would.

## Consequences

- Any member's edit to a shared recipe is public straight away. A new `Recipe` field stays private
  until it is added to the allow-list.
- Shared recipes can now be seen by people without an account: copyright complaints may point
  at a public link (the page links to the policy and has "Report this recipe"), and the takedown
  route is deleting `publicRecipes/{token}`.
- Each view costs four Firestore reads: two for the page and two for the recipe it then fetches.
  An uploaded cover not marked `coverReplaced` adds one to each, to check for a kept page photo.
- `/r/` pages wait on a function, and need the network even with the app installed.
- A preview card shows a title and image the sharer chose, under the app's name. "Report this
  recipe" and deleting the link are the remedies.
- Adding a query string gets round the edge cache, leaving only the per-instance rate limit; a
  Vercel firewall rule on `/r/*` and `/api/public-recipe*` would be the stronger limit.
- Chat apps keep their own copy of a preview: stopping a link or editing the recipe doesn't change
  messages already sent.
- The rate limit is per function instance and best-effort; a determined scraper still needs a
  192-bit token per recipe, so enumeration is not practical.
- Two members publishing the same recipe at the same instant can create two tokens; both work
  and both are removed by Stop sharing. Acceptable rather than adding a transaction.
- A member who leaves or is removed from a bistro keeps any link they already know, and so sees
  later edits to that recipe, until someone stops sharing it.
- Recipes in pre-bistro (`users/`) roots can't be published; the app migrates every account
  before use.
- A hotlinked cover means a visitor's browser contacts that site, which sees their IP address, and
  the image disappears if the site moves or blocks it. The server never fetches it.
- A saved copy is the recipient's own: later edits and Stop sharing don't touch it (the Terms say so).
- A link opened outside the installed app (iOS opens Safari) has separate storage, so an existing
  user may have to sign in there; the recipe then syncs to the app.
- A recipe already in the bistro (same title and method) is opened rather than added again. On a
  device whose library hasn't loaded yet, a duplicate is possible.
- Known and accepted: stopping a link at the same moment another member first creates it can miss
  the new one; a Share dialog left open can share a link another member has just stopped; the daily
  quota counts existing links only; an app version from before `coverReplaced`, left open on the
  edit form while another member swaps the cover, can put the page photo back as a shared cover; and a user who deliberately sets a page photo as the cover shares it.
- Follow-ups: a "Public links" list (#204), links to several recipes (#310).

## Alternatives considered

- **A frozen copy, refreshed when shared again** (the first version of this PR): edits stay private
  until re-shared, but people keep seeing mistakes that have been corrected, and it duplicates
  photos, can exceed Firestore's 1 MiB limit and needs care to stop a refresh racing with Stop
  sharing. The recipe has to be read on each view anyway, to notice it was deleted.
- **Sharing the original page photos** (also in the first version): the highest copyright risk of
  the feature, for little the visitor needs.
- **Firestore rules allowing public reads of a collection:** the client would load the
  Firebase SDK for signed-out visitors, and field allow-listing would rest on rules alone.
- **Expiring links:** simpler retention, but recipients' bookmarks would break; nothing in the
  link is about a person who hasn't signed up.
