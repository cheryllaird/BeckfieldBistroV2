import type { ReactNode } from 'react';
import { Crop, X } from 'lucide-react';
import type { PhotoPage } from './PageList';

interface Props {
  page: PhotoPage;
  onRemove: (id: string) => void;
  onCrop: (id: string) => void;
  /** The "Create recipe" button. */
  action: ReactNode;
  /** Quiet controls for adding the next page of this recipe. */
  addControls: ReactNode;
}

/** One photo: shown large, ready to become a recipe, with a quiet way to add the next page. */
export function SinglePage({ page, onRemove, onCrop, action, addControls }: Props) {
  return (
    <div className="flex flex-col gap-3">
      <div className="relative self-center rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
        <img src={page.dataUrl} alt="Recipe photo" className="block max-h-[50dvh] w-auto object-contain" />
        <button
          type="button"
          onClick={() => onRemove(page.id)}
          aria-label="Remove photo"
          className="absolute top-0 right-0 w-11 h-11 flex items-center justify-center"
        >
          <span className="w-7 h-7 flex items-center justify-center rounded-full bg-ink-900/70 text-white">
            <X size={14} />
          </span>
        </button>
        <button
          type="button"
          onClick={() => onCrop(page.id)}
          aria-label="Crop photo"
          className="absolute bottom-0 right-0 w-11 h-11 flex items-center justify-center"
        >
          <span className="w-7 h-7 flex items-center justify-center rounded-full bg-ink-900/70 text-white">
            <Crop size={14} />
          </span>
        </button>
      </div>
      {action}
      <div className="flex flex-col gap-2 pt-1">
        <p className="text-xs text-slate-500 text-center">
          Recipe goes over more than one page? Add the next page and we'll make one recipe from them.
        </p>
        <div className="flex gap-2">{addControls}</div>
      </div>
    </div>
  );
}
