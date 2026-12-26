import { useEffect, useState } from 'react';
import { Copy, Link2, Share2, WifiOff } from 'lucide-react';
import type { Recipe } from '../../types';
import { useStore } from '../../store';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { publicLinkUrl } from '../../lib/publicRecipe';
import { LEGAL } from '../../lib/legal';
import { Button } from '../../components/ui/Button';
import type { PublicLinkResult } from '../../lib/publicLinks';

const stateOf = (r: PublicLinkResult): State =>
  'token' in r ? { kind: 'link', url: publicLinkUrl(r.token) } : { kind: 'confirm' };

type State =
  | { kind: 'checking' }
  | { kind: 'confirm' }
  | { kind: 'link'; url: string }
  | { kind: 'stopped' };

/** Share → Public link: make, send, copy or stop a recipe's public link (ADR 0028). */
export function PublicLinkPanel({ recipe }: { recipe: Recipe }) {
  const getPublicLink = useStore((s) => s.getPublicLink);
  const stopPublicLink = useStore((s) => s.stopPublicLink);
  const { isOnline } = useOnlineStatus();

  const [state, setState] = useState<State>({ kind: 'checking' });
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);


  // Look up an existing link once online; with none yet, ask for the rights confirmation.
  useEffect(() => {
    if (!isOnline || state.kind !== 'checking') return;
    let cancelled = false;
    getPublicLink(recipe.id, false)
      .then((r) => { if (!cancelled) setState(stateOf(r)); })
      .catch((e: Error) => { if (!cancelled) { setError(e.message); setState({ kind: 'confirm' }); } });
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

  const create = () => run(async () => setState(stateOf(await getPublicLink(recipe.id, true))));
  const stop = () => run(async () => {
    await stopPublicLink(recipe.id);
    setAgreed(false);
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
    const canShare = typeof navigator.share === 'function';
    const copy = () => run(async () => {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    });
    const share = () => navigator.share({ title: recipe.title, url }).catch(() => {});
    return (
      <div className="flex flex-col gap-3">
        <p className="text-xs text-slate-500">
          Anyone with this link can see the recipe without signing in. It shows the source and cover image, not your name. A photo of the recipe page is left out.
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
        Make a link anyone can open, without an account. You can stop sharing it at any time.
      </p>
      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          className="mt-1 accent-amber-500"
        />
        <span>
          I have the right to share this recipe and its cover image publicly, for example it's my own or its source allows it.{' '}
          <a href={LEGAL.termsUrl} target="_blank" rel="noreferrer" className="text-amber-700 underline">Terms</a>
        </span>
      </label>
      <Button fullWidth onClick={create} disabled={!agreed || busy}>
        <Link2 size={14} /> {busy ? 'Creating…' : 'Create link'}
      </Button>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
