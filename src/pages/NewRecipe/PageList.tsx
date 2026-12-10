import type { ReactNode } from 'react';
import { X } from 'lucide-react';

export interface PhotoPage {
  /** Stable key, so a page keeps its identity when others are removed (or, later, moved). */
  id: string;
  /** The cropped photo as a data URL. */
  dataUrl: string;
}

interface Props {
  pages: PhotoPage[];
  onRemove: (id: string) => void;
  disabled?: boolean;
  /** Rendered as the last tile, e.g. the "Add page" controls. */
  addTile?: ReactNode;
}

/**
 * Numbered thumbnails of the pages picked for one recipe, in the order they
 * will be read. Each page's controls sit in `PageThumb`, so per-page actions
 * (move, crop: #278) slot in beside Remove.
 */
export function PageList({ pages, onRemove, disabled = false, addTile }: Props) {
  return (
    <ol className="grid grid-cols-3 gap-2" aria-label="Recipe pages">
      {pages.map((page, i) => (
        <PageThumb key={page.id} page={page} number={i + 1} onRemove={onRemove} disabled={disabled} />
      ))}
      {addTile && <li className="list-none">{addTile}</li>}
    </ol>
  );
}

interface ThumbProps {
  page: PhotoPage;
  number: number;
  onRemove: (id: string) => void;
  disabled: boolean;
}

function PageThumb({ page, number, onRemove, disabled }: ThumbProps) {
  return (
    <li className="relative list-none aspect-[3/4] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
      <img
        src={page.dataUrl}
        alt={`Page ${number}`}
        width={120}
        height={160}
        loading="lazy"
        className="w-full h-full object-cover"
      />
      <span
        aria-hidden="true"
        className="absolute top-1.5 left-1.5 min-w-6 h-6 px-1.5 flex items-center justify-center rounded-full bg-amber-500 text-slate-900 text-xs font-semibold shadow-sm"
      >
        {number}
      </span>
      <button
        type="button"
        onClick={() => onRemove(page.id)}
        disabled={disabled}
        aria-label={`Remove page ${number}`}
        className="absolute top-0 right-0 w-11 h-11 flex items-center justify-center disabled:opacity-50"
      >
        <span className="w-7 h-7 flex items-center justify-center rounded-full bg-ink-900/70 text-white">
          <X size={14} />
        </span>
      </button>
    </li>
  );
}
