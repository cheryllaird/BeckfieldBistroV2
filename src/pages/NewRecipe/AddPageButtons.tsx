import { Camera, Upload } from 'lucide-react';

interface Props {
  onCamera: () => void;
  onFiles: (e: React.ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  cameraLabel: string;
  galleryLabel: string;
  /** Extra classes for each button, e.g. `flex-1` in a row. */
  className?: string;
}

const base = 'flex items-center justify-center gap-1.5 min-h-11 px-3 text-sm font-medium rounded-xl border transition-colors';

/** Camera and gallery pickers for adding a recipe page. The gallery accepts several photos at once. */
export function AddPageButtons({ onCamera, onFiles, disabled = false, cameraLabel, galleryLabel, className = '' }: Props) {
  return (
    <>
      <button
        type="button"
        className={`${base} bg-amber-50 hover:bg-amber-100 text-amber-700 border-amber-200 ${className}`}
        onClick={onCamera}
        disabled={disabled}
      >
        <Camera size={14} className="shrink-0" /> {cameraLabel}
      </button>
      <label className={`${base} bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200 cursor-pointer ${className}`}>
        <Upload size={14} className="shrink-0" /> {galleryLabel}
        <input type="file" accept="image/*" multiple className="hidden" onChange={onFiles} disabled={disabled} />
      </label>
    </>
  );
}
