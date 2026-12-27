import { useEffect, useState } from 'react';
import { Copy, Share2, WifiOff } from 'lucide-react';
import type { Recipe } from '../../types';
import { useStore } from '../../store';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { copyText } from '../../lib/copyText';
import { publicLinkUrl } from '../../lib/publicRecipe';
import { Button } from '../../components/ui/Button';
import type { PublicLinkResult } from '../../lib/publicLinks';

const stateOf = (r: PublicLinkResult): State =>
  r.token ? { kind: 'link', url: publicLinkUrl(r.token) } : { kind: 'none' };

type State =
  | { kind: 'checking' }
  | { kind: 'none' }
  | { kind: 'link'; url: string }
  | { kind: 'stopped' };

/** The public link in Share: make, send, copy or stop a recipe's public link (ADR 0028). */
export function PublicLinkPanel({ recipe }: { recipe: Recipe }) {
  const getPublicLink = useStore((s) => s.getPublicLink);
  const stopPublicLink = useStore((s) => s.stopPublicLink);
  const { isOnline } = useOnlineStatus();

  const [state, setState] = useState<State>({ kind: 'checking' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The link that was copied, not just that one was: stopping and sharing again makes another.
  const [copiedUrl, setCopiedUrl] = useState('');

  // Look up an existing link once online; with none yet, offer to create one.
  useEffect(() => {
    if (!isOnline || state.kind !== 'checking') return;
    let cancelled = false;
    getPublicLink(recipe.id, false)
      .then((r) => { if (!cancelled) setState(stateOf(r)); })
      .catch((e: Error) => { if (!cancelled) { setError(e.message); setState({ kind: 'none' }); } });
    return () => { cancelled = true; };
  }, [isOnline, state.kind, recipe.id, getPublicLink]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const canShare = typeof navigator.share === 'function';
  // Rejects when the user closes the share sheet, or the browser wants a fresh
  // tap after the link took a while to make; the Share button is there for both.
  const openShareSheet = (url: string) => navigator.share({ title: recipe.title, url }).catch(() => {});

  // The recipe's link, made on the first tap of Share or Copy link.
  const getUrl = async (): Promise<string> => {
    if (state.kind === 'link') return state.url;
    const { token } = await getPublicLink(recipe.id, true);
    if (!token) throw new Error("That didn't go through. Try again.");
    const url = publicLinkUrl(token);
    setState({ kind: 'link', url });
    return url;
  };

  const share = () => run(async () => void openShareSheet(await getUrl()));

  const copy = () => run(async () => {
    const pending = getUrl();
    const copying = copyText(pending);
    copying.catch(() => {}); // handled below, once the link itself is known to exist
    const url = await pending;
    try {
      await copying;
    } catch {
      throw new Error("Couldn't copy the link. Tap Copy link to try again.");
    }
    setCopiedUrl(url);
  });

  const stop = () => {
    if (!confirm(`Stop sharing "${recipe.title}"? Links you've already sent will stop working for good. Sharing it again makes a new link.`)) return;
    void run(async () => {
      await stopPublicLink(recipe.id);
      setState({ kind: 'stopped' });
    });
  };

  if (!isOnline) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-slate-600 bg-slate-50 rounded-lg px-3 py-3">
        <WifiOff size={16} aria-hidden /> You're offline. Connect to the internet to share a public link.
      </p>
    );
  }

  if (state.kind === 'checking') {
    return <p className="text-sm text-slate-500 py-3">Checking for a link…</p>;
  }

  const url = state.kind === 'link' ? state.url : null;
  return (
    <div className="flex flex-col gap-3">
      {state.kind === 'stopped' && (
        <p role="status" className="text-sm text-slate-700">Stopped sharing. The old link no longer works.</p>
      )}
      <p className="text-sm text-slate-600">
        {busy && !url ? 'Creating the link…' : 'Visible to anyone with the link.'}
      </p>
      {url && (
        <input
          readOnly
          value={url}
          aria-label="Public link"
          onFocus={(e) => e.target.select()}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 bg-slate-50"
        />
      )}
      <div className="flex gap-2">
        {canShare && (
          <Button fullWidth onClick={share} disabled={busy}><Share2 size={14} /> Share</Button>
        )}
        <Button variant={canShare ? 'secondary' : 'primary'} fullWidth onClick={copy} disabled={busy}>
          <Copy size={14} /> {url && copiedUrl === url ? 'Copied' : 'Copy link'}
        </Button>
      </div>
      {url && <Button variant="ghost" fullWidth onClick={stop} disabled={busy}>Stop sharing</Button>}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
