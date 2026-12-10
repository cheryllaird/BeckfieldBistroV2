import { useState } from 'react';
import { Camera, Plus, Sparkles, WifiOff } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { ImageCropper } from '../../components/ImageCropper';
import { CameraCapture } from '../../components/CameraCapture';
import { generateId } from '../../lib/utils';
import { MAX_PAGES, TOO_MANY_PAGES_MESSAGE, type ImageExtractionStage } from '../../lib/recipeExtraction';
import { ExtractionProgress } from './ExtractionProgress';
import { PageList, type PhotoPage } from './PageList';
import { SinglePage } from './SinglePage';
import { AddPageButtons } from './AddPageButtons';

interface Props {
  isOnline: boolean;
  isExtracting: boolean;
  stage: ImageExtractionStage;
  error: string;
  /** A page was confirmed (the photo import has started). */
  onPageAdded: () => void;
  /** The page list changed, so an earlier extraction error no longer applies. */
  onPagesChanged: () => void;
  /** Make one recipe from the pages, in order. */
  onExtract: (dataUrls: string[]) => void;
}

const CREATE_RECIPE = 'Create recipe';
const ADD_NEXT_PAGE = 'Add next page';

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/**
 * New Recipe › Photo. Most recipes are one photo: crop it and tap Create recipe.
 * A recipe that runs over several pages (up to 4) can add them one by one or
 * pick them together from the gallery; they all make one recipe.
 */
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

  const addPage = (dataUrl: string) => {
    const page = { id: generateId(), dataUrl };
    setCropQueue((q) => q.slice(1));
    setPages((p) => [...p, page]);
    onPageAdded();
    onPagesChanged();
    return page;
  };

  // The first photo, with no others picked alongside it: cropping it can make the
  // recipe straight away. Photos picked together have already said "several pages".
  const offerChoice = pages.length === 0 && cropQueue.length === 1;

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

  const pickers = (cameraLabel: string, galleryLabel: string, className?: string) => (
    <AddPageButtons
      onCamera={() => setShowCamera(true)}
      onFiles={handleFiles}
      disabled={isExtracting}
      cameraLabel={cameraLabel}
      galleryLabel={galleryLabel}
      className={className}
    />
  );
  const createButton = (
    <Button fullWidth onClick={() => onExtract(pages.map((p) => p.dataUrl))}>
      <Sparkles size={14} /> {pages.length > 1 ? `${CREATE_RECIPE} from ${pages.length} pages` : CREATE_RECIPE}
    </Button>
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
        <ImageCropper
          key={`${pages.length}-${cropQueue.length}`}
          src={cropQueue[0]}
          onCancel={() => setCropQueue((q) => q.slice(1))}
          confirmLabel={`Add page ${pages.length + 1}`}
          onConfirm={(dataUrl) => {
            const page = addPage(dataUrl);
            if (offerChoice) onExtract([page.dataUrl]);
          }}
          choice={
            offerChoice
              ? {
                  hint: 'Recipe goes over more than one page? Add the next page – they’ll make one recipe.',
                  primary: { label: CREATE_RECIPE, icon: <Sparkles size={14} /> },
                  secondary: { label: ADD_NEXT_PAGE, icon: <Plus size={14} />, onConfirm: addPage },
                }
              : undefined
          }
        />
      ) : isExtracting ? (
        <div className="flex flex-col items-center gap-4 border-2 border-dashed rounded-2xl p-8 border-amber-300 bg-amber-50">
          <ExtractionProgress stage={stage} />
        </div>
      ) : pages.length === 0 ? (
        <div className="flex flex-col items-center gap-4 border-2 border-dashed rounded-2xl p-8 border-slate-200">
          <Camera size={32} className="text-slate-400" />
          <div className="text-center">
            <p className="text-sm font-medium text-slate-700">Add a recipe photo</p>
            <p className="text-xs text-slate-400 mt-0.5">We'll fill in the ingredients and method</p>
          </div>
          <div className="flex gap-2 w-full">{pickers('Take photo', 'From gallery', 'flex-1')}</div>
        </div>
      ) : pages.length === 1 ? (
        <SinglePage
          page={pages[0]}
          onRemove={removePage}
          action={createButton}
          addControls={pickers('Camera', 'Gallery', 'flex-1')}
        />
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3">
          <div>
            <p className="text-sm font-medium text-slate-700">{pages.length} pages · 1 recipe</p>
            <p className="text-xs text-slate-500">Add each page in order. We'll put them together as one recipe.</p>
          </div>
          <PageList
            pages={pages}
            onRemove={removePage}
            addTile={
              pages.length < MAX_PAGES ? (
                <div role="group" aria-label={ADD_NEXT_PAGE} className="aspect-[3/4] flex flex-col justify-center gap-1.5 p-1.5 rounded-xl border-2 border-dashed border-slate-200">
                  <p className="text-center text-xs font-medium text-slate-600">{ADD_NEXT_PAGE}</p>
                  {pickers('Camera', 'Gallery')}
                </div>
              ) : (
                <div className="aspect-[3/4] flex items-center justify-center p-2 rounded-xl border-2 border-dashed border-slate-200 text-center text-xs text-slate-400">
                  {TOO_MANY_PAGES_MESSAGE}
                </div>
              )
            }
          />
          {createButton}
        </div>
      )}
      {limitNotice && <p className="text-xs text-amber-700">{TOO_MANY_PAGES_MESSAGE}</p>}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
