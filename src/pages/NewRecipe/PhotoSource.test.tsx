import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PhotoSource } from './PhotoSource';

// The real cropper needs a canvas; this one confirms the photo as picked.
vi.mock('../../components/ImageCropper', () => ({
  ImageCropper: ({ src, onConfirm, onCancel }: { src: string; onConfirm: (s: string) => void; onCancel: () => void }) => (
    <div>
      <button onClick={() => onConfirm(src)}>Use photo</button>
      <button onClick={onCancel}>Cancel crop</button>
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

async function addPages(user: ReturnType<typeof userEvent.setup>, container: HTMLElement, names: string[]) {
  await user.upload(galleryInput(container), names.map(photo));
  for (let i = 0; i < Math.min(names.length, 4); i++) {
    await user.click(await screen.findByRole('button', { name: 'Use photo' }));
  }
}

beforeEach(() => {
  onExtract.mockReset();
  onPageAdded.mockReset();
  onPagesChanged.mockReset();
});

describe('PhotoSource pages', () => {
  it('shows picked pages as numbered thumbnails and reads them in the order shown', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['one', 'two', 'three']);

    const thumbs = within(screen.getByRole('list', { name: 'Recipe pages' })).getAllByRole('img');
    expect(thumbs.map((t) => t.getAttribute('alt'))).toEqual(['Page 1', 'Page 2', 'Page 3']);
    expect(screen.getByText('3 of 4 pages. Add every page of this recipe, in order.')).toBeInTheDocument();
    expect(onPageAdded).toHaveBeenCalledTimes(3);

    await user.click(screen.getByRole('button', { name: /read 3 pages/i }));
    expect(onExtract).toHaveBeenCalledWith(['one', 'two', 'three'].map(dataUrlOf));
  });

  it('removes a page and renumbers the rest', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['one', 'two', 'three']);

    await user.click(screen.getByRole('button', { name: 'Remove page 2' }));
    expect(screen.getAllByRole('img').map((t) => t.getAttribute('alt'))).toEqual(['Page 1', 'Page 2']);
    await user.click(screen.getByRole('button', { name: /read 2 pages/i }));
    expect(onExtract).toHaveBeenCalledWith(['one', 'three'].map(dataUrlOf));
  });

  it('refuses a 5th page with "Up to 4 pages"', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['a', 'b', 'c', 'd', 'e']);

    expect(screen.getAllByRole('img')).toHaveLength(4);
    expect(screen.getAllByText('Up to 4 pages').length).toBeGreaterThan(0);
    expect(screen.queryByRole('group', { name: 'Add page' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /read 4 pages/i }));
    expect(onExtract.mock.calls[0][0]).toHaveLength(4);
  });

  it('a cancelled crop adds no page', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), [photo('one')]);
    await user.click(await screen.findByRole('button', { name: 'Cancel crop' }));

    expect(screen.getByText('Add a recipe photo')).toBeInTheDocument();
    expect(onPageAdded).not.toHaveBeenCalled();
  });

  it('one page reads as a recipe, and the add-page controls stay available', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await addPages(user, container, ['one']);

    expect(screen.getByRole('group', { name: 'Add page' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Read recipe' }));
    expect(onExtract).toHaveBeenCalledWith([dataUrlOf('one')]);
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

  it('offline: says photos need a connection and offers no picker', () => {
    const { container } = renderSource({ isOnline: false });
    expect(screen.getByText(/requires an internet connection/)).toBeInTheDocument();
    expect(galleryInput(container)).toBeNull();
  });
});
