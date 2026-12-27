import { lazy, type ComponentType } from 'react';
import { LoadFailed } from '../components/LoadFailed';

// How Chrome, Firefox and Safari word a script that couldn't be fetched, or that
// came back as index.html because a new version replaced it; and Vite's own
// message for a stylesheet.
const LOAD_FAILED =
  /dynamically imported module|Importing a module script failed|not a valid JavaScript MIME type|Unable to preload CSS/i;

type Module<P> = { default: ComponentType<P> };

/** The page `load` imports, or a "try again" screen when it can't be downloaded. Other errors pass through. */
export async function orLoadFailed<P>(load: () => Promise<Module<P>>): Promise<Module<P>> {
  try {
    return await load();
  } catch (e) {
    if (e instanceof Error && LOAD_FAILED.test(e.message)) return { default: LoadFailed };
    throw e;
  }
}

/**
 * React.lazy for the app's top-level pages. Someone on a public link has no
 * service worker holding a copy, so the next page can fail to download: that is
 * a lost connection or a new release, not a crash. Reloading fixes both.
 */
export const lazyPage = <P,>(load: () => Promise<Module<P>>) => lazy(() => orLoadFailed(load));
