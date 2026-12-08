import { useState } from 'react';
import { Camera, ScanText, Upload, WifiOff } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { ImageCropper } from '../../components/ImageCropper';
import { CameraCapture } from '../../components/CameraCapture';
import { generateId } from '../../lib/utils';
import { MAX_PAGES, TOO_MANY_PAGES_MESSAGE, type ImageExtractionStage } from '../../lib/recipeExtraction';
import { ExtractionProgress } from './ExtractionProgress';
import { PageList, type PhotoPage } from './PageList';

interface Props {
  isOnline: boolean;
  isExtracting: boolean;
  stage: ImageExtractionStage;
  error: string;
  /** A page was confirmed (the photo import has started). */
  onPageAdded: () => void;
  /** The page list changed, so an earlier extraction error no longer applies. */
  onPagesChanged: () => void;
  /** Read the pages, in order, as one recipe. */
  onExtract: (dataUrls: string[]) => void;
}

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** New Recipe › Photo: pick or take up to 4 pages of one recipe, crop each, then read them all. */
export function PhotoSource({ isOnline, isExtracting, stage, error, onPageAdded, onPagesChanged, onExtract }: Props) {
  const [pages, setPages] = useState<PhotoPage[]>([]);
  // Photos waiting to be cropped, in the order picked. The first is on screen.
  const [cropQueue, setCropQueue] = useState<string[]>([]);
  const [showCamera, setShowCamera] = useState(false);
  const [limitNotice, setLimitNotice] = useState(false);

  const free = MAX_PAGES - pages.length - cropQueue.length;

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    // Pages past the 4th are refused, with a note saying why.
    setLimitNotice(files.length > free);
    const read = await Promise.allSettled(files.slice(0, Math.max(0, free)).map(readAsDataUrl));
    // An unreadable file is skipped; the others keep their order.
    const urls = read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    if (urls.length) setCropQueue((q) => [...q, ...urls]);
  };

  const confirmCrop = (dataUrl: string) => {
    setCropQueue((q) => q.slice(1));
    setPages((p) => [...p, { id: generateId(), dataUrl }]);
    onPageAdded();
    onPagesChanged();
  };

  const removePage = (id: string) => {
    setPages((p) => p.filter((page) => page.id !== id));
    setLimitNotice(false);
    onPagesChanged();
  };

  if (!isOnline) {
    return (
      <div className="flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-500">
        <WifiOff size={15} className="shrink-0" />
        Photo extraction requires an internet connection. Switch to Manual to add a recipe offline.
      </div>
    );
  }

  const galleryInput = (
    <input type="file" accept="image/*" multiple className="hidden" onChange={handleFiles} disabled={isExtracting} />
  );
  const tileClass = 'aspect-[3/4] flex flex-col rounded-xl border-2 border-dashed border-slate-200';
  const pickerClass ='flex items-center justify-center gap-1.5 min-h-11 text-sm font-medium rounded-xl border transition-colors';
  const cameraButton = (label: string, extra = '') => (
    <button
      type="button"
      className={`${pickerClass} bg-amber-50 hover:bg-amber-100 text-amber-700 border-amber-200 ${extra}`}
      onClick={() => setShowCamera(true)}
    >
      <Camera size={14} /> {label}
    </button>
  );
  const galleryButton = (label: string, extra = '') => (
    <label className={`${pickerClass} bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200 cursor-pointer ${extra}`}>
      <Upload size={14} /> {label}
      {galleryInput}
    </label>
  );

  return (
    <div className="flex flex-col gap-3 animate-in">
      {showCamera && (
        <CameraCapture
          onCapture={(dataUrl) => {
            setShowCamera(false);
            setCropQueue((q) => [...q, dataUrl]);
          }}
          onCancel={() => setShowCamera(false)}
        />
      )}
      {cropQueue.length > 0 ? (
        <ImageCropper key={cropQueue.length} src={cropQueue[0]} onConfirm={confirmCrop} onCancel={() => setCropQueue((q) => q.slice(1))} />
      ) : isExtracting ? (
        <div className="flex flex-col items-center gap-4 border-2 border-dashed rounded-2xl p-8 border-amber-300 bg-amber-50">
          <ExtractionProgress stage={stage} />
        </div>
      ) : pages.length === 0 ? (
        <div className="flex flex-col items-center gap-4 border-2 border-dashed rounded-2xl p-8 border-slate-200">
          <Camera size={32} className="text-slate-400" />
          <div className="text-center">
            <p className="text-sm font-medium text-slate-700">Add a recipe photo</p>
            <p className="text-xs text-slate-400 mt-0.5">Up to {MAX_PAGES} pages. We'll fill in the ingredients and method</p>
          </div>
          <div className="flex gap-2 w-full">
            {cameraButton('Take photo', 'flex-1')}
            {galleryButton('From gallery', 'flex-1')}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3">
          <p className="text-xs text-slate-500">
            {pages.length} of {MAX_PAGES} pages. Add every page of this recipe, in order.
          </p>
          <PageList
            pages={pages}
            onRemove={removePage}
            addTile={
              pages.length < MAX_PAGES ? (
                <div role="group" aria-label="Add page" className={`${tileClass} justify-center gap-1.5 p-1.5`}>
                  <p className="text-center text-xs font-medium text-slate-600">Add page</p>
                  {cameraButton('Camera')}
                  {galleryButton('Gallery')}
                </div>
              ) : (
                <div className={`${tileClass} items-center justify-center p-2 text-center text-xs text-slate-400`}>
                  {TOO_MANY_PAGES_MESSAGE}
                </div>
              )
            }
          />
          <Button fullWidth onClick={() => onExtract(pages.map((p) => p.dataUrl))}>
            <ScanText size={14} /> {pages.length === 1 ? 'Read recipe' : `Read ${pages.length} pages`}
          </Button>
        </div>
      )}
      {limitNotice && <p className="text-xs text-amber-700">{TOO_MANY_PAGES_MESSAGE}</p>}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
