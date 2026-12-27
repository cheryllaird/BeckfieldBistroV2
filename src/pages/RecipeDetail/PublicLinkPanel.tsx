import { useEffect, useRef, useState } from 'react';
import { Copy, Share2, WifiOff } from 'lucide-react';
import type { Recipe } from '../../types';
import { useStore } from '../../store';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { publicLinkUrl } from '../../lib/publicRecipe';
import { Button } from '../../components/ui/Button';

type State =
  | { kind: 'loading' }
  | { kind: 'link'; url: string }
  | { kind: 'failed' }
  | { kind: 'stopped' };

const FAILED = "That didn't go through. Try again.";
const messageOf = (e: unknown) => (e instanceof Error ? e.message : FAILED);

/** The public link in Share: made as it opens if there isn't one yet, to send, copy or stop (ADR 0028). */
export function PublicLinkPanel({ recipe }: { recipe: Recipe }) {
  const getPublicLink = useStore((s) => s.getPublicLink);
  const stopPublicLink = useStore((s) => s.stopPublicLink);
  const { isOnline } = useOnlineStatus();

  const [state, setState] = useState<State>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The link that was copied, not just that one was: stopping and sharing again makes another.
  const [copiedUrl, setCopiedUrl] = useState('');
  // One request at a time, even if the connection drops and returns meanwhile: two could make two links.
  const request = useRef<ReturnType<typeof getPublicLink> | null>(null);

  useEffect(() => {
    if (!isOnline || state.kind !== 'loading') return;
    let cancelled = false;
    request.current ??= getPublicLink(recipe.id).finally(() => { request.current = null; });
    request.current
      .then((token) => { if (!cancelled) setState({ kind: 'link', url: publicLinkUrl(token) }); })
      .catch((e: unknown) => { if (!cancelled) { setError(messageOf(e)); setState({ kind: 'failed' }); } });
    return () => { cancelled = true; };
  }, [isOnline, state.kind, recipe.id, getPublicLink]);

  const load = () => {
    setError('');
    setState({ kind: 'loading' });
  };

  if (!isOnline) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-slate-600 bg-slate-50 rounded-lg px-3 py-3">
        <WifiOff size={16} aria-hidden /> You're offline. Connect to the internet to share a public link.
      </p>
    );
  }

  if (state.kind === 'failed' || state.kind === 'stopped') {
    const stopped = state.kind === 'stopped';
    return (
      <div className="flex flex-col gap-3">
        <p role="status" className={`text-sm ${stopped ? 'text-slate-700' : 'text-red-500'}`}>
          {stopped ? 'Stopped sharing. The old link no longer works.' : error}
        </p>
        <Button variant="secondary" fullWidth onClick={load}>{stopped ? 'Create a new link' : 'Try again'}</Button>
      </div>
    );
  }

  const url = state.kind === 'link' ? state.url : '';
  const canShare = typeof navigator.share === 'function';

  const share = () => {
    setError('');
    // Rejects when the user closes the share sheet, which isn't an error.
    navigator.share({ title: recipe.title, url }).catch(() => {});
  };

  const copy = async () => {
    setError('');
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
    } catch {
      setError("Couldn't copy the link. Press and hold it to copy it yourself.");
    }
  };

  const stop = async () => {
    if (!confirm(`Stop sharing "${recipe.title}"? Links you've already sent will stop working for good. Sharing it again makes a new link.`)) return;
    setBusy(true);
    setError('');
    try {
      await stopPublicLink(recipe.id);
      setState({ kind: 'stopped' });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  // The same layout while the link loads, so nothing jumps when it arrives.
  const disabled = busy || !url;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-slate-600">Visible to anyone with the link.</p>
      <input
        readOnly
        value={url}
        placeholder="Getting the link…"
        aria-label="Public link"
        aria-busy={!url}
        onFocus={(e) => e.target.select()}
        className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-700 bg-slate-50"
      />
      <div className="flex gap-2">
        {canShare && (
          <Button fullWidth onClick={share} disabled={disabled}><Share2 size={14} /> Share</Button>
        )}
        <Button variant={canShare ? 'secondary' : 'primary'} fullWidth onClick={copy} disabled={disabled}>
          <Copy size={14} /> {url && copiedUrl === url ? 'Copied' : 'Copy link'}
        </Button>
      </div>
      <Button variant="ghost" fullWidth onClick={stop} disabled={disabled}>Stop sharing</Button>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
