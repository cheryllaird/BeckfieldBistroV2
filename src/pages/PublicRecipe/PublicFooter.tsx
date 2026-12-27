import { CONTACT_EMAIL, LEGAL } from '../../lib/legal';

const LINK = 'inline-flex items-center min-h-11 px-1 underline hover:text-slate-700';

/** Policies, and a way to report the recipe: this is the one page strangers see. */
export function PublicFooter({ reportable }: { reportable: boolean }) {
  const report = new URLSearchParams({
    subject: 'Report a shared recipe',
    body: `Shared link: ${window.location.href}\n\nWhat's wrong with it: `,
  });
  return (
    <footer className="mt-8 flex flex-wrap justify-center gap-x-4 text-xs text-slate-500">
      <a href={LEGAL.privacyUrl} target="_blank" rel="noreferrer" className={LINK}>Privacy</a>
      <a href={LEGAL.copyrightUrl} target="_blank" rel="noreferrer" className={LINK}>Copyright</a>
      {reportable && (
        // Mail apps read "+" literally, so spaces go as %20.
        <a href={`mailto:${CONTACT_EMAIL}?${report.toString().replace(/\+/g, '%20')}`} className={LINK}>
          Report this recipe
        </a>
      )}
    </footer>
  );
}
