# Architecture decision records

An ADR is a short note recording one significant decision: the context, what we chose, and
what it costs. They exist so that agents and humans working later understand *why* the code
is shaped the way it is, and don't undo a decision by accident.

## When to write one

Write an ADR (use the `write-adr` skill) when a change:

- adds or removes a runtime dependency, service or hosting component;
- changes the data model, Firestore paths or `firestore.rules`;
- adds or changes an `api/` endpoint's contract or a security boundary;
- introduces a cross-cutting pattern (state, sync, error handling, AI pipeline);
- reverses or changes a previous ADR.

Not needed for: bug fixes, UI tweaks, refactors that keep behaviour and structure, docs.

## Rules

- Copy [`0000-template.md`](0000-template.md) to the next free number: `NNNN-kebab-title.md`.
- ADRs are immutable once accepted. To change a decision, write a new ADR and mark the old
  one `Superseded by NNNN` (that status line is the only edit allowed to an accepted ADR).
- The ADR ships in the same PR as the change it describes. The reviewer's approval accepts it.
- Keep the index below in sync. The nightly docs agent checks it.

## Index

| # | Decision | Status |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-firebase-with-rules-as-security-boundary.md) | Firebase Auth + Firestore, with security rules as the client data boundary | Accepted |
| [0003](0003-vercel-functions-for-privileged-work.md) | Vercel functions in `api/` for privileged and AI work | Accepted |
| [0004](0004-offline-first-store.md) | Offline-first: Firestore listeners → Zustand persisted to IndexedDB | Accepted |
| [0005](0005-ssrf-safe-fetch.md) | Fetch user-supplied URLs only through `safeFetch` | Accepted |
| [0006](0006-shared-bistros.md) | Shared bistros as the unit of data ownership | Accepted |
| [0007](0007-bring-your-own-gemini-key.md) | Per-user Gemini keys, encrypted at rest | Accepted |
| [0008](0008-agentic-delivery-workflow.md) | Ship via agents, with human-approved merges | Accepted |
| [0009](0009-uk-ingredient-engine.md) | A UK-first ingredient engine in `src/lib/ingredients/` | Accepted |
| [0010](0010-respect-recitation-blocks.md) | Respect Gemini copyright (recitation) blocks | Accepted |
| [0011](0011-account-deletion.md) | Users can delete their account and all their data | Accepted |
| [0012](0012-expire-pending-shares-and-invites.md) | Expire unaccepted shares and invites after 90 days | Accepted |
| [0013](0013-terms-acceptance-gate.md) | Versioned Terms acceptance before using the app | Accepted |
| [0014](0014-version-stamped-at-build.md) | Stamp the app version at build time | Accepted |
| [0015](0015-scope-in-conversation-build-when-ready.md) | Scope issues in conversation, build them once the owner marks them ready | Accepted |
| [0016](0016-pantry-in-stock-flag.md) | Track whether a store cupboard item is in stock | Accepted |
| [0017](0017-hidden-import-and-plan-metadata.md) | Record hidden import and meal-planning metadata for the usage report | Accepted |
| [0018](0018-ko-fi-donation-panel.md) | Embed Ko-fi's donation panel, loaded only on request | Accepted |
| [0019](0019-outbox-for-writes-refused-by-a-crashed-sdk.md) | Keep a device-local outbox for writes a crashed Firestore SDK refused | Accepted |
| [0020](0020-keep-agent-prs-mergeable.md) | Nudge watching agents when main moves, with a nightly sweep as backstop | Accepted |
| [0021](0021-multi-page-photo-extraction.md) | Read a recipe from up to 4 photos in one extraction request | Accepted |
| [0022](0022-anonymous-usage-counters.md) | Count feature use anonymously through `/api/track`, dropping events while offline | Accepted |
| [0023](0023-pantry-shelves.md) | Group Pantry items by a derived shelf | Accepted |
| [0025](0025-structured-logs-and-client-error-reporting.md) | Report client errors to `/api/log-client-error` and log every API call as scrubbed JSON | Accepted |
| [0026](0026-keep-every-photo-page.md) | Keep pages 2–4 of a photo import as docs under the recipe | Accepted |
| [0027](0027-keep-recipe-saves-a-crashed-sdk-refused.md) | Keep recipe saves a crashed Firestore SDK refused, and ignore crashes while the page unloads | Accepted |
| [0028](0028-public-recipe-links.md) | Serve public recipe links from an unauthenticated API handler | Accepted |
| [0029](0029-apply-updates-when-the-app-opens.md) | Download updates in the background and apply them when the app next opens | Accepted |
| [0030](0030-reconnect-cleanly-and-save-recipes-separately.md) | Reconnect Firestore only by closing it first, and save recipes separately from the rest | Accepted |
