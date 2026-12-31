# 0030. Reconnect Firestore only by closing it first, and save recipes separately from the rest

- **Status:** Accepted
- **Date:** 2026-12-31
- **Deciders:** the PR reviewer
- **PR:** [#324](https://github.com/cheryllaird/BeckfieldBistroV2/pull/324)

## Context

Changes made on one device could take a while to show on another, most noticeably on the
shopping list. Two things in the app added delay.

**Waking the connection.** `src/lib/firestore.ts` called the SDK's `enableNetwork()` on launch,
on returning to the app, and with every write (at most every 10 s). In the installed SDK
(`firebase` 12.19) that call resets each stream's state to "not started" even while it is open,
then opens another without closing the first. Checked against a local server in Chromium: a
second Listen channel opened and the first was never terminated, whereas `disableNetwork()`
followed by `enableNetwork()` terminated it. So a write waited for a new handshake, old
connections leaked, and two streams fed the same state, which is the likely cause of the `ca9`
crash that ADRs 0019 and 0027 work around.

**Saving the store.** Zustand's JSON storage converted and stored the whole persisted state inside
every `set()`. Recipes hold their photos as base64, so ticking one item rewrote the library:
31 MB and about 60 ms on a server for 100 recipes, before the tick was sent, and again on the
receiving device.

## Decision

- `reconnectFirestore()` is the only place that calls `enableNetwork()`, always straight after
  `disableNetwork()`. It runs when the app returns after 5 s or more in the background
  (`connectivity.ts`), when our own check finds the signal is back (`networkStatus.ts`), and when
  the server hasn't confirmed a write within 10 s (`ensureFirestoreOnline()`). Otherwise writes go
  out on the connection already open.
- `src/lib/storePersistence.ts` is the store's `persist` storage. It saves the latest state 500 ms
  after the first unsaved change, and at once when the app is hidden, on sign-out and before a
  crash-recovery reload. Recipes have their own key and are rewritten only when they change.
- Both keys are written in one IndexedDB transaction, with a revision that detects another window
  having replaced the recipes, so one bistro's recipes are never paired with another's id.

## Consequences

- A change is sent before the device spends time saving it.
- Up to 500 ms of local state can be lost if the app is killed without being hidden first.
  Firestore's own queue still holds those writes.
- Editing or receiving a recipe still rewrites every recipe. Storing each one separately, or
  moving photos out of the documents, would fix that if it becomes noticeable.
- The first save after updating moves recipes to their own key. An older version opened afterwards
  finds no recipes locally and reloads them from Firestore.
- Never call `enableNetwork()` alone. Recheck this if a later SDK makes it safe on open streams.

## Alternatives considered

- **Keep waking on every write, less often:** each wake still leaks a stream and delays the write.
- **Rely on the SDK alone:** it can miss a connection that died while the phone was suspended.
- **Move the shopping list to another realtime service:** a second backend and offline model, with
  the same delays from the store.
- **Only delay the save, keeping one key:** each tick would still freeze the app, slightly later.
