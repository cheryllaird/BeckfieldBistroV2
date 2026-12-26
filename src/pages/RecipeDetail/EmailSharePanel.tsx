import { useState } from 'react';
import { Check, Send } from 'lucide-react';
import type { Recipe } from '../../types';
import { useStore } from '../../store';
import { Button } from '../../components/ui/Button';

/** Share → by email: a private copy, sent straight to one person's library. */
export function EmailSharePanel({ recipe, onDone }: { recipe: Recipe; onDone: () => void }) {
  const user = useStore((s) => s.user);
  const sendRecipe = useStore((s) => s.sendRecipe);

  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const validate = (value: string): string => {
    if (!value.trim()) return 'Please enter an email address.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) return 'Please enter a valid email address.';
    if (value.trim().toLowerCase() === user?.email?.toLowerCase()) return "You can't share a recipe with yourself.";
    return '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validate(email);
    if (err) { setError(err); return; }
    setError('');
    setSending(true);
    try {
      await sendRecipe(recipe, email.trim().toLowerCase());
      setSent(true);
    } catch {
      setError('Recipe not sent. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div className="flex flex-col items-center gap-3 py-4">
        <div className="w-12 h-12 rounded-full bg-green-100 flex items-center justify-center">
          <Check size={24} className="text-green-600" />
        </div>
        <p className="text-sm text-slate-700 text-center">
          Recipe sent to <strong>{email}</strong>.<br />
          They'll see it in their library when they sign in.
        </p>
        <Button fullWidth onClick={onDone}>Done</Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-slate-600" htmlFor="share-email">
          Recipient's email address
        </label>
        <input
          id="share-email"
          type="email"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setError(''); }}
          placeholder="friend@example.com"
          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-transparent"
          autoFocus
        />
        <p className="text-xs text-slate-500">
          A copy waits in their library for when they next sign in. We don't send them an email.
        </p>
        {error && <p className="text-xs text-red-500">{error}</p>}
      </div>
      <Button type="submit" variant="secondary" fullWidth disabled={sending}>
        <Send size={14} /> {sending ? 'Sending…' : 'Send'}
      </Button>
    </form>
  );
}
