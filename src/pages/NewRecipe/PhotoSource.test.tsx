import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PhotoSource } from './PhotoSource';

// The real cropper needs a canvas; this one confirms the photo as picked, or
// as `cropTo` when a test sets it (a re-crop that changed the photo).
let cropTo: string | null = null;
vi.mock('../../components/ImageCropper', () => ({
  ImageCropper: ({ src, onConfirm, onCancel, confirmLabel, choice }: {
    src: string;
    onConfirm: (s: string) => void;
    onCancel: () => void;
    confirmLabel?: string;
    choice?: { hint?: string; primary: { label: string }; secondary?: { label: string; onConfirm: (s: string) => void } };
  }) => (
    <div>
      {choice ? (
        <>
          <p>{choice.hint}</p>
          <button onClick={() => onConfirm(src)}>{choice.primary.label}</button>
          {choice.secondary && <button onClick={() => choice.secondary?.onConfirm(src)}>{choice.secondary.label}</button>}
        </>
      ) : (
        <button onClick={() => onConfirm(cropTo ?? src)}>{confirmLabel}</button>
      )}
      <button onClick={onCancel}>Cancel crop</button>
    </div>
  ),
}));

// The real camera needs getUserMedia; this one takes a numbered shot per open.
let shots = 0;
vi.mock('../../components/CameraCapture', () => ({
  CameraCapture: ({ onCapture, onCancel }: { onCapture: (s: string) => void; onCancel: () => void }) => (
    <div>
      <button onClick={() => onCapture(dataUrlOf(`shot${++shots}`))}>Snap</button>
      <button onClick={onCancel}>Close camera</button>
    </div>
  ),
}));

const onExtract = vi.fn();
const onPageAdded = vi.fn();
const onPagesChanged = vi.fn();

function renderSource(props: Partial<Parameters<typeof PhotoSource>[0]> = {}) {
  return render(
    <PhotoSource
      isOnline
      isExtracting={false}
      stage="preparing"
      error=""
      onPageAdded={onPageAdded}
      onPagesChanged={onPagesChanged}
      onExtract={onExtract}
      {...props}
    />,
  );
}

const photo = (name: string) => new File([name], `${name}.jpg`, { type: 'image/jpeg' });
const dataUrlOf = (name: string) => `data:image/jpeg;base64,${btoa(name)}`;
const galleryInput = (container: HTMLElement) => container.querySelector('input[type="file"]') as HTMLInputElement;

/**
 * Picks several photos together from the gallery and confirms each crop, then
 * goes to the page list: the last one is kept with Add next page (the user then
 * closes the reopened picker), or Review pages at the limit.
 */
async function addPages(user: ReturnType<typeof userEvent.setup>, container: HTMLElement, names: string[]) {
  await user.upload(galleryInput(container), names.map(photo));
  const count = Math.min(names.length, 4);
  for (let i = 0; i < count - 1; i++) {
    await user.click(await screen.findByRole('button', { name: `Add page ${i + 1}` }));
  }
  await user.click(await screen.findByRole('button', { name: count < 4 ? 'Add next page' : 'Review pages' }));
}

beforeEach(() => {
  shots = 0;
  cropTo = null;
  onExtract.mockReset();
  onPageAdded.mockReset();
  onPagesChanged.mockReset();
});

describe('PhotoSource: one photo (the usual case)', () => {
  it('makes the recipe straight from the cropper, with no extra screen', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), [photo('one')]);

    expect(await screen.findByText(/they’ll make one recipe/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create recipe' }));
    expect(onExtract).toHaveBeenCalledWith([dataUrlOf('one')]);
    expect(onPageAdded).toHaveBeenCalledTimes(1);
  });

  it('the empty state does not mention the page limit', () => {
    renderSource();
    expect(screen.getByText('Add a recipe photo')).toBeInTheDocument();
    expect(screen.queryByText(/up to 4/i)).not.toBeInTheDocument();
  });

  it('"Add next page" on a camera photo opens the camera again, with no source picker in between', async () => {
    const user = userEvent.setup();
    renderSource();
    await user.click(screen.getByRole('button', { name: /take photo/i }));
    await user.click(screen.getByRole('button', { name: 'Snap' }));
    await user.click(await screen.findByRole('button', { name: 'Add next page' }));

    await user.click(await screen.findByRole('button', { name: 'Snap' })); // camera is straight back
    expect(screen.getByText('Page 2 of this recipe')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create recipe from 2 pages' }));
    expect(onExtract).toHaveBeenCalledWith(['shot1', 'shot2'].map(dataUrlOf));
  });

  it('"Add next page" on a gallery photo reopens the gallery', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    const opened = vi.spyOn(HTMLInputElement.prototype, 'click');
    await user.upload(galleryInput(container), [photo('one')]);
    opened.mockClear();
    await user.click(await screen.findByRole('button', { name: 'Add next page' }));
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened.mock.contexts[0]).toMatchObject({ type: 'file' });
    opened.mockRestore();
  });

  it('dismissing the picker reopened by "Add next page" leaves the photo shown large, with Create recipe and quiet add controls', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), [photo('one')]);
    await user.click(await screen.findByRole('button', { name: 'Add next page' }));

    expect(onExtract).not.toHaveBeenCalled();
    expect(screen.getByAltText('Recipe photo')).toHaveAttribute('src', dataUrlOf('one'));
    expect(screen.queryByRole('list', { name: 'Recipe pages' })).not.toBeInTheDocument();
    expect(screen.getByText(/make one recipe from them/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create recipe' }));
    expect(onExtract).toHaveBeenCalledWith([dataUrlOf('one')]);
  });

  it('the next page can make the recipe straight from the cropper too', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), [photo('one')]);
    await user.click(await screen.findByRole('button', { name: 'Add next page' }));
    await user.upload(galleryInput(container), [photo('two')]);

    expect(await screen.findByText('Page 2 of this recipe')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create recipe from 2 pages' }));
    expect(onExtract).toHaveBeenCalledWith(['one', 'two'].map(dataUrlOf));
  });

  it('removing the only photo goes back to the empty state', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), [photo('one')]);
    await user.click(await screen.findByRole('button', { name: 'Add next page' }));
    await user.click(screen.getByRole('button', { name: 'Remove photo' }));
    expect(screen.getByText('Add a recipe photo')).toBeInTheDocument();
  });

  it('a cancelled crop adds no page', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), [photo('one')]);
    await user.click(await screen.findByRole('button', { name: 'Cancel crop' }));

    expect(screen.getByText('Add a recipe photo')).toBeInTheDocument();
    expect(onPageAdded).not.toHaveBeenCalled();
  });
});

describe('PhotoSource: several pages', () => {
  it('photos picked together are added one by one, and the last can make the recipe from all of them', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), ['one', 'two', 'three'].map(photo));
    expect(await screen.findByRole('button', { name: 'Add page 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create recipe/i })).not.toBeInTheDocument();
    for (const n of [1, 2]) await user.click(await screen.findByRole('button', { name: `Add page ${n}` }));
    await user.click(await screen.findByRole('button', { name: 'Create recipe from 3 pages' }));
    expect(onExtract).toHaveBeenCalledWith(['one', 'two', 'three'].map(dataUrlOf));
  });

  it('photos picked together show as numbered pages of one recipe', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['one', 'two', 'three']);

    const thumbs = within(screen.getByRole('list', { name: 'Recipe pages' })).getAllByRole('img');
    expect(thumbs.map((t) => t.getAttribute('alt'))).toEqual(['Page 1', 'Page 2', 'Page 3']);
    expect(screen.getByText('3 pages · 1 recipe')).toBeInTheDocument();
    expect(onPageAdded).toHaveBeenCalledTimes(3);

    await user.click(screen.getByRole('button', { name: 'Create recipe from 3 pages' }));
    expect(onExtract).toHaveBeenCalledWith(['one', 'two', 'three'].map(dataUrlOf));
  });

  it('removes a page and renumbers the rest', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['one', 'two', 'three']);

    await user.click(screen.getByRole('button', { name: 'Remove page 2' }));
    expect(screen.getAllByRole('img').map((t) => t.getAttribute('alt'))).toEqual(['Page 1', 'Page 2']);
    await user.click(screen.getByRole('button', { name: 'Create recipe from 2 pages' }));
    expect(onExtract).toHaveBeenCalledWith(['one', 'three'].map(dataUrlOf));
  });

  it('at the 4th page the cropper offers Review pages instead of Add next page', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), ['a', 'b', 'c', 'd'].map(photo));
    for (const n of [1, 2, 3]) await user.click(await screen.findByRole('button', { name: `Add page ${n}` }));
    expect(await screen.findByRole('button', { name: 'Create recipe from 4 pages' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add next page' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Review pages' }));
    expect(screen.getByText('4 pages · 1 recipe')).toBeInTheDocument();
  });

  it('refuses a 5th page with "Up to 4 pages"', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['a', 'b', 'c', 'd', 'e']);

    expect(screen.getAllByRole('img')).toHaveLength(4);
    expect(screen.getAllByText('Up to 4 pages').length).toBeGreaterThan(0);
    expect(screen.queryByRole('group', { name: 'Add next page' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create recipe from 4 pages' }));
    expect(onExtract.mock.calls[0][0]).toHaveLength(4);
  });

  it('shows the extraction error and clears it when the pages change', async () => {
    const user = userEvent.setup();
    const { container, rerender } = renderSource();
    await addPages(user, container, ['one', 'two']);
    onPagesChanged.mockClear();
    rerender(
      <PhotoSource isOnline isExtracting={false} stage="preparing" error="Too much to send at once; remove a page"
        onPageAdded={onPageAdded} onPagesChanged={onPagesChanged} onExtract={onExtract} />,
    );
    expect(screen.getByText('Too much to send at once; remove a page')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove page 2' }));
    await waitFor(() => expect(onPagesChanged).toHaveBeenCalled());
  });
});

describe('PhotoSource: reordering and cropping pages', () => {
  const pageSrcs = () =>
    within(screen.getByRole('list', { name: 'Recipe pages' }))
      .getAllByRole('img')
      .map((t) => t.getAttribute('src'));

  it('moving a page changes its number and the order sent to be read', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['one', 'two', 'three']);
    onPagesChanged.mockClear();

    await user.click(screen.getByRole('button', { name: 'Move page 3 earlier' }));
    expect(pageSrcs()).toEqual(['one', 'three', 'two'].map(dataUrlOf));
    expect(screen.getByAltText('Page 2')).toHaveAttribute('src', dataUrlOf('three'));
    expect(onPagesChanged).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Move page 1 later' }));
    expect(pageSrcs()).toEqual(['three', 'one', 'two'].map(dataUrlOf));

    await user.click(screen.getByRole('button', { name: 'Create recipe from 3 pages' }));
    expect(onExtract).toHaveBeenCalledWith(['three', 'one', 'two'].map(dataUrlOf));
  });

  it('the first page cannot move earlier and the last cannot move later', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['one', 'two']);
    expect(screen.getByRole('button', { name: 'Move page 1 earlier' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move page 2 later' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move page 1 later' })).toBeEnabled();
  });

  it('pages can be reordered from the keyboard', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['one', 'two']);
    screen.getByRole('button', { name: 'Move page 2 earlier' }).focus();
    await user.keyboard('{Enter}');
    expect(pageSrcs()).toEqual(['two', 'one'].map(dataUrlOf));
  });

  it('cropping a page replaces that page only, in place', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['one', 'two', 'three']);

    await user.click(screen.getByRole('button', { name: 'Crop page 2' }));
    cropTo = dataUrlOf('two-cropped');
    await user.click(screen.getByRole('button', { name: 'Save crop' }));

    expect(pageSrcs()).toEqual(['one', 'two-cropped', 'three'].map(dataUrlOf));
    await user.click(screen.getByRole('button', { name: 'Create recipe from 3 pages' }));
    expect(onExtract).toHaveBeenCalledWith(['one', 'two-cropped', 'three'].map(dataUrlOf));
    expect(onPageAdded).toHaveBeenCalledTimes(3); // a re-crop is not a new page
  });

  it('a cancelled re-crop leaves the page as it was', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['one', 'two']);
    await user.click(screen.getByRole('button', { name: 'Crop page 1' }));
    await user.click(screen.getByRole('button', { name: 'Cancel crop' }));
    expect(pageSrcs()).toEqual(['one', 'two'].map(dataUrlOf));
  });

  it('a single photo can be cropped again before making the recipe', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), [photo('one')]);
    await user.click(await screen.findByRole('button', { name: 'Add next page' }));

    await user.click(screen.getByRole('button', { name: 'Crop photo' }));
    cropTo = dataUrlOf('one-cropped');
    await user.click(screen.getByRole('button', { name: 'Save crop' }));
    expect(screen.getByAltText('Recipe photo')).toHaveAttribute('src', dataUrlOf('one-cropped'));
    await user.click(screen.getByRole('button', { name: 'Create recipe' }));
    expect(onExtract).toHaveBeenCalledWith([dataUrlOf('one-cropped')]);
  });
});

describe('PhotoSource: offline', () => {
  it('says photos need a connection and offers no picker', () => {
    const { container } = renderSource({ isOnline: false });
    expect(screen.getByText(/requires an internet connection/)).toBeInTheDocument();
    expect(galleryInput(container)).toBeNull();
  });
});
