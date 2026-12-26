import { useState } from 'react';
import { ScanText } from 'lucide-react';
import { fetchPublicPages } from '../../lib/publicRecipe';
import { ImageViewerModal, type ViewerPage } from '../../components/recipe/ImageViewerModal';

interface Props {
  token: string;
  /** Page 1; later pages are fetched when the viewer opens. */
  firstPage: string;
  pageCount: number;
}

/** Opens the photos a shared recipe was read from, as "View original image" does in the app. */
export function OriginalPhotosButton({ token, firstPage, pageCount }: Props) {
  const [open, setOpen] = useState(false);
  const [rest, setRest] = useState<ViewerPage[]>(() => Array.from({ length: pageCount - 1 }, () => undefined));

  const view = () => {
    setOpen(true);
    // Also retries any page that couldn't be had last time.
    if (rest.some((p) => !p)) {
      fetchPublicPages(token, pageCount).then((pages) =>
        setRest(pages.map((p) => (typeof p === 'string' ? p : null))),
      );
    }
  };

  return (
    <>
      <button
        onClick={view}
        className="absolute top-3 right-3 inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full bg-black/40 hover:bg-black/60 text-white text-xs font-medium transition-colors"
      >
        <ScanText size={14} aria-hidden /> View original image
      </button>
      {open && <ImageViewerModal pages={[firstPage, ...rest]} title="Original image" onClose={() => setOpen(false)} />}
    </>
  );
}
