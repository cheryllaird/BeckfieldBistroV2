import { LayoutGrid, Plus, Sparkles } from 'lucide-react';
import type { CropChoice } from '../../components/ImageCropper';
import { MAX_PAGES } from '../../lib/recipeExtraction';

export const CREATE_RECIPE = 'Create recipe';
export const ADD_NEXT_PAGE = 'Add next page';

/** "Create recipe" for one page, "Create recipe from N pages" for more: always one recipe. */
export const createLabel = (pageCount: number) =>
  pageCount > 1 ? `${CREATE_RECIPE} from ${pageCount} pages` : CREATE_RECIPE;

/**
 * The cropper's two ways forward for the last photo waiting: make the recipe
 * from every page so far (primary), or go straight on to the next page. At the
 * page limit there is no next page, so the second choice is a look at the pages.
 */
export function pageChoice(
  pageCount: number,
  onAddNext: (croppedDataUrl: string) => void,
  onReview: (croppedDataUrl: string) => void,
): CropChoice {
  return {
    hint:
      pageCount === 1
        ? 'Recipe goes over more than one page? Add the next page – they’ll make one recipe.'
        : `Page ${pageCount} of this recipe`,
    primary: { label: createLabel(pageCount), icon: <Sparkles size={14} /> },
    secondary:
      pageCount < MAX_PAGES
        ? { label: ADD_NEXT_PAGE, icon: <Plus size={14} />, onConfirm: onAddNext }
        : { label: 'Review pages', icon: <LayoutGrid size={14} />, onConfirm: onReview },
  };
}
