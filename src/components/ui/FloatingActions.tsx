import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { ModalPortal } from './ModalPortal';

/**
 * Bottom offset shared by every floating page action, so a page's main
 * button sits in the same place on each screen: just above the bottom nav.
 */
export const FLOATING_ACTIONS_BOTTOM = 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))]';

/**
 * Fixed row of page actions centred just above the bottom nav (the Library's
 * Add recipe pill, Recipe's Plan this meal, the recipe form's Cancel/Save).
 * Portalled to <body> because <main> keeps a transform from its entrance
 * animation, which would otherwise break `position: fixed`. Pages that use it
 * need extra bottom padding (`pb-8`) so their last content scrolls clear.
 */
export function FloatingActions({ children, above, aboveNav = true }: {
  children: ReactNode;
  above?: ReactNode;
  /** False on a page with no bottom nav (public links), so the row sits near the screen's edge. */
  aboveNav?: boolean;
}) {
  return (
    <ModalPortal>
      <div
        data-testid="floating-actions"
        className={`fixed inset-x-0 ${aboveNav ? FLOATING_ACTIONS_BOTTOM : 'bottom-[calc(1rem+env(safe-area-inset-bottom))]'} z-40 px-4 flex flex-col items-center gap-2 pointer-events-none`}
      >
        {above && <div className="pointer-events-auto w-full max-w-md">{above}</div>}
        <div className="flex justify-center gap-2 w-full max-w-md">{children}</div>
      </div>
    </ModalPortal>
  );
}

type PillVariant = 'primary' | 'secondary';

const PILL_BASE =
  'pointer-events-auto inline-flex items-center justify-center gap-2 min-h-12 px-5 rounded-full text-sm font-semibold shadow-lg transition-transform active:scale-95 disabled:opacity-60 disabled:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2';

const PILL_VARIANTS: Record<PillVariant, string> = {
  primary: 'bg-amber-500 text-ink-950 shadow-amber-500/30 focus-visible:outline-amber-600',
  secondary: 'bg-white text-slate-700 border border-slate-200 shadow-slate-300/40 focus-visible:outline-slate-400',
};

/** A pill button for use inside `FloatingActions`. */
export function FloatingPill({
  variant = 'primary',
  className = '',
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: PillVariant }) {
  return <button type={type} className={`${PILL_BASE} ${PILL_VARIANTS[variant]} ${className}`} {...props} />;
}
