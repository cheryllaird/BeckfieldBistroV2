# Beckfield Bistro — Functional Specification

Beckfield Bistro takes the tedious work out of home cooking. Its job is to take recipes
from wherever they live — a website, a cookbook photo, a handwritten card, or the
user's own head — and turn them into a connected workflow: a searchable recipe
library, a weekly meal plan, and a shopping list that knows what you already
have.

This document specifies **what the app does** — its capabilities, the logic behind
them, and the behaviour that makes it useful. It is deliberately light on layout
and visual design; the focus is functionality: the intelligent extraction, the
ingredient math, the sync model, the offline guarantees, and the rules that make
each feature behave the way it does.

---

## 1. What makes the app distinctive

At a glance, the features that define Beckfield Bistro:

1. **Multi-strategy AI recipe extraction** from web URLs and photos, with graceful
   fallbacks that always try to return a usable recipe rather than failing.
2. **An ingredient normalisation & consolidation engine** that understands that
   "2 finely chopped scallions" and "spring onions, sliced" are the same thing,
   and can add quantities together across recipes.
3. **Shopping-list generation from the meal plan** that scales every recipe to its
   planned servings, merges duplicate ingredients, and **omits pantry staples the
   user already owns**.
4. **Serving-aware scaling** everywhere — recipes, planned meals, and shopping
   quantities all recompute from a servings number.
5. **Conflict-free multi-device sync** — two people (or one person on two devices,
   one of them offline) can edit the same shopping list and both sets of changes
   survive and merge.
6. **Offline-first operation** — the library, planner, list, and pantry all work
   with no connection; changes reconcile when back online.
7. **Bring-your-own AI key** — extraction runs on each user's own (encrypted)
   Gemini API key, so cost and quota belong to them.
8. **Peer-to-peer recipe sharing** by email address.

The rest of this document details each of these.

---

## 2. Core domain concepts

The app manages five kinds of data. The first four (recipes, meal plan, shopping
list, store cupboard) belong to a **bistro** — a shared library that one or more
people can open — and live-sync across every member's devices (see §12).

- **Recipe** — title, source (site/cookbook name), optional source URL, optional
  cover image, optional retained original photo, servings, prep time and total
  time (free-text), an ordered list of method **steps**, and ingredients organised
  into one or more named **sections**. Each ingredient carries a name, a numeric
  quantity, a unit, and the original text line it came from.
- **Meal-plan entry** — a dated entry attaching either a saved recipe, a free-text
  "custom" meal, or a "dining out" note to a specific calendar date, with a
  servings count and an optional meal time (breakfast / lunch / starter / dinner / side / snack).
- **Shopping-list item** — a line of text, a category, which of the two lists it
  belongs to (**Immediate** or **Stock up**), a checked/in-basket flag, a sort
  order, an optional link back to the **meal sources** that contributed it, and
  (for generated items) a normalised dedup key.
- **Pantry ("Store cupboard") item** — a staple the user always keeps in stock,
  with a category; used to *exclude* ingredients from generated shopping lists.
- **Recipe share** — a full copy of a recipe addressed to a recipient's email, so
  it appears in their library.

- **Bistro** — a named, shared library with a list of members. Every user owns
  exactly one (their own), and can be invited into other people's.

The list of **known recipe sources** (used for source autocomplete) belongs to the
bistro. Whether a **Gemini API key** is on file is personal and never shared.

---

## 3. AI recipe extraction

Extraction is the app's headline capability. The user can create a recipe by
pointing at a **URL**, supplying a **photo** (camera or gallery), or typing it in
manually. The URL and photo paths use AI and require the user's Gemini key and a
connection; manual entry always works.

The design principle throughout: **prefer the most faithful source available, and
degrade gracefully so a legible input almost always yields a usable recipe.**

### 3.1 URL extraction — strategy ladder
Given a recipe web address, the app fetches the page and tries, in order:

1. **The page's own structured recipe data** (schema.org/Recipe JSON-LD). This is
   the site's machine-readable recipe, so it is exact to source, instant, free,
   and needs no AI. Most recipe sites publish it. Ingredients,
   steps, yield/servings, and prep/total times are parsed directly (ISO-8601
   durations converted to friendly text). If that data lists the ingredients without
   headings, headings such as "For the sauce" are taken from the page itself, but only
   when its visible list matches exactly.
2. **AI structuring of the page text** — if there is no usable structured data,
   the page's visible text is handed to the model to structure into the recipe
   shape.
3. **A clear failure** — if neither yields a recipe, the user is told to try a
   different URL or enter it manually.

In all cases the app also pulls the page's lead image (from structured data,
`og:image`, or `twitter:image`) to use as the cover, and retains the source URL so
the recipe can link back to the original.

### 3.2 Photo extraction — strategy ladder
Given a photo (of a cookbook page, recipe card, screenshot, or printout), the app
tries, in order:

1. **Direct AI vision** — the model reads the image and returns structured recipe
   data. This is the most accurate transcriber when it isn't blocked.
2. **OCR + AI structuring** — if vision fails for an ordinary reason (an error or
   unreadable output), the image is transcribed **deterministically** with
   on-device-style OCR (including image preprocessing and multi-column reflow),
   and only the resulting *text* is handed to the model to structure.
3. **Deterministic local parsing** — if AI is unavailable (e.g. the key is out of
   quota), or the model declined the recipe under its copyright (recitation)
   filter, a built-in parser structures the OCR text into a recipe with no AI at
   all. A copyright block is respected: the same content is never sent back to
   the model in another form.
4. **A clear failure** — only if the photo can't be read by either vision or OCR,
   with guidance to take a clearer, well-lit photo of just the ingredients and
   steps, or enter it manually.

Most recipes are one photo: after cropping it the user taps **Create recipe** and
extraction starts, with no extra screen. A recipe that runs over several pages can
be imported from **up to 4 photos**: the cropper's **Add next page** keeps the photo
and goes straight back to where it came from (the camera reopens, or the photo
picker), so the user shoots or picks the next page with no choice in between. Each
next page's cropper offers **Create recipe from N pages** or Add next page again; at
the 4th page the second choice is **Review pages**. Photos picked together from the
gallery are added one by one ("Add page N"), and the last one gets the same choice.
Backing out of the camera or picker shows the pages: one large with Create recipe,
or two or more as numbered thumbnails headed "N pages · 1 recipe", each removable,
with "Add next page" (camera or gallery). The limit is only mentioned once it's
reached. All pages are read together as one recipe; a 5th is refused ("Up to 4
pages"), and a set too large to send even after re-compressing asks the user to
remove a page. If the pages can't
all be read in time, the user is told so, never given a recipe with pages missing
(ADR 0021).

The captured photo (page 1 of a multi-page import) becomes the recipe's cover image,
and a second, leaner copy is kept as the recipe's **original photo** — so the page the text was read from stays
viewable even after the cover is swapped for a picture of the finished dish. Every
other page of a multi-page import is kept too, in the same leaner form, and saved
alongside the recipe (not inside it, so the recipe stays small; ADR 0026). Recipes
sent by email keep page 1 only; a shared link never shows them (§9.1).

In the recipe form the cover can be set or replaced the same ways a recipe is captured:
**Take photo** or **Gallery** (either is cropped, then resized), or **URL** to paste an
image link.

### 3.3 Faithfulness rules (applies to every AI path)
Extraction is tuned to mirror the source, not "improve" it:

- **Step granularity matches the source:** exactly one step per numbered step or
  paragraph — steps are never split finer or merged coarser than the original,
  and numbered recipes keep their numbering grouping even when a step spans
  several sentences.
- **Ingredient lines are preserved:** the original text of each ingredient is kept
  verbatim (OCR paths fix only obvious character-level scan errors); lines are not
  rewritten, reordered, or normalised at extraction time.
- **Ingredient grouping is preserved:** named groups (e.g. "For the dressing",
  "For the sauce") become named sections; a single unlabeled group stays one
  section.
- **Sensible defaults:** missing fields fall back cleanly (e.g. servings default to
  4, empty strings/arrays elsewhere).

### 3.4 Robust, specific error handling
Each failure mode produces a distinct, actionable message rather than a generic
error: AI **rate-limit / daily-quota exhausted**, AI **temporarily overloaded**,
**copyright-recitation block** (content matches a copyrighted source too closely to
copy), **unreadable photo**, **site blocks automatic imports** (the page timed out
or refused us; the user is pointed to Photo or Manual), and **unfetchable/invalid URL**. Transient overloads
are retried once, then a secondary model on its own quota bucket is tried; a quota
block on the primary model goes straight to it. Each AI call has a time limit and the
whole extraction answers within about 50 seconds: when the AI is too slow, the user
is told it is busy and to try again, rather than the request being cut off. Manual entry is always
offered as the ultimate fallback.

### 3.5 Extraction is reviewable
Every extraction — however it was produced — lands in the editable recipe form
pre-filled, so the user reviews and corrects before saving. Extraction never
writes a recipe silently.

### 3.6 Bring-your-own key model
Extraction runs on **each user's own Google Gemini API key**:

- The key is entered once in Settings and stored **encrypted server-side**; it is
  never shown back and never crosses the wire on subsequent extraction requests
  (it's looked up and decrypted server-side per request).
- Usage and quota are billed to the user, not shared across all users — including
  other members of a shared bistro, who each need their own key.
- Without a key, the AI capture modes are unavailable and prompt the user to add
  one (with a link to get a free key); manual entry still works.
- The app tracks, per user's key, that free-tier rate limits exist and surfaces
  quota errors as such.

---

## 4. Recipe library & management

- **Storage:** every recipe the user creates, extracts, or accepts from a share
  lives in the bistro they're viewing and syncs across all its members' devices.
- **Hidden import metadata:** a recipe created from New Recipe stores `importMeta` (how it was
  added: URL, photo or manual; the extraction route; which of title, ingredients and steps were
  edited before the first save). Meal entries store `addedFrom` (plan, recipe detail or library).
  Neither is shown or shared; they feed the usage report (ADR 0017).
- **Anonymous usage counters:** the app counts, without any user or bistro id, recipe imports
  started, saved and abandoned (by URL, photo or manual), how many items the store cupboard kept
  off each generated shopping list (bucketed), and whether it runs installed or in a browser
  (once per launch). Counts go to `POST /api/track` and only while online in production builds;
  nothing is queued or stored on the device (ADR 0022).
- **Adding a recipe:** an **Add recipe** button floats centred above the bottom nav and opens
  New Recipe, where the user picks URL, Photo or Manual.
- **Page actions float in one place:** a page's main action sits in the same spot as Add recipe,
  centred just above the bottom nav: **Plan this meal** on a recipe, and **Cancel / Save recipe**
  on the add and edit recipe form (a save error shows just above them). Undo toasts appear there too.
- **Search:** the library is filterable live by **title, source, or any ingredient
  name** — so "what can I make with aubergine?" is answerable. Search and sort sit in a bar at
  the top of the library that slides away while scrolling down and comes back on any scroll up
  (it stays put while the search box has focus or holds a query).
- **Sort:** the library sorts by **Newest** (default) or **Most planned** — how many times a
  recipe has been on this bistro's meal plan, past and future, by any member (custom and
  dining-out entries don't count). Ties, including never-planned recipes, fall back to newest
  first. The count is derived live from the meal plan, so it works offline and isn't stored or
  shown. Sorting applies to search results too. The choice isn't remembered: each visit starts
  on Newest.
- **Serving-aware viewing:** on a recipe, a servings control rescales **every
  ingredient quantity live**, rendering results as friendly fractions (½, ¾, ⅓,
  etc.). The scaling ratio is applied from the recipe's base servings.
- **Source memory & autocomplete:** sources used before in this bistro are
  remembered and offered as autocomplete, most recently used first (by the
  newest recipe with that source). 'Unknown' is never suggested.
- **Editing:** any recipe can be edited via the same structured form (sectioned
  ingredients + ordered steps), including multi-section ingredient grouping.
- **Original preserved:** when a recipe was extracted from a photo, the app retains
  the photo the text was read from; when extracted from a URL it retains the source
  link. When an original image exists, the recipe's overflow menu offers — alongside
  Edit — **View original image**, opening it full-screen whether it is hosted or was
  captured in-app. For a multi-page import it shows "Page 1 of 3" and steps between
  pages with previous/next buttons, a swipe or the arrow keys. Recipes with no
  original image simply don't show the entry.
- **Deletion** removes the recipe, and every kept page of its photo, from the library
  across all devices (with confirmation).
- **Tipping:** "Buy me a coffee" opens Ko-fi's donation panel in an in-app sheet (ADR 0018). It's
  in the user menu and on a "Support Beckfield Bistro" card in Settings. When a user saves their own
  5th or 10th recipe (counted in the bistro being viewed), a dismissible thank-you note with the same
  button appears above the library. The note appears at most once per device (remembered locally,
  not synced) and goes away when dismissed or the button is tapped. The panel is loaded only while
  the sheet is open; offline, the sheet says tipping needs a connection. A link in the sheet opens
  Ko-fi in the browser as a fallback.

---

## 5. Meal planning

The planner answers "what are we eating, and when?"

- **Three entry types per day:** a **saved recipe**, a **custom** free-text meal
  (not in the library), or a **dining-out** note with an optional location.
  When searching the library from a day, the typed text can be added as a custom meal even if
  some recipes match, unless a recipe already has exactly that title.
- **Meal times:** each entry can be tagged breakfast / lunch / starter / dinner / side / snack (or
  untimed), and entries on a day are ordered by meal time. Untimed entries show and sort as dinner,
  so sides come after them.
- **Per-entry servings:** each planned meal carries its own servings count,
  independent of the recipe's default — this is what shopping quantities scale to.
- **Add from anywhere:** a recipe can be planned from the library (a quick-plan
  action that pre-selects the next open day), from the recipe detail, or from
  within a day.
- **Move & manage:** planned meals can be moved to a different date, have their
  servings changed, and be removed (with confirmation).
- **Custom → recipe promotion:** a custom (typed) meal can be opened straight into
  the Add-Recipe form pre-filled with its title, to "digitise" it into a real
  recipe.
- **Two time horizons:** a **week view** for active planning (navigable
  week-to-week), and a **month history view** — a glanceable record of what was
  planned on every day, past and future.

---

## 6. The ingredient engine (normalisation & consolidation)

This is the logic that makes the shopping list smart. It runs whenever ingredients
are combined — generating a list from the plan, or adding a single meal to an
existing list.

### 6.1 Unit normalisation
Units are canonicalised so equivalent measures match and combine: grams→g,
kilograms→kg, ounces→oz, pounds→lb, millilitres→ml, litres→l, teaspoons→tsp,
tablespoons→tbsp, cups and other unlisted units singularised (cans→can,
handfuls→handful), etc. **Count-style "units" that carry no real measure** —
clove, piece, each, whole — are treated as *no unit*, so "2 cloves garlic" and
"2 garlic" reconcile.

### 6.2 Name normalisation
Ingredient names are reduced to a canonical form for matching:

- **Singular/plural unified** (tomatoes ↔ tomato), keeping the whole word — only
  the hissing and -o stems take a full "es" plural, so oranges → orange but
  tomatoes → tomato.
- **Prep descriptors stripped** — leading ("finely chopped parsley" → parsley,
  "diced onion" → onion) and trailing ("garlic cloves" → garlic, "basil leaves" →
  basil, "lemon wedges" → lemon).
- **Comma clauses dropped** ("broccoli, cut into florets" → broccoli).
- **Bracketed notes dropped** when they describe the same ingredient — prep
  ("(finely chopped)"), the part used ("orange (zest and juice)" → orange), the
  size to buy ("(400g tin)"), or the grade ("egg (large, beaten)" → egg).
  Brackets naming a different thing are kept.
- **Part-of-the-ingredient phrasing folded** ("juice of 1 lemon", "lemon juice",
  "zest of an orange" → the whole fruit). Orange and grapefruit keep their
  " juice", since that one is bought by the carton.
- **Loose measures pulled out of the name** ("a handful of coriander" →
  coriander, measured as 1 handful).
- **Freshness and size qualifiers stripped** ("fresh coriander" → coriander,
  "2 large oranges" → orange). "Dried" is deliberately kept — dried herbs are a
  different product on a different shelf.
- **Regional synonyms unified** — cilantro↔coriander, zucchini↔courgette,
  eggplant↔aubergine, scallion / green onion↔spring onion, arugula↔rocket.

### 6.3 Consolidation
Items sharing the same *normalised name* are merged — the unit is **not** part of
the key, so an ingredient a plan wants two ways still lands on one line of the
list. Quantities (scaled to each meal's servings first) are then summed per unit
family:

- **Convertible units add up**, totalled in the finest unit present: 1 kg + 500 g
  → "1500 g", 2 tbsp + 1 tsp → "7 tsp". Mass (mg/g/kg/oz/lb) and volume
  (ml/l/tsp/tbsp/cup) are the two families.
- **Amounts that can't be added** sit side by side, with the one worth shopping by
  first — whole items, then measured amounts, then loose ones like a handful:
  "1 lemon (+ 2 tbsp)", "100 g coriander (+ 1 handful)".

Quantities render as friendly fractions (e.g. "1 ½ cup flour"), and units are
put back in the plural where it reads better ("2 handfuls").

### 6.4 Category auto-detection
Every item is auto-assigned to one of ten grocery categories — **Vegetables,
Fruit, Herbs & Spices, Bakery, Meat & Seafood, Dairy & Eggs, Pantry, Frozen,
Beverages, Other** — by keyword matching against a curated ingredient dictionary,
where the most specific keyword match wins (e.g. "cherry tomato" → Vegetables via
the specific match, not a generic one). Categories drive grouping and the
auto-sort order.

**Remembered choices.** When anyone in the bistro moves an item to another
category — on the shopping list or in the store cupboard — that choice is
remembered for the ingredient (keyed by its normalised name, so "200 g rice
noodles" and "Rice noodle, soaked" share it) and wins over keyword matching
wherever the ingredient is added again: a generated list, a meal added from the
plan, a typed item, a cupboard item. On the list, every line of that ingredient
moves together. Moving it back to the keyword category forgets the choice.
Stored per bistro in `categoryOverrides` (one doc per ingredient); every change
is also appended to the `categoryOverrideLogs` audit trail.

**Pantry shelves.** Items in Pantry also sit on a **shelf**: Oils & Vinegars,
Condiments & Sauces, Pasta, Rice & Grains, Tins & Jars, Baking, Nuts, Seeds & Dried
Fruit, Spreads & Syrups, or Other pantry. The shelf is worked out from the name
(same most-specific-match rules as categories) and never stored on items, so
existing items have one straight away. A shelf choice made in an item sheet is
remembered for the ingredient across the bistro in `shelfOverrides` (one doc per
ingredient, separate from `categoryOverrides` so older app versions can't wipe
it); choosing the worked-out shelf again forgets it. See ADR 0023.

### 6.5 Source tracking
Generated/merged items remember **which planned meals contributed them** and in
what scaled quantity, so a shopping item can show a "used in these meals"
breakdown, and re-adding the same meal is idempotent (never double-counts).
When a meal folds into an item the user typed with an amount, that amount is kept
as a source too, shown as "Added by you" (it has no meal, so it never blocks a
re-add), so later merges still count it.

---

## 7. Smart shopping list

The list turns the plan into something you actually shop from.

### 7.0 Two lists — Immediate and Stock up
The shopping list is split into **two independent lists the user switches between
with tabs (or a left/right swipe on the list, with a sliding transition)**: an
**Immediate** list for the current shop, and a **Stock up** list for staples to
top up later. Each list keeps its own items, progress, and
"In basket" group, and every shopping action — adding, checking off, reordering,
auto-sorting, and clearing — acts only on the list currently in view; the other
list is left untouched — the one exception is **moving an item** (the List
switch in the item sheet), which takes it to the other list as an
unticked manual item (no recipe link) at the bottom of that list's unticked items;
a matching item already there is kept alongside it, not merged. Items that predate this split (and any item without an
explicit list) belong to **Immediate**, so existing lists carry over unchanged.

### 7.1 Generation from the plan
- The user picks which of the **recipe meals planned across the current and next
  week** to include (all pre-selected; deselect to exclude).
- The engine (§6) scales each recipe to its planned servings, consolidates
  duplicate ingredients across all selected meals, categorises them, and produces
  the list.
- **Item preview:** below the meals, every item the list will hold is shown under
  **Will add**, ticked; unticking one leaves it off (Generate is disabled when
  nothing is ticked).
- **Pantry exclusion:** any ingredient the user keeps in their **Store Cupboard**
  (§8) is omitted. The skipped staples are listed under **In store cupboard**, each unticked with the cupboard item that covered it
  (e.g. "sea salt flakes", "Cupboard: salt"); ticking one adds it anyway. Bare herb and root names mean the fresh
  thing ("coriander" is fresh coriander, "ginger" is root ginger), so a dried or
  ground cupboard item such as ground coriander never covers them, nor the
  reverse. Ticked staples are included when the
  list is generated (and only for that generate — choices aren't remembered). This
  is the key "don't buy what you already have" behaviour.
- **Targets the Immediate list:** generated items always populate the **Immediate**
  list (replacing its previous contents); the **Stock up** list is never altered by
  generation.

### 7.2 Incremental building
- Individual planned meals can be added to an existing list one at a time. Tapping
  the cart on a planned recipe meal opens a **preview** of what will change, laid
  out like Generate's (§7.1): each item as it will read once added ("500 g
  spaghetti", with "Adds to 100 g spaghetti" when it folds into an item already
  there), all ticked, then the store cupboard staples, unticked. **Add** puts on
  only the ticked items; Cancel changes nothing; choices aren't remembered. Opened
  again for a meal already added, it offers only what isn't on the list yet, or
  says "Everything's already on the list". Custom meals still add in one tap. The
  ingredients merge into what's already there (deduping by the same key logic, and
  refusing to add the same meal twice). A meal merges only into unticked Immediate
  items; a matching ticked or Stock up item is left alone and a new unticked
  Immediate line is added instead.
- Items can also be **added manually** by typing; manual items are auto-categorised
  from their text and land on the list currently in view (Immediate or Stock up).
  A meal added later folds into an unticked typed Immediate item for the same
  ingredient and **counts its typed amount**: "100 g flour" plus a meal's 200 g
  reads "300 g flour". The amount can be typed before or after the name ("100g
  flour", "100 grams flour", "flour 100g", "lemons x2"); amounts that don't add up
  trail in brackets ("200 g flour (+ 2 bags)"). When the typed amount can't be
  read (or there is none), the typed item is left as it is and the meal adds a
  second line, so nothing the user typed is lost.
- **Pantry exclusion applies to every recipe-derived add** (§8), not just
  generation: the meal preview lists its in-stock store cupboard ingredients
  unticked, and ticking one puts it on the Immediate list with the meal as its
  source, without duplicating an item already there. Both places match the cupboard
  the same way. The preview is worked out by the same merge that runs on **Add**,
  against the list as it is at that moment, so changes synced in while it is open
  are kept. **Manually typed items are always added** — typing is an explicit
  request to buy something, so the cupboard never blocks it.

### 7.3 Shopping & curating
- **Check-off** with running progress (checked/total); checked items collect in an
  "In basket" group.
- **Curate:** in edit mode each row has only a drag handle (reorder, including
  one-tap **auto-sort by category**, with Pantry items ordered by shelf); tapping the item opens an **item sheet**
  where changes apply instantly: rename, recategorise (remembered for that
  ingredient from then on — see §6.4), switch list (Immediate / Stock up), and
  remove. For Pantry items the sheet shows a second row of **shelf** choices (§6.4). Moving or removing shows a short "Moved to … / Removed … · Undo" toast.
- **Undo:** list-changing actions (check, remove, edit, sort, reorder, move to the
  other list) are revertible.
- **Meal-source insight:** any generated item can reveal the recipes and scaled
  quantities behind it.

---

## 8. Store Cupboard (pantry)

- A user-maintained list of **staples always in stock** (oils, spices, flour,
  etc.), each auto-categorised.
- Each item has an **in stock** switch (default on; items from before the switch
  count as in stock). Switching an item **off** asks whether to **Add to Stock up**,
  **Add to Immediate** or **Skip**: the first two put an unticked item with the same
  name and category at the top of that list (or say "Already on your list" and add
  nothing if an unticked match is on either list); Skip adds nothing. The item stays
  in the cupboard, shown dimmed. **Out-of-stock items are not skipped** when meals
  are added or a list is generated; switching back on makes them skipped again.
  Ticking the item off the shopping list does not restock it.
- Each row shows a drag handle (reorder, plus **auto-sort by category**), the name
  and category, the in-stock switch and a "more" button. Tapping the name or "more"
  opens an **item sheet** to recategorise (one tap; remembered for that ingredient —
  see §6.4), pick a **shelf** for Pantry items (§6.4) or **remove** the item.
- Its main functional purpose: **recipe ingredients matching an in-stock pantry item are
  excluded from the shopping list** — whether the list is generated wholesale or a
  single meal is added to it (matched via the same normalised-name logic as §6, so
  "olive oil" in the pantry suppresses "extra-virgin olive oil" from the list).
  Manually typed items are never suppressed.
- Matching also covers **variants of a staple**: qualifiers that describe a kind of
  the same thing ("sea", "flaky", "ground", "fresh", "caster", …) are ignored, so
  "salt" in the cupboard suppresses "sea salt flakes"; and a staple suppresses
  ingredients it heads ("oil" suppresses "sunflower oil"). Staple names that also
  head unrelated ingredients — pepper, butter, cream, milk, onion, sugar, beans,
  peas, corn, squash — match by full name only, so cupboard "pepper" never
  suppresses bell peppers.
- Duplicate staples (by normalised name) are silently prevented.
- Skipped staples are never hidden: wherever a meal is added (§7.1, §7.2) they are
  listed, unticked, and can be ticked to add them anyway. To always buy something, take it out of the cupboard.

---

## 9. Recipe sharing

- Recipes selected in the library can be sent to **another person by email address** — a full,
  independent copy (images, sectioned ingredients, steps), not a link back to the
  sender's copy.
- **One or many** at once, to a single recipient. A single recipe's own Share uses a link
  instead (§9.1).
- **Guardrails:** the recipient email must be well-formed, and a user can't share
  with themselves.
- **Receiving:** shares addressed to the signed-in user's email appear in a
  "Shared with you" inbox, a tab beside **All** in the library that appears only while shares
  are waiting and shows how many. Each can be **saved** (copied into the bistro the
  recipient is currently viewing) or **dismissed**, individually or all at once.
- Sharing is for people outside your bistros; members of a bistro already see all
  its recipes.
- Delivery is account-to-account and shows up whenever the recipient next signs in;
  it doesn't require the two users to be online simultaneously.
- **Expiry:** a share nobody saves or dismisses is deleted after **90 days**, so the
  recipient's email address isn't kept indefinitely.

### 9.1 Public links

- **Share** on a recipe leads with one link (`/r/<token>`) for everyone, with or without an
  account, sent with the phone's share sheet or copied. There is no email option here; sending by
  email is for several recipes at once, from the library (above). Sharing the same recipe again
  keeps the same link. The Terms, not a tick box, cover the right to share: making a link confirms it.
- Opening Share makes the link if there isn't one, so the link, Share, Copy link and Stop sharing are
  always there. Nobody else has the link until it is sent.
- The link always shows the recipe as it is now: edits appear without sharing again.
- The page shows the recipe as the app does: title over the cover, Ingredients and Method tabs,
  adjustable servings. Editing and planning aren't there. It is marked "Shared from Beckfield
  Bistro" and shows the recipe's source and link, never the sharer's name or email. Search engines
  are asked not to index it. Its footer links to Privacy, Copyright and "Report this recipe" (an email).
- Pasted into a chat, the link shows a preview: the recipe's title, servings, total time and cover,
  or the app's logo when there is no cover to show. A stopped or unknown link shows the app's own.
- **Photos of the original page are never shown.** A photo import's cover is that photo until the
  user replaces it, so until then the page has no cover. The same goes
  for an uploaded cover on an older recipe, where the app can't tell. Other covers are shown,
  including one from another website.
- Its button is **Save this recipe**, or **Add to my bistro** on a device that is signed in.
  Signed-out visitors go straight to a sign-in page that names the recipe and can go back to it;
  then the recipe is added automatically to the bistro that opens, and shown. If it's already there,
  the app opens it instead (same title and method, or same ingredients when there is no method).
  If the user has moved on from the library by the time it saves, the app stays put and offers
  **View**. An unfinished sign-in is forgotten after a day.
- Google doesn't allow sign-in inside other apps' built-in browsers (Instagram, Facebook), so
  Save there asks the visitor to open the page in their own browser first.
- Any bistro member can **Stop sharing**, after confirming: links already sent stop for good, and
  sharing again makes a new one. The link also stops working when the recipe or the
  sharer's account is deleted; a stopped link looks exactly like one that never existed.
- Offline, the option shows "You're offline" and sends nothing. Links don't expire.
- Design: [ADR 0028](adr/0028-public-recipe-links.md).

---

## 10. Sync & conflict resolution

All bistro data live-syncs across every member's devices; an edit on one device
appears on another without manual refresh. Reopening the app after more than a few
seconds in the background starts a fresh connection, so changes made meanwhile
arrive promptly (ADR 0030). The functional guarantees:

- **Recency-based merge for most data** (recipes, meal entries, pantry): incoming
  updates are reconciled per-item by which copy is newer, so an edit made on one
  device (or while offline) is never blindly overwritten by a stale copy from the
  server.
- **Field-level, conflict-free merge for the shopping list** — the collection two
  devices (or two members) most plausibly edit at once. Different aspects of the same item sync
  independently, so **checking an item off on one device and renaming/reordering it
  on another both survive** instead of clobbering each other.
- **Deletion is durable across devices:** a removed item does not resurrect from a
  stale copy (soft-delete tombstones outlive the session), yet an edit made *after*
  a deletion can intentionally bring the item back.
- **Last writer wins per recipe, meal entry and pantry item:** if two members edit
  the *same* recipe at the same moment, the later edit replaces the earlier one.
- **No accidental wipes:** a transient "looks empty" read never clears existing
  data — the app waits to confirm a genuine clear before emptying a collection.
- **Account isolation:** switching Google accounts fully clears the previous
  account's data; signing out clears local data for that account, including the
  parked copies of other bistros.

---

## 11. Offline-first behaviour

- The **library, meal plan, shopping list, and store cupboard** are all fully
  readable and editable **with no connection**. Recipe images are stored locally
  too, so the library is complete offline. Pages 2–4 of a multi-page photo are the
  exception: they're fetched when the recipe is opened, so they're available offline
  on the device that imported them or once the recipe has been opened online; until
  then the viewer says the page isn't on this device yet (ADR 0026).
- Changes made offline are queued locally and reconciled when connectivity returns
  (per §10); the app signals offline and "back online — syncing" states.
- If the sync engine crashes, the app reloads itself to recover. Meal-plan and store
  cupboard changes made in the moment before the reload are kept on the device and
  sent once it has restarted, so nothing added or removed is lost or brought back.
  A recipe saved at that moment is kept the same way and the user goes to the
  library as after any save; if its photos don't fit on the device, its text is kept
  without them. Only if it can't be kept at all does the form ask the user to restart
  the app and try again (ADR 0027). A crash while the page is already closing or
  reloading doesn't trigger that restart; it is only reported to the owner (below).
- **Only** AI extraction (URL/photo), sharing, and managing bistro membership
  (inviting, joining, removing, leaving) require a connection; those are clearly
  gated when offline, while manual recipe entry stays available.
- **Switching bistros works offline:** each bistro the user has opened keeps a
  local copy on the device, so switching back is instant.
- On relaunch the app renders immediately from local data while it re-validates the
  session in the background, and returns to sign-in only if the session is truly
  invalid.
- The app is installable to the home screen and runs standalone. Updates download in
  the background and apply the next time the app is opened or reloaded, so an update
  doesn't interrupt what the user is doing (ADR 0029).
- **Errors reach the owner:** unexpected errors on the device (a crash while drawing a
  page, uncaught errors, failed saves, failed background tasks) are sent to
  `POST /api/log-client-error` as a short message and stack, with no recipe content,
  and written to the server's short-lived logs under a pseudonymous ID. A crash while
  drawing a page shows a "Something went wrong" screen with a Reload button instead of
  a blank page. Reports are best-effort: none are sent offline or signed out, network
  failures aren't reported, at most 10 go per launch (only one of them a sync-engine
  crash, which says whether the page was closing at the time), and nothing is queued (ADR 0025, 0027).

---

## 12. Accounts & access

- **Sign-in is Google-only** (with an automatic popup→redirect fallback for
  standalone/PWA contexts). There is no password to manage.
- The Google **name, email, and avatar** identify the user and are the addressing
  mechanism for sharing and bistro invites.
- **Deleting an account** (Settings → Account) is permanent and needs the user to
  type DELETE and sign in with Google again; the server refuses a sign-in older
  than 5 minutes. It deletes the user's own bistro and everything in it (its
  other members lose access and return to their own), removes them from other
  bistros (what they added there stays), deletes their API key, everything else
  under their account, the shares and invites they sent or received, the public links
  they made or that show a recipe from their own bistro (§9.1), and finally their
  Google sign-in record. The device's offline copy is then cleared.
- **Legal pages:** the Terms of Service, Privacy Policy and Copyright and
  Takedown Policy are part of the app at `/terms`, `/privacy` and `/copyright`
  (text in `src/legal/*.md`). They can be read without signing in, and are
  linked from the sign-in screen, the Terms screen and Settings.
- **Accepting the Terms:** a signed-in user who hasn't accepted the current Terms
  version (`termsVersion` in `src/lib/legal.ts`) sees a one-time screen with
  links to the Terms and Privacy Policy and must tick to agree before
  continuing. The accepted version and time are kept on their personal profile;
  changing the version asks everyone again. It never holds up an offline launch.

### 12.1 Bistros

- **Every user owns one bistro** — their own library — and can be a member of any
  number of other people's. The bistro being viewed is chosen from the **profile
  menu**; the choice is per device.
- **Inviting:** any member can invite someone by the email of their Google account.
  No email is sent: the invitee sees a Join / Decline banner the next time they
  open the app. Pending invites can be revoked, and expire after **90 days**
  (after which the same person can be invited again).
- **Joining** adds access; nothing is moved or hidden. The member's own bistro is
  untouched and always one tap away.
- **Everyone is equal:** any member can rename the bistro, invite, and remove other
  members — except the **owner**, who can never be removed from (or leave) their
  own bistro. Anyone else can leave at any time.
- **Being removed** while viewing a bistro returns the user to their own, with a
  notice; their local copy of the lost bistro is deleted.
  Removal is decided by the server's list of the user's bistros only; a refused or
  failed connection to the bistro alone never shows the notice.
- Membership changes are made server-side only, and every data read/write is
  authorised against the bistro's member list.
- **Accounts created before bistros existed** have their library copied into their
  own bistro once, on first launch of a version with bistros (a short "Setting up
  your bistro" screen). The copy is resumable and the original data is kept until
  a later clean-up release.
- **Catching up with older app versions:** a device still running a version
  without bistros keeps writing to the old location. On each launch (at most every
  10 minutes) the app brings those changes across in the background: edits and
  additions made in the old version are copied in, and deletions made there are
  applied — but never over anything created or edited in the new version since.

---

## 13. Capability summary

| Capability | What it does |
|---|---|
| AI URL extraction | Structured-data-first, AI-fallback recipe import from a web link, with cover image |
| AI photo extraction | Vision → OCR+AI → local-parse ladder from a camera/gallery photo |
| Faithful extraction | Preserves step granularity, ingredient wording, and section grouping |
| BYO Gemini key | Per-user, encrypted, self-billed AI usage |
| Recipe library | Per-bistro, synced, searchable by title/source/ingredient |
| Serving scaling | Live ingredient rescaling with fraction formatting |
| Meal planner | Recipe / custom / dining-out entries by date and meal time, with per-meal servings |
| Ingredient engine | Unit + name normalisation, synonym folding, quantity consolidation |
| Category detection | Auto-sorts every ingredient into 10 grocery aisles |
| Shopping generation | Scales + consolidates planned meals into one list |
| Dual shopping lists | Separate Immediate and Stock up lists, switchable by tab and managed independently; items can be moved between them in edit mode |
| Shopping preview | Shows what adding meals will put on the list, item by item, before anything is added; untick to leave items off |
| Pantry exclusion | Omits staples the user already owns, lists what was skipped, and lets the user add any back; items marked out of stock are bought again and can be added to either list in one step |
| Meal-source tracking | Shows which meals drove each shopping item; idempotent adds |
| Recipe sharing | Copies of one or many recipes sent to another user by email, with an inbox |
| Public recipe links | One link per recipe that anyone can open without an account, with a chat preview; visitors can save the recipe, members can stop sharing |
| Shared bistros | Multi-member libraries; invite by email, switch from the menu, own bistro always kept |
| Conflict-free sync | Field-level shopping-list merge; recency merge elsewhere; durable deletes |
| Offline-first | Full read/write of library, plan, list, pantry with no connection |
</content>
