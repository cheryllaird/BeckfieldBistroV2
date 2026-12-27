import { Loader2 } from 'lucide-react';
import { hadSession } from '../lib/sessionHint';

/**
 * Shown while the signed-in app's code loads. Matches the screen that follows
 * (the light app shell, or the dark splash and sign-in), and fades in so a
 * quick load doesn't flash a spinner.
 */
export function AppLoading() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className={`fixed inset-0 flex items-center justify-center ${hadSession() ? 'bg-slate-50' : 'bg-ink-950'}`}
    >
      <Loader2 size={22} className="animate-spin text-amber-500" aria-hidden />
    </div>
  );
}
