import { useState } from 'react';
import { Copy } from 'lucide-react';
import { Button } from './ui/Button';

/** Explains why sign-in won't work inside another app's browser, and how to get out of it. */
export function InAppBrowserNotice({ url, isThisPage = true }: {
  url: string;
  /** False when this page's own address isn't `url`, so "Open in browser" would lose the place. */
  isThisPage?: boolean;
}) {
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  };

  return (
    <div className="flex flex-col gap-3 text-sm text-slate-600">
      <p>
        Google sign-in doesn't work inside other apps.{' '}
        {isThisPage ? (
          <>
            Open this page from the menu with <strong>Open in browser</strong>, or copy the link and paste it into
            Safari or Chrome.
          </>
        ) : (
          'Copy the link to the recipe, paste it into Safari or Chrome, and save it from there.'
        )}
      </p>
      <Button fullWidth onClick={copy}>
        <Copy size={14} aria-hidden /> {copied === 'yes' ? 'Copied' : 'Copy link'}
      </Button>
      {copied === 'failed' && <p className="break-all select-all text-xs text-slate-500">Couldn't copy. The link is {url}</p>}
    </div>
  );
}
