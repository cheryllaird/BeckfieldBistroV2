import { WifiOff } from 'lucide-react';
import { Button } from './ui/Button';

/** Shown when a part of the app couldn't be downloaded (see lib/lazyPage.ts). */
export function LoadFailed() {
  return (
    <div role="alert" className="min-h-dvh bg-slate-50 flex flex-col items-center justify-center gap-4 px-6 text-center">
      <WifiOff size={24} className="text-slate-400" aria-hidden />
      <h1 className="text-lg font-bold text-slate-800">Couldn't load this page</h1>
      <p className="text-sm text-slate-600 max-w-xs">Check your internet connection, then try again. You'll carry on from here.</p>
      <Button onClick={() => window.location.reload()}>Try again</Button>
    </div>
  );
}
