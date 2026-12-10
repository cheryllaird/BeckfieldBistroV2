import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PhotoSource } from './PhotoSource';

// The real cropper needs a canvas; this one confirms the photo as picked.
vi.mock('../../components/ImageCropper', () => ({
  ImageCropper: ({ src, onConfirm, onCancel, confirmLabel, choice }: {
    src: string;
    onConfirm: (s: string) => void;
    onCancel: () => void;
    confirmLabel?: string;
    choice?: { hint?: string; primary: { label: string }; secondary: { label: string; onConfirm: (s: string) => void } };
  }) => (
    <div>
      {choice ? (
        <>
          <p>{choice.hint}</p>
          <button onClick={() => onConfirm(src)}>{choice.primary.label}</button>
          <button onClick={() => choice.secondary.onConfirm(src)}>{choice.secondary.label}</button>
        </>
      ) : (
        <button onClick={() => onConfirm(src)}>{confirmLabel}</button>
      )}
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

/** Picks several photos together from the gallery and confirms each crop. */
async function addPages(user: ReturnType<typeof userEvent.setup>, container: HTMLElement, names: string[]) {
  await user.upload(galleryInput(container), names.map(photo));
  for (let i = 0; i < Math.min(names.length, 4); i++) {
    await user.click(await screen.findByRole('button', { name: `Add page ${i + 1}` }));
  }
}

beforeEach(() => {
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

  it('"Add next page" keeps the photo and shows it large, with Create recipe and quiet add controls', async () => {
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

  it('the second page is confirmed plainly, then both show as pages of one recipe', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), [photo('one')]);
    await user.click(await screen.findByRole('button', { name: 'Add next page' }));
    await user.upload(galleryInput(container), [photo('two')]);
    await user.click(await screen.findByRole('button', { name: 'Add page 2' }));

    expect(screen.getByText('2 pages · 1 recipe')).toBeInTheDocument();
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
  it('photos picked together skip the choice and show as numbered pages of one recipe', async () => {
    const user = userEvent.setup();
    const { container } = renderSource();
    await user.upload(galleryInput(container), ['one', 'two', 'three'].map(photo));
    expect(await screen.findByRole('button', { name: 'Add page 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create recipe' })).not.toBeInTheDocument();
    for (const n of [1, 2, 3]) await user.click(await screen.findByRole('button', { name: `Add page ${n}` }));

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

describe('PhotoSource: offline', () => {
  it('says photos need a connection and offers no picker', () => {
    const { container } = renderSource({ isOnline: false });
    expect(screen.getByText(/requires an internet connection/)).toBeInTheDocument();
    expect(galleryInput(container)).toBeNull();
  });
});
