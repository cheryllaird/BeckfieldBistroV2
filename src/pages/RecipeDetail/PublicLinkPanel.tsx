import { useEffect, useRef, useState } from 'react';
import { Copy, Link2, Share2, WifiOff } from 'lucide-react';
import type { Recipe } from '../../types';
import { useStore } from '../../store';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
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
  const [copied, setCopied] = useState(false);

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

  const create = () => run(async () => {
    const next = stateOf(await getPublicLink(recipe.id, true));
    setState(next);
    if (canShare && next.kind === 'link') void openShareSheet(next.url);
  });
  // Alongside sharing, not before it: Safari only allows a share or copy straight after the tap.
  const refreshing = useRef<Promise<void>>(Promise.resolve());
  const refresh = (url: string) => {
    refreshing.current = getPublicLink(recipe.id, true).then(
      (r) => {
        const next = stateOf(r);
        if (next.kind !== 'link' || next.url === url) return;
        // Another member stopped the old link while this was open.
        setState(next);
        setError('The old link had been stopped, so this is a new one. Share it again.');
      },
      () => setError('Your latest changes may not show on the link yet. Share again to update it.'),
    );
  };
  const stop = () => run(async () => {
    // An update still on its way could otherwise arrive after the stop and make a new link.
    await refreshing.current;
    await stopPublicLink(recipe.id);
    setState({ kind: 'stopped' });
  });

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

  if (state.kind === 'link') {
    const url = state.url;
    const copy = () => run(async () => {
      refresh(url);
      await navigator.clipboard.writeText(url);
      setCopied(true);
    });
    const share = () => {
      setError('');
      refresh(url);
      void openShareSheet(url);
    };
    return (
      <div className="flex flex-col gap-3">
        <p className="text-xs text-slate-500">
          Anyone with this link can see the recipe, and save it if they have an account. Sharing again updates it with your latest changes.
        </p>
        <input
          readOnly
          value={url}
          aria-label="Public link"
          onFocus={(e) => e.target.select()}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 bg-slate-50"
        />
        <div className="flex gap-2">
          {canShare && (
            <Button fullWidth onClick={share}><Share2 size={14} /> Share</Button>
          )}
          <Button variant={canShare ? 'secondary' : 'primary'} fullWidth onClick={copy} disabled={busy}>
            <Copy size={14} /> {copied ? 'Copied' : 'Copy link'}
          </Button>
        </div>
        <Button variant="ghost" fullWidth onClick={stop} disabled={busy}>Stop sharing</Button>
        {error && <p className="text-xs text-red-500">{error}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {state.kind === 'stopped' && (
        <p role="status" className="text-sm text-slate-700">Stopped sharing. The old link no longer works.</p>
      )}
      <p className="text-xs text-slate-500">
        Anyone with the link can see the recipe, and save it if they have an account. It includes the source and all its photos, including any original recipe pages, but not your name. You can stop sharing at any time.
      </p>
      <Button fullWidth onClick={create} disabled={busy}>
        {canShare ? <Share2 size={14} /> : <Link2 size={14} />} {busy ? 'Creating…' : canShare ? 'Share link' : 'Create link'}
      </Button>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
