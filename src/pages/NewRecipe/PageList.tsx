import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Crop, X } from 'lucide-react';

export interface PhotoPage {
  /** Stable key, so a page keeps its identity when others are removed or moved. */
  id: string;
  /** The cropped photo as a data URL. */
  dataUrl: string;
}

/** What can be done to one page in the list. */
export interface PageActions {
  onRemove: (id: string) => void;
  /** Move a page one place earlier (-1) or later (+1). */
  onMove: (id: string, by: -1 | 1) => void;
  onCrop: (id: string) => void;
}

interface Props extends PageActions {
  pages: PhotoPage[];
  disabled?: boolean;
  /** Rendered as the last tile, e.g. the "Add page" controls. */
  addTile?: ReactNode;
}

/**
 * Numbered thumbnails of the pages picked for one recipe, in the order they
 * will be read. Each page can be removed, cropped again, or moved one place
 * earlier or later with buttons (so it works by touch and keyboard alike).
 */
export function PageList({ pages, disabled = false, addTile, ...actions }: Props) {
  return (
    <ol className="grid grid-cols-3 gap-2" aria-label="Recipe pages">
      {pages.map((page, i) => (
        <PageThumb
          key={page.id}
          page={page}
          number={i + 1}
          isLast={i === pages.length - 1}
          disabled={disabled}
          {...actions}
        />
      ))}
      {addTile && <li className="list-none">{addTile}</li>}
    </ol>
  );
}

interface ThumbProps extends PageActions {
  page: PhotoPage;
  number: number;
  isLast: boolean;
  disabled: boolean;
}

const overlayIcon = 'w-7 h-7 flex items-center justify-center rounded-full bg-ink-900/70 text-white';
const moveButton =
  'flex-1 min-h-11 flex items-center justify-center text-slate-600 hover:bg-slate-50 disabled:text-slate-300 disabled:hover:bg-transparent';

function PageThumb({ page, number, isLast, disabled, onRemove, onMove, onCrop }: ThumbProps) {
  return (
    <li className="list-none flex flex-col rounded-xl overflow-hidden border border-slate-200 bg-white">
      <div className="relative aspect-[3/4] bg-slate-100">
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
          <span className={overlayIcon}>
            <X size={14} />
          </span>
        </button>
        <button
          type="button"
          onClick={() => onCrop(page.id)}
          disabled={disabled}
          aria-label={`Crop page ${number}`}
          className="absolute bottom-0 right-0 w-11 h-11 flex items-center justify-center disabled:opacity-50"
        >
          <span className={overlayIcon}>
            <Crop size={14} />
          </span>
        </button>
      </div>
      <div className="flex divide-x divide-slate-100 border-t border-slate-100">
        <button
          type="button"
          onClick={() => onMove(page.id, -1)}
          disabled={disabled || number === 1}
          aria-label={`Move page ${number} earlier`}
          className={moveButton}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          onClick={() => onMove(page.id, 1)}
          disabled={disabled || isLast}
          aria-label={`Move page ${number} later`}
          className={moveButton}
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </li>
  );
}
