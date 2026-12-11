import { useEffect, useRef, useState } from 'react';
import { X, ExternalLink, ImageOff, ChevronLeft, ChevronRight, Loader2, WifiOff } from 'lucide-react';
import { ModalPortal } from '../../components/ui/ModalPortal';

/** A page's image: a URL, `undefined` while it loads, or `null` when it can't be had (offline). */
export type ViewerPage = string | null | undefined;

interface Props {
  /** One image, or every page of a multi-page recipe photo in order. */
  pages: ViewerPage[];
  title: string;
  onClose: () => void;
}

const SWIPE_PX = 50;
const iconButton =
  'w-9 h-9 rounded-full text-white/70 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors';
const stepButton =
  'min-w-11 min-h-11 rounded-full text-white/80 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors disabled:opacity-30 disabled:hover:bg-transparent';

/**
 * Full-screen viewer for a recipe image. Renders the image inline rather than
 * linking to it, so data-URL images (photos captured in-app) open the same way
 * as hosted ones — browsers block navigating to a data: URL. With several
 * pages it shows "Page 1 of 3" and steps between them by button, arrow key or swipe.
 */
export function ImageViewerModal({ pages, title, onClose }: Props) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<Set<number>>(() => new Set());
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const count = pages.length;
  const src = pages[index];
  const isRemote = typeof src === 'string' && /^https?:\/\//i.test(src);
  const label = count > 1 ? `Page ${index + 1} of ${count}` : null;

  const step = (by: -1 | 1) => setIndex((i) => Math.min(count - 1, Math.max(0, i + by)));

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(count - 1, i + 1));
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onClose, count]);

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    const t = e.changedTouches[0];
    if (!start || count < 2) return;
    const dx = t.clientX - start.x;
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(t.clientY - start.y)) step(dx < 0 ? 1 : -1);
  };

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-50 flex flex-col">
        <div className="absolute inset-0 bg-black/85 backdrop-blur-sm" onClick={onClose} />

        <div className="relative z-10 flex items-center justify-between gap-3 px-4 py-3">
          <h3 className="text-sm font-medium text-white/90 truncate">{title}</h3>
          <div className="flex items-center gap-1 shrink-0">
            {isRemote && (
              <a href={src} target="_blank" rel="noopener noreferrer" className={iconButton} aria-label="Open image in a new tab">
                <ExternalLink size={18} />
              </a>
            )}
            <button onClick={onClose} className={iconButton} aria-label="Close image">
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Scrollable so a tall recipe page can be panned when zoomed in */}
        <div
          className="relative z-10 flex-1 overflow-auto p-4 pt-0"
          onClick={onClose}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          {src === undefined ? (
            <PageNotice icon={<Loader2 size={32} className="animate-spin" />} text={`Loading page ${index + 1}…`} />
          ) : src === null ? (
            <PageNotice icon={<WifiOff size={36} />} text="This page isn't on this device yet. Connect to the internet to see it." />
          ) : failed.has(index) ? (
            <PageNotice icon={<ImageOff size={40} />} text="This image is no longer available." />
          ) : (
            <img
              key={index}
              src={src}
              alt={label ? `${title}, ${label.toLowerCase()}` : title}
              onClick={(e) => e.stopPropagation()}
              onError={() => setFailed((f) => new Set(f).add(index))}
              className="mx-auto max-w-full rounded-xl shadow-2xl animate-in"
            />
          )}
        </div>

        {count > 1 && (
          <div className="relative z-10 flex items-center justify-between gap-3 px-4 pb-4 pt-2">
            <button onClick={() => step(-1)} disabled={index === 0} className={stepButton} aria-label="Previous page">
              <ChevronLeft size={24} />
            </button>
            <p className="text-sm text-white/80" aria-live="polite">{label}</p>
            <button onClick={() => step(1)} disabled={index === count - 1} className={stepButton} aria-label="Next page">
              <ChevronRight size={24} />
            </button>
          </div>
        )}
      </div>
    </ModalPortal>
  );
}

function PageNotice({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="h-full flex flex-col items-center justify-center gap-3 px-6 text-center text-white/60">
      {icon}
      <p className="text-sm">{text}</p>
    </div>
  );
}
