// Whether this page is going away (reload, navigation, app closed).
//
// The page can reload under Firestore, e.g. when another window switches the app
// to a new version (ADR 0029). Firestore's streams are torn down mid-flight as the page
// unloads, which can set off its fatal "INTERNAL ASSERTION FAILED" crash in the
// old page. That crash is harmless (the page is leaving anyway), but treating it
// as a real one used up the crash recovery's once-per-5-minutes reload and the
// page's error reports, so a real crash right after the reload left the next page
// unable to save (ADR 0027). Set on pagehide/beforeunload, cleared on pageshow
// (a page restored from the back/forward cache is alive again).

let unloading = false;

export function isPageUnloading(): boolean {
  return unloading;
}

export function setPageUnloading(value: boolean): void {
  unloading = value;
}
