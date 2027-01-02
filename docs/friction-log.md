# Friction log

Anything that slowed down an agent or a human working on this repo: unclear or wrong docs,
flaky or slow tests, missing scripts, confusing code, permission prompts that shouldn't fire,
review loops. It's how the workflow gets better: the weekly `friction-triage` agent turns open
entries into fixes or issues.

**How to add an entry** (or use the `log-friction` skill): add it to the top of the list
below. Be specific and short, and add an entry even when you found a workaround. Never paste
secrets, tokens or user data.

**Merging:** this file merges with `merge=union` (`.gitattributes`), so entries added by
parallel PRs never conflict; git keeps both. That's why **Status** comes straight after the
title: if every entry ended with the same `- **Status:** open` line, git would keep only one copy
of it. Two entries merged this way may end up with no blank line between them, which renders the
same. Entries from before 2026-11-12 still have Status last.

**Statuses:** `open` · `fixed in <PR link>` · `issue <link>` · `wontfix: <reason>`.
Only the triage agent or a human changes a status. Entries are never deleted.

```markdown
### YYYY-MM-DD: short title
- **Status:** open
- **Who:** agent (session/skill) or human
- **Task:** what you were doing, with PR/issue link if any
- **Friction:** what got in the way, and what it cost (time, wrong turn, retries)
- **Suggested fix:** the smallest change that would have prevented it
```

## Entries

### 2027-01-01: Existing "page is unloading" flag wasn't in the architecture map, so it was built twice
- **Status:** fixed in this PR (AGENTS.md "Client services" row lists `pageLifecycle.ts`)
- **Who:** agent (build-ready, #306)
- **Task:** adding `pageUnloading` to SDK-crash reports
- **Friction:** `src/lib/pageLifecycle.ts` already tracks this, but neither the issue's notes nor AGENTS.md mentions it. The first version added a second flag with its own listeners; the `security-reviewer` pass spotted it, which cost a rewrite and a second round of checks.
- **Suggested fix:** list the file in the map, and have `scope-issue` notes name existing state the change should reuse.

### 2026-12-31: enableNetwork() doesn't do what our comments said, and only a real-SDK check showed it
- **Status:** open
- **Who:** agent (interactive)
- **Task:** cutting the delay between two devices on the shopping list (ADR 0030)
- **Friction:** `lib/firestore.ts` treated `enableNetwork()` as a cheap wake-up. On an open stream
  it opens a second one and leaves the first running. The unit tests fake the SDK, so they passed
  either way; it took a throwaway Chromium page against a silent local server to see it.
- **Suggested fix:** keep a small real-SDK connection check in the repo, run when `firebase` is
  upgraded.

### 2026-12-27: "Makes no Firebase calls" was tested with mocks, so a real one went unnoticed
- **Status:** fixed in this PR (`PublicRecipe.test.tsx` fails if `lib/firebase` is loaded at all)
- **Who:** agent (review follow-up on PR #305)
- **Task:** checking that the signed-out recipe page never contacts Firebase
- **Friction:** the tests spied on the Firebase functions our code calls, and passed. In a real mobile browser the page still requested `apis.google.com`, because `getAuth()` starts its sign-in iframe on phones and Safari as soon as the module loads. It only showed up when running the page with Firebase configured (fake keys) and a phone user agent.
- **Suggested fix:** to prove a page doesn't use an SDK, assert that its module is never loaded, and check once in the browser with the config present.

### 2026-12-14: A client test named .test.ts silently ran without the DOM or test setup
- **Status:** fixed in this PR (AGENTS.md Tests row and `ship-feature` now cover `fetch`, `navigator` and `window`)
- **Who:** agent (build-ready, #202)
- **Task:** tests for `src/lib/publicRecipe.ts` (public recipe links)
- **Friction:** `src/lib/publicRecipe.test.ts` failed with "vi.mocked(...).mockResolvedValue is not a function" and "The property onLine is not defined". `vitest.config.ts` runs `*.test.ts` in the `unit` project (node, no `src/test/setup.ts`, so no stubbed `fetch` or `navigator`) and only `*.test.tsx` in jsdom. The extension decides the environment, which AGENTS.md doesn't say; renamed to `.test.tsx`.
- **Suggested fix:** one line in AGENTS.md's Tests row: "`.test.ts` = node, no setup; `.test.tsx` = jsdom with `src/test/setup.ts` (stubbed fetch). Anything touching `fetch`, `navigator` or `window` needs `.tsx`."

### 2026-12-11: A failed recipe save left no trace; one SDK crash used the whole report budget
- **Status:** issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/306
- **Who:** agent (diagnosing "Recipe isn't saving" after #297/#298 deployed)
- **Task:** finding why a recipe save failed with "Recipe not saved. Try again in a moment."
- **Friction:** the save failure was only `console.error`ed, and the page's 10 error reports had already gone on one Firestore crash (every listener rejects at once). The logs therefore showed nothing after the import, so the cause had to be inferred and the user asked which message they saw. Fixed in #300 (one crash report per page; save failures reported). Still open: we can't tell from the logs whether the deploy-time crash happens in the unloading page or the new one.
- **Suggested fix:** include a `pageUnloading` flag in SDK-crash reports so the deploy-reload theory can be confirmed or ruled out from the logs.

### 2026-12-11: "High demand" error hid our own budget bug; no per-page OCR timings to size a reserve
- **Status:** issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/307
- **Who:** agent (scope-issue → ship-feature, #296)
- **Task:** diagnosing "photo ingest is experiencing high demand" and fixing it (#296)
- **Friction:** every photo path that ran out of time answered 503 "high demand", so the user-facing symptom pointed at Gemini while the cause was our fallback using the whole budget (one failure was actually a RECITATION block). Only the 1-hour runtime logs showed this. Sizing the OCR reserve then had no data: OCR timings exist only as coarse `ocrCold`/`ocrWarm` counts and duration buckets, not per-page seconds, and `npm run eval:ocr` measures accuracy only.
- **Suggested fix:** have `eval:ocr` print per-page cold/warm OCR durations, and record per-page OCR time in the extraction timing analytics, so budget constants can be set from data.

### 2026-12-11: Dev preview hid New recipe's Photo and URL tabs
- **Status:** fixed in this PR
- **Who:** agent (build-ready, #278)
- **Task:** checking the multi-page photo list at phone width via `/preview.html?page=new-recipe`
- **Friction:** the preview state left `hasGeminiApiKey` false, so New recipe showed only Manual and the photo page list couldn't be seen without a code change; a Playwright script timed out waiting for the file input before the cause was found.
- **Suggested fix:** done here: `previewState()` sets `hasGeminiApiKey: true` (picking and cropping work; reading a recipe still needs the real API).
### 2026-12-11: A new test file in api/ broke the Vercel deploy
- **Status:** fixed in this PR (tests moved to `api/_tests/`, rule in AGENTS.md; the CI function-count check is left out: `main` deploys fine with 9 handlers + 4 tests directly in `api/`, so the 12-function diagnosis is unconfirmed)
- **Who:** agent (build-ready, #279)
- **Task:** account-deletion test for recipe pages (PR #293)
- **Friction:** `api/delete-account.test.ts` passed lint, typecheck, tests and build locally and in CI, but the Vercel preview failed. `main` already has exactly 12 `.ts` files directly in `api/` (8 handlers + 4 tests), and Vercel counts every one as a function, tests included, so a 13th went over the plan's function limit (my diagnosis by counting; the Vercel logs weren't reachable from the agent session). Nothing in AGENTS.md or CI warns about it; it took two failed deploys to spot. Moved the test to `api/_tests/` (underscore folders aren't deployed).
- **Suggested fix:** move the existing `api/*.test.ts` files into `api/_tests/`, say in AGENTS.md "tests for `api/` go in `api/_tests/`; every file directly in `api/` is a deployed function", and add a CI step that fails when `api/*.ts` (excluding tests) exceeds the limit.
- Seen again 2026-12-14 (build-ready, #202): a new handler (`api/public-recipe.ts`) would have been the 13th file. This PR moves the four remaining `api/*.test.ts` into `api/_tests/`, notes it in AGENTS.md, and adds `api/_tests/function-count.test.ts`, which fails CI past 12.

### 2026-12-09: Fake API key in a test fixture tripped the history secret scan
- **Status:** fixed in this PR (AGENTS.md rule; a `.gitleaks.toml` allowlist is left to a human)
- **Who:** agent (build-ready, #280)
- **Task:** scrubber tests for `api/_utils/log.ts` (PR #289)
- **Friction:** a made-up `AIza…` string in `api/_utils/log.test.ts` matched gitleaks' `gcp-api-key` rule. The fixture is now built at runtime, but `secret-scan` runs `gitleaks git .` over the branch history, so the first commit keeps it red until a human allowlists it or the branch history changes. Agents may not add suppressions themselves.
- **Suggested fix:** a line in `AGENTS.md` ("assemble fake secrets in tests at runtime, e.g. `['AIza', '…'].join('')`") and/or a reviewed `.gitleaks.toml` allowlist for obviously fake test keys.

### 2026-12-09: Unparseable vision output crashed the photo path, and no test covered it
- **Status:** fixed in this PR
- **Who:** agent (build-ready, #280)
- **Task:** structured logging for `api/extract-recipe.ts` (#280)
- **Friction:** a new test for "vision returns bad JSON" hit `TypeError: Cannot read properties of null (reading 'status')`: `visionError` stays `null` on a parse failure and `isRateLimitError(null)` / `isOverloadError(null)` dereference it, so the request 500'd instead of falling back to OCR. The existing tests only covered vision throwing, never vision returning junk. Separately, the issue said "all six `api/` handlers", but there are seven (`migrate-bistro.ts` included), which took a recount to settle.
- **Suggested fix:** done here (null-safe helpers plus a regression test). Scoping agents could list handlers by `ls api/*.ts` rather than giving a count.

### 2026-12-08: Nightly build subagent can't run `security-reviewer` or Playwright
- **Status:** issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/308
- **Who:** agent (build-ready, nightly)
- **Task:** building #277 (multi-photo import), which touches `api/extract-recipe.ts`
- **Friction:** the build ran as a nested subagent with no tool to spawn subagents, so the
  `security-reviewer` step that `ship-feature` requires for `api/` changes had to be done by hand
  against `.claude/agents/security-reviewer.md`. The "check at phone width with Playwright" step
  also failed: no Playwright package is installed (only a system Chrome), so the multi-page UI
  was checked by component tests only.
- **Suggested fix:** have `build-ready` run `security-reviewer` from the top-level session after
  each build subagent returns, and add `playwright` (or `@playwright/test`) as a devDependency
  with a `npm run preview:shot -- new-recipe` script that screenshots `/preview.html` at 390px.
### 2026-12-08: GitHub release downloads blocked in agent sessions, so tool versions can't be checksum-pinned
- **Status:** fixed in this PR (AGENTS.md "Agent environment" notes)
- **Who:** agent (build-ready, #266)
- **Task:** adding an `actionlint` step to CI and running it locally (#266)
- **Friction:** the session proxy refuses `github.com/<owner>/<repo>/releases/download/...` (403), so the
  agent could neither fetch the actionlint binary nor its checksums file to pin a SHA-256 in
  `ci.yml`. Worked around with `go install ...@v1.7.12` (Go module proxy + checksum database), and
  shellcheck from the `shellcheck-py` wheel on PyPI. Also, the worktree guard refuses Bash commands
  that mention `.github/` paths alongside `cd` or a heredoc ("names git in a form too complex"),
  which cost several retries.
- **Suggested fix:** allow GitHub release-asset downloads in the agent environment, or note in
  `AGENTS.md` that CLI tools should come from npm/PyPI/the Go proxy; keep shell edits to `.github/`
  in a script file rather than inline.

### 2026-11-29: `src/lib/firebase.ts` has CRLF line endings, unlike the rest of `src/`
- **Status:** fixed in this PR
- **Who:** agent (build-ready, #253)
- **Task:** adding the dev-preview guard to Firebase init (#253)
- **Friction:** a scripted two-line edit read the file with universal newlines and wrote it back
  as LF, so the diff showed all 86 lines of an auth-related file as changed. I only caught it
  from `git diff --stat` and redid the edit keeping CRLF. `git ls-files --eol` shows just two
  CRLF files: `src/lib/firebase.ts` and `.claude/launch.json`.
- **Suggested fix:** one small PR that converts both files to LF and adds `* text=auto eol=lf` to
  `.gitattributes`, so a mismatch like this can't come back.
### 2026-12-07: build-ready branch name clashes with the cloud session's assigned branch
- **Status:** fixed in this PR
- **Who:** agent (build-ready / ship-feature, cloud session)
- **Task:** fixing #275 (photo import time budget)
- **Friction:** `build-ready` says to branch `claude/<issue>-<slug>`, but the cloud session may push only to its assigned `ccr-…` branch. Had to pick one; used the session branch, so the PR's branch name doesn't follow the skill.
- **Suggested fix:** in `build-ready` and `ship-feature`, say "use the session's assigned branch when one is given, otherwise `claude/<issue>-<slug>`".

### 2026-12-04: Unmerged nightly cleanup PRs narrow what the next run can safely touch
- **Status:** wontfix: obsolete since #282 stopped line-count splits; one `agent:nightly` PR is open now and `pr-sweep` keeps them mergeable
- **Who:** agent (nightly-cleanup)
- **Task:** nightly cleanup; split the OCR fallback parser out of `api/_utils/recipeParsers.ts`
- **Friction:** five `agent:nightly` PRs were open (#265, #267-#270), and open feature PRs #251
  and #226 both edit `src/pages/NewRecipe/index.tsx`, while #264 and #220 edit
  `src/store/index.ts` and `src/lib/firestore.ts`. So the largest files were all off the table,
  and checking each candidate against every open PR's file list took most of the run. knip
  still lists only the three human-only items (`@tesseract.js-data/eng`, `initFirebaseAdmin`,
  `CacheEntry` in #265).
- **Suggested fix:** review or close the queued nightly PRs, or have `nightly-cleanup` skip the
  run (no PR) when three or more `agent:nightly` cleanup PRs are already open.

### 2026-12-03: Hook tests named `.test.ts` silently run without a DOM
- **Status:** fixed in this PR
- **Who:** agent (nightly-cleanup)
- **Task:** extracting `useDragReorder` from the shopping list page with `renderHook` tests
- **Friction:** `vitest.config.ts` picks the environment by extension: `*.test.ts` runs in the
  `unit` project (node), `*.test.tsx` in `dom` (jsdom). A hook test with no JSX is naturally
  `.test.ts`, and fails with `ReferenceError: document is not defined`. One wasted test run.
  The rule is in `.claude/agents/test-writer.md`, but not where you look when writing tests
  without that subagent (AGENTS.md "Tests" row, `vitest.config.ts`).
- **Suggested fix:** add "hook and component tests must be `.test.tsx`, even without JSX" to the
  AGENTS.md "Tests" row and the comment on the `unit` project in `vitest.config.ts`.
- **Seen again:** 2026-12-14 (build-ready, #202), with a client module that uses `fetch` and `navigator` rather than a hook; see that entry.

### 2026-11-29: Merged ADRs keep saying "Proposed"
- **Status:** fixed in this PR (template now defaults to `Accepted` and says `Proposed` is never merged; `write-adr` says the same)
- **Who:** agent (nightly-docs)
- **Task:** nightly docs sync; ADRs 0018 (#229) and 0020 (#260) merged with `Status: Proposed`
- **Friction:** `write-adr` says to write `Accepted` (the merge accepts it), but the template's
  status line lists `Proposed` first, and authors keep picking it. The nightly pass has to flip
  it afterwards, and it's unclear whether `Proposed` was ever meant to stay (0018 stayed so for 17 days).
- **Suggested fix:** make `0000-template.md` default to `Accepted` and say when, if ever,
  `Proposed` is right.

### 2026-11-22: No local way to run a workflow's github-script
- **Status:** issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/266
- **Who:** agent (conflict-nudge / pr-sweep session)
- **Task:** adding `.github/workflows/conflict-nudge.yml`
- **Friction:** no `actionlint` or `act`, so the inline script could only be checked by hand
  against a mocked `github` client. Also unclear whether bot comments wake a session subscribed
  to the PR; only a real conflict will tell.
- **Suggested fix:** move non-trivial workflow scripts into `scripts/*.cjs` with a vitest test,
  and add `actionlint` to CI.
### 2026-11-22: URL-import failures left no trace beyond 1-hour runtime logs
- **Status:** fixed in this PR (log-retention note in `docs/recipe-extraction.md` §11; tests added for the URL `url+structured`, `url+gemini` and `urlGemini-bad-json` outcomes)
- **Who:** agent (ship-feature, #244)
- **Task:** diagnose "Could not fetch the recipe page" on a supermarket recipe link (#244)
- **Friction:** URL fetch failures in `api/extract-recipe.ts` returned before `finish()`, so they never reached `analytics/extractionStats`. The only evidence was Vercel runtime logs, which keep 1 hour on the Hobby plan: `get_runtime_logs` with `since: 6h`/`24h` fails with "does not retain runtime logs for the requested time range", and the evidence would have been gone a little later. The URL path also had no handler tests at all (only the photo path), and reproducing the fetch needed a new cloud environment allowing the site's host. The missing analytics and tests are fixed in this PR.
- **Suggested fix:** note the 1-hour log retention (use `since` ≤ 50m) in `docs/recipe-extraction.md` §11 "Testing & debugging", and have friction triage confirm every terminal branch now has a test.
### 2026-11-22: No way to see a page without a signed-in Firebase session
- **Status:** issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/253
- **Who:** agent (ship-feature, issue #240)
- **Task:** checking the Library redesign at phone width (#240)
- **Friction:** every page sits behind Firebase sign-in, so the app can't be run here to look at a UI change. I built a throwaway Vite entry that seeds the store and renders `AppLayout` + the page. Its first try rendered without Tailwind because Vite's root was the harness folder; serving it from the repo root fixed that. About 15 minutes, and the next UI task will redo it.
- **Suggested fix:** commit a dev-only preview entry (e.g. `preview.html` + `src/dev/preview.tsx`, excluded from the build) that renders a chosen page with factory data, and mention it in the `run` notes in AGENTS.md.

### 2026-11-22: frontend-ui guide said the Header hides on scroll
- **Status:** fixed in this PR (#240)
- **Who:** agent (ship-feature, issue #240)
- **Task:** building a toolbar that hides on scroll (#240)
- **Friction:** `.claude/agents/frontend-ui.md` said `Header` hides on scroll-down and reappears on scroll-up. It doesn't, and there was no hook for it, so I went looking for code to reuse that never existed.
- **Suggested fix:** corrected the guide and pointed it to the new `useHideOnScroll` hook.

### 2026-11-19: A `status:ready` issue that depends on an unmerged PR is re-checked every night
- **Status:** fixed in this PR (`build-ready` now skips issues whose dependency isn't on `main` and comments only once)
- **Who:** agent (build-ready nightly routine)
- **Task:** nightly build; #212 skipped again (also on 2026-11-05) because it builds on #211's `shelfOf`, which is still only in open PR #220
- **Friction:** `build-ready` has no rule for ready issues whose dependency hasn't merged, so each run re-reads the issue, re-checks `main` and decides again whether to skip or comment. It also takes one of the 3 nightly slots in the agent's attention while nothing can be built.
- **Suggested fix:** add a line to `.claude/skills/build-ready/SKILL.md`: "If the issue names a dependency that isn't on `main`, skip it silently (comment once, not every night)"; or keep such issues at `status:todo` until the dependency merges.

### 2026-11-14: OCR eval re-runs Tesseract on every change, so tuning reflow/parser is slow
- **Status:** issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/254
- **Who:** agent (cloud session, OCR Phase 2 parser + multi-column reflow)
- **Task:** improving `parseRecipeText` and `reflowColumns` against `npm run eval:ocr` (#223/#228)
- **Friction:** each `eval:ocr` run OCRs every photo again (~1.5 min for 15 photos), although
  the parser and reflow are pure functions of Tesseract's word boxes. Iterating needed a
  hand-written scratch script that cached word boxes once and re-scored in seconds; dozens of
  tuning rounds would otherwise have taken hours.
- **Suggested fix:** give `eval:ocr` a `--cache <file>` option that stores each photo's
  `collectLines` output and raw text on first run and reuses it when the image and
  preprocessing variant are unchanged.

### 2026-11-12: vitest `globals: true` doesn't reach the project configs
- **Status:** fixed in this PR (dropped `globals: true` and the `vitest/globals` type; tests import from `vitest` explicitly)
- **Who:** agent (interactive, ship-feature)
- **Task:** OCR-only eval, https://github.com/cheryllaird/BeckfieldBistroV2/issues/223
- **Friction:** `vitest.config.ts` sets `globals: true` at the root, but the `unit`/`dom` projects
  don't inherit it, so a new test file without `import { describe, it, expect } from 'vitest'`
  fails with "describe is not defined". `tsconfig.test.json` declares `vitest/globals`, so
  typecheck passes and the error only shows at run time. One wasted run. Separately, an earlier
  nightly run of this issue was cut short by three container restarts (see the issue comment).
- **Suggested fix:** either move `globals: true` into each project or drop it plus the
  `vitest/globals` type, so the config states one convention (explicit imports, as every test does).

### 2026-11-12: Every open PR conflicts in the friction log once another merges
- **Status:** fixed in this PR
- **Who:** agent (interactive, steward)
- **Task:** resolving merge conflicts on open PRs #220, #225 and #226
- **Friction:** each PR adds its entry to the top of `docs/friction-log.md`, so merging any one
  left the others conflicting at the same spot. Two rounds of hand-resolving in three days, all
  in this file.
- **Suggested fix:** `merge=union` for the file, with **Status** moved to straight after the
  title so parallel entries don't share their last line.

### 2026-11-11: Nightly cleanup routine names a branch the session can't push to
- **Who:** agent (nightly-cleanup routine)
- **Task:** nightly cleanup, dropping the unused `SLOW_AFTER_MS` export
- **Friction:** the routine prompt and `.claude/skills/nightly-cleanup/SKILL.md` say to use
  `claude/nightly-cleanup-YYYYMMDD`, but the cloud session is told to push only to its own
  designated `claude/<random>` branch. The agent has to pick one; it used the session branch.
- **Suggested fix:** let the skill and routine prompt accept the session's designated branch
  (for example "use the session branch if one is assigned, otherwise claude/nightly-cleanup-YYYYMMDD").
- **Seen again:** 2026-11-16, friction-triage routine: the prompt names `claude/friction-triage-YYYYMMDD`
  while the session is assigned a different `claude/<random>` branch.
- **Status:** fixed in this PR (skills now prefer the assigned branch; the routine prompts live
  outside the repo, so a human should align them)

### 2026-11-11: Subagent worktrees aren't gitignored, so `git add -A` commits them
- **Who:** agent (build-ready, nightly)
- **Task:** building #216 while subagents built #199 and #223 in worktrees
- **Friction:** `Agent` with `isolation: worktree` creates `.claude/worktrees/agent-*` inside the
  repo. `.gitignore` doesn't cover it, so `git add -A` on the main checkout staged both worktrees
  as embedded repos. Fixing the commit needed a force push (refused), so it took a second
  "drop worktree entries" commit.
- **Suggested fix:** add `.claude/worktrees/` to `.gitignore` (done in this PR).
- **Status:** fixed in this PR

### 2026-11-11: Issue asked to supersede a "Vercel analytics plan" that isn't in the repo
- **Who:** agent (ship-feature)
- **Task:** anonymous usage counters, issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/199
- **Friction:** the notes say the new ADR "supersedes the Vercel analytics plan", but no ADR or doc
  in `docs/` describes one; it exists only as a phrase in issue #172 ("Replaces the earlier Vercel
  Web Analytics proposal"). Grepping docs, git history and issues to confirm cost a few minutes,
  and there was no status line to change.
- **Suggested fix:** when `scope-issue` writes "supersedes X", link X (ADR, doc or issue), or say
  "no ADR to supersede; record the rejected option under Alternatives".
- **Status:** fixed in this PR

### 2026-11-05: Ready issues depend on unmerged work and ADR numbers collide
- **Who:** agent (build-ready)
- **Task:** nightly build of #175 and #211
- **Friction:** #175 says "build after #198" and #212 says "after #211", but both prerequisites
  are open PRs, not on `main`, while the issues carry `status:ready`. The skill says to branch from
  `main`, so #175 will conflict with PR #215 and #212 had to be skipped. Open PRs also reserve
  the next ADR number (#215 uses 0017), so parallel PRs pick numbers by guesswork.
- **Suggested fix:** list prerequisites as `Blocked by #n` and have build-ready skip issues whose
  blockers are still open; reserve ADR numbers in the PR title or pick `max(main, open PRs) + 1`.
- **Status:** fixed in this PR (`build-ready` already skips unmerged dependencies; `scope-issue` now writes `Blocked by #n`, `write-adr` counts open PRs' ADR numbers)

### 2026-11-01: Merging a meal into a manual item drops the manual amount
- **Who:** agent (ship-feature)
- **Task:** shopping list preview, issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/209
- **Friction:** `mergeIntoShoppingList` (`src/lib/ingredients/consolidate.ts`) relabels a matched
  item from its `mealSources` only, so a typed "100 g flour" with no sources plus a meal's 200 g
  becomes "200 g flour". A preview test assumed the total and failed; it took a while to see this
  is existing behaviour, not the new code. The preview now shows the same label truthfully.
- **Suggested fix:** decide whether a manual item's own amount should count, and if so fold
  `leadingCount`/amount parsing of the existing name into `labelFor`; file as a bug if it's wrong.
- **Status:** issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/216

### 2026-10-31: `npm run lint` fails after running the dev server
- **Who:** agent (shopping item sheet prototype, PR #195)
- **Task:** screenshot the shopping list in a browser via `vite` dev server
- **Friction:** the PWA plugin writes `dev-dist/` (gitignored) when the dev server runs, but
  `eslint.config.js` only ignores `dist`, so lint then reports 9 errors in generated Workbox
  code. Cost one confused lint run.
- **Suggested fix:** add `'dev-dist'` to `globalIgnores` in `eslint.config.js`.
- **Status:** fixed in this PR

### 2026-10-17: Architectural changes merged while the workflow PR was still open
- **Who:** agent (refreshing the agentic workflow PR)
- **Task:** bring the workflow PR up to date with `main` (#154–#161)
- **Friction:** eight PRs merged before the ADR log existed. Five made architectural choices
  (ingredient engine, recitation policy, account deletion, 90-day expiry, Terms gate) that had
  to be reconstructed from commit messages, and `AGENTS.md` had drifted from the code before it
  even landed.
- **Suggested fix:** merge the workflow PR before the next feature PR, so `ship-feature` and
  the nightly docs agent catch this as it happens.
- **Status:** fixed in this PR (ADRs 0009–0013 back-filled)

### 2026-10-04: Project rules weren't loaded by Claude Code
- **Who:** agent (setting up the agentic workflow)
- **Task:** set up the agent workflow
- **Friction:** rules lived in `.claude/instructions.md` and `.claude/context.md`, which Claude
  Code never loads automatically, and they had drifted from the code (a `src/ai/prompts` folder
  that doesn't exist; a data library that isn't installed). Agents started each session without
  project rules.
- **Suggested fix:** single `AGENTS.md`, imported by `CLAUDE.md`; nightly docs agent checks it
  for drift.
- **Status:** fixed in this PR

### 2026-10-04: Local Node version differs from the project's
- **Who:** agent (setting up the agentic workflow)
- **Task:** set up the agent workflow
- **Friction:** the cloud container ships Node 22 while `package.json` requires Node 24, so
  `npm` warns on every install and local results may differ from CI.
- **Suggested fix:** install Node 24 in the cloud environment's setup script.
- **Seen again:** 2026-10-19 and 2026-10-22, still Node 22.
- **Status:** issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/167

### 2026-10-26: Unused devDependency can't be removed by the nightly cleanup agent
- **Who:** agent (nightly cleanup)
- **Task:** nightly cleanup
- **Friction:** `npm run knip` reports `@tesseract.js-data/eng` (package.json:36) as unused. Nothing
  imports it; OCR loads the committed `api/_tessdata/eng.traineddata.gz` and `vercel.json`
  `includeFiles` doesn't reference the package. Removing it needs a `package.json` +
  `package-lock.json` edit, which the unattended agent can't get approved.
- **Suggested fix:** a human runs `npm uninstall @tesseract.js-data/eng`. Also noted, not touched
  (off limits): `initFirebaseAdmin` in `api/_utils/auth.ts` is an unused export, and the root
  `test-*.ts` smoke scripts show as unused files to knip (consider adding them as knip entries).
- **Status:** issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/217
- **Seen again:** 2026-11-01 and 2026-11-02, same items still reported by knip. 2026-11-02: also dropped the unused `StageName` export (`api/_utils/extractionTiming.ts`). 2026-11-13: same items still reported.
- **Seen again:** 2026-11-11, same items still reported by knip; also dropped the unused `SLOW_AFTER_MS` export (`src/pages/NewRecipe/ExtractionProgress.tsx`).
- **Seen again:** 2026-11-16, same items still reported. Added the root `test-*.ts` smoke scripts as knip entries, so they no longer show as unused files; the devDependency and `initFirebaseAdmin` remain for a human.
- **Seen again:** 2026-11-21, same two items still reported by knip; nothing else left in its report. Removed the unused Vite template images in `src/assets/` instead (knip doesn't scan images).
- **Seen again:** 2026-12-05, same two items, plus `CacheEntry` (already removed in open PR #265, unmerged since 2026-11-30). Six `agent:nightly` cleanup PRs are open at once, so each night's knip report repeats and the agent has to pick around open work. Extracted the store's recency helpers into `src/store/recency.ts` instead.
- **Seen again:** 2026-11-22, same two items still reported, nothing else in knip's report. Split `ShopItem`/`MealSourcesModal` out of `src/pages/ShoppingList/index.tsx` instead.
- **Seen again:** 2026-11-23, same two items still reported. Dropped the unused `FetchFailureKind` type export (`api/_utils/fetchErrors.ts`) instead.
- **Seen again:** 2026-11-26, same two items still reported, nothing else in knip's report. Split `MealChip` and its servings/delete modals out of `src/pages/Plan/DayRow.tsx` instead, with characterisation tests first.
- **Seen again:** 2026-11-27, same two items still reported, nothing else in knip's report. Split the ingredients and method tabs out of `src/pages/RecipeDetail/index.tsx` instead (with new characterisation tests).
- **Seen again:** 2026-11-29, same two items still reported, nothing else in knip's report. Split the header and list tabs out of `src/pages/ShoppingList/index.tsx` into `ShoppingListHeader.tsx` instead (with new characterisation tests).
- **Note:** 2026-12-07, the fallback size-based splits above are stopped by #281: the nightly cleanup now splits a file only when a friction entry names it, and otherwise opens no PR. The devDependency and `initFirebaseAdmin` items still need a human (#217).
- **Seen again:** 2026-11-30, same two items still reported; also dropped the unused `CacheEntry` type export (`scripts/ocr-eval/cache.ts`).
- **Seen again:** 2026-12-01, same two items still reported (plus `CacheEntry`, already handled by open PR #265). Split the ingredient-section and method-step editors out of `src/pages/NewRecipe/RecipeForm.tsx` instead (with new characterisation tests); `NewRecipe/index.tsx` and `ShoppingList/index.tsx` were skipped because open PRs #251, #226 and #220 edit them.
- **Seen again:** 2026-12-06, same two items still reported, nothing else in knip's report (`CacheEntry` is already handled by open PR #265). Five earlier nightly cleanup PRs (#265, #268–#272) are still open and unmerged, so the usual split candidates (store, ShoppingList, RecipeDetail, RecipeForm, recipeParsers) were all taken; moved the servings/delete modals out of `src/pages/Plan/MealChip.tsx` into `MealChipModals.tsx` instead.

### 2026-11-09: Write-path wake was silently throttled away, and lib/firestore.ts had no tests
- **Who:** agent (interactive)
- **Task:** investigating "meal plan made on device A didn't reach device B"
- **Friction:** every write in `src/lib/firestore.ts` calls `ensureFirestoreOnline()`, which reads
  as "every change wakes the connection", but the leading-edge-only throttle dropped every call
  within 10s of the previous wake, so changes made just after resuming got no wake. Nothing
  tested the module itself (only its mock), so the gap wasn't visible.
- **Suggested fix:** done here — trailing-edge wake plus `src/lib/firestore.test.tsx`. More of the
  module's sync behaviour (snapshot guards, error recovery) could use direct tests.
- **Status:** fixed on branch ccr-d0adb988-hav9c9

### 2026-12-11: A platform error showed as "[object Object]" and left no trace in the logs
- **Who:** agent (interactive)
- **Task:** investigating "[object Object]" after Create recipe on the Photo tab
- **Friction:** `postExtraction` passed the response's `error` field to the UI unchecked. A Vercel
  platform answer can carry `error` as an object, so the user saw "[object Object]", and nothing
  reached the runtime logs (the endpoint never ran, and the client didn't report it). The cause
  couldn't be found from the logs.
- **Suggested fix:** done here: only a string `error` is shown; anything else falls back to a
  readable message and is reported with the status and platform error code.
- **Status:** fixed on branch claude/extract-error-message-1797012266

### 2026-12-11: A time-budget test used an exact clock, so an off-by-milliseconds bug shipped
- **Who:** agent (interactive)
- **Task:** photo imports still failing after the OCR reserve fix (#296, #297)
- **Friction:** the test for "a fallback that hangs to its cap leaves time for OCR" moved the mock
  clock to exactly the cap, leaving exactly 15 s, which passed the 15 s OCR gate. In production the
  abort returns a little late (14.5 s left), so every such hang still ended as "busy". Time-budget
  tests should add realistic slop at the boundaries.
- **Suggested fix:** done here: the test adds 500 ms of abort latency, and OCR's start gate
  (`OCR_START_MIN_MS`, 10 s) sits below the 15 s reserve.
- **Status:** fixed on branch claude/ocr-start-gate-1797012915

### 2026-12-27: Nothing runs sharing end to end, so seven bugs passed 1,400 tests
- **Who:** agent (interactive)
- **Task:** reviewing and testing public recipe links (#305)
- **Friction:** each piece was tested against mocks of the next, so faults between them (a photo
  import then a URL import, stopping then re-sharing, a failed chunk download, moving on while a save
  finishes) only showed once the built app ran against the real `api/` handlers. `/preview.html` can't
  do that: it has no sign-in and no API.
- **Suggested fix:** keep a small end-to-end suite: the production build with stand-ins for the
  `firebase/*` packages, served with the real handlers over the in-memory Firestore in
  `api/_tests/fakeFirestore.ts`, driven by Playwright.
- **Status:** issue https://github.com/cheryllaird/BeckfieldBistroV2/issues/312
