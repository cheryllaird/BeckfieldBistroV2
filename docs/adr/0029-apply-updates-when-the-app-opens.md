# 0029. Download updates in the background and apply them when the app next opens

- **Status:** Accepted
- **Date:** 2026-12-31
- **Deciders:** the PR reviewer

## Context

The service worker used `registerType: 'autoUpdate'` with `skipWaiting`. After a deploy, opening
the app started the old version, downloaded the new one, then reloaded the page a few seconds
later. By then the user had often moved on, so the reload closed their dialog or lost what they
were doing. The reload also tore down Firestore's streams mid-flight (ADR 0027).

Activating a new service worker deletes the old version's cached files, so switching without a
reload would leave the open page unable to load parts it hasn't fetched yet.

## Decision

- `vite.config.ts` uses `registerType: 'prompt'` without `skipWaiting`. A new version downloads in
  the background and waits; the open page keeps its own complete set of files.
- `applyDownloadedUpdate` (`src/lib/appUpdate.ts`) runs in `src/main.tsx` before the first render.
  If a downloaded version is waiting, it activates it and reloads once, before anything is shown.
  If that takes too long, the app opens on the version it has.
- Public recipe links skip this step, as they skip the service worker (ADR 0028).

## Consequences

- The app no longer reloads for an update while someone is using it.
- A release is seen one launch later than before: one opening downloads it, the next runs it.
  Any reload applies a downloaded update, including the "Reload" button on the crash screen.
- Old clients stay in use for longer, so `api/` and data changes must keep working with the
  previous version.
- With the app open in two windows, opening or reloading one can apply an update and reload the
  other, whose files are gone.

## Alternatives considered

- **`skipWaiting` without the reload:** breaks lazy-loaded pages in the open app, as above.
- **An "Update available" prompt:** another interruption, for something the user needn't decide.
- **Reload when the app goes to the background:** loses the user's place when they switch apps
  briefly, which is the same complaint.
- **Rely on the browser alone:** it activates a waiting version only once every window is closed,
  so refreshing a tab would never update it.
