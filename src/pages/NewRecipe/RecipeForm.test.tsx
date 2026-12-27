import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RecipeForm } from './RecipeForm';

vi.mock('../../lib/recipeExtraction', () => ({
  resizeImage: vi.fn(async (src: string) => `${src}#resized`),
}));
vi.mock('../../components/CameraCapture', () => ({
  CameraCapture: ({ onCapture }: { onCapture: (d: string) => void }) => (
    <button type="button" onClick={() => onCapture('data:image/png;base64,cam')}>Fake capture</button>
  ),
}));
vi.mock('../../components/ImageCropper', () => ({
  ImageCropper: ({ src, onConfirm }: { src: string; onConfirm: (d: string) => void }) => (
    <button type="button" onClick={() => onConfirm(`${src}#cropped`)}>Fake crop</button>
  ),
}));

function renderForm(initial = {}) {
  const onSave = vi.fn();
  render(<RecipeForm initial={{ title: 'Soup', ...initial }} knownSources={[]} onSave={onSave} onCancel={vi.fn()} />);
  return { onSave, user: userEvent.setup() };
}

describe('RecipeForm cover image', () => {
  it('saves a pasted image URL as the cover', async () => {
    const { onSave, user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Add cover photo / URL' }));
    await user.click(screen.getByRole('button', { name: 'URL' }));
    await user.type(screen.getByPlaceholderText('Paste an image URL…'), 'https://img.example.com/a.jpg');
    expect(screen.getByAltText('Cover preview')).toHaveAttribute('src', 'https://img.example.com/a.jpg');

    await user.click(screen.getByRole('button', { name: 'Clear URL' }));
    expect(screen.queryByAltText('Cover preview')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Paste an image URL…')).toHaveFocus();

    await user.type(screen.getByPlaceholderText('Paste an image URL…'), 'https://img.example.com/b.jpg');
    await user.click(screen.getByRole('button', { name: 'Save recipe' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ coverImage: 'https://img.example.com/b.jpg' }));
  });

  it("notes when a photo import's cover, the page itself, has been replaced (ADR 0028)", async () => {
    const photoImport = { coverImage: 'data:image/jpeg;base64,page', originalImage: 'data:image/jpeg;base64,orig' };
    const kept = renderForm(photoImport);
    await kept.user.click(screen.getByRole('button', { name: 'Save recipe' }));
    expect(kept.onSave.mock.calls[0][0].coverReplaced).toBeUndefined();
    cleanup();

    const { onSave, user } = renderForm(photoImport);
    await user.click(screen.getByRole('button', { name: 'Replace photo / URL' }));
    await user.click(screen.getByRole('button', { name: /take photo/i }));
    await user.click(screen.getByRole('button', { name: 'Fake capture' }));
    await user.click(screen.getByRole('button', { name: 'Fake crop' }));
    await waitFor(() => expect(screen.getByAltText('Cover preview')).toHaveAttribute('src', expect.stringContaining('cam')));
    await user.click(screen.getByRole('button', { name: 'Save recipe' }));
    expect(onSave.mock.calls[0][0].coverReplaced).toBe(true);
    cleanup();

    // A later edit that leaves the cover alone keeps it.
    const later = renderForm({ ...photoImport, coverImage: 'data:image/png;base64,dish', coverReplaced: true });
    await later.user.click(screen.getByRole('button', { name: 'Save recipe' }));
    expect(later.onSave.mock.calls[0][0].coverReplaced).toBe(true);
  });

  it('closes the URL entry with Done and can cancel the choices', async () => {
    const { user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Add cover photo / URL' }));
    // The icon-only cancel sits beside the two choices; the form's own Cancel comes last.
    await user.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(screen.queryByRole('button', { name: /take photo/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add cover photo / URL' }));
    await user.click(screen.getByRole('button', { name: 'URL' }));
    await user.click(screen.getByRole('button', { name: 'Done entering URL' }));
    expect(screen.queryByPlaceholderText('Paste an image URL…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add cover photo / URL' })).toBeInTheDocument();
  });

  it('takes, crops and resizes a photo as the cover', async () => {
    const { onSave, user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Add cover photo / URL' }));
    await user.click(screen.getByRole('button', { name: /take photo/i }));
    await user.click(screen.getByRole('button', { name: 'Fake capture' }));
    await user.click(screen.getByRole('button', { name: 'Fake crop' }));

    const resized = 'data:image/png;base64,cam#cropped#resized';
    expect(await screen.findByAltText('Cover preview')).toHaveAttribute('src', resized);
    expect(screen.getByRole('button', { name: 'Replace photo / URL' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save recipe' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ coverImage: resized }));
  });

  it('picks, crops and resizes a gallery photo as the cover', async () => {
    const { onSave, user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Add cover photo / URL' }));
    const photo = new File(['dish'], 'dish.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Gallery'), photo);
    await user.click(await screen.findByRole('button', { name: 'Fake crop' }));

    const resized = 'data:image/png;base64,ZGlzaA==#cropped#resized';
    expect(await screen.findByAltText('Cover preview')).toHaveAttribute('src', resized);
    await user.click(screen.getByRole('button', { name: 'Save recipe' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ coverImage: resized }));
  });

  it('offers camera, gallery and URL, like a photo import', async () => {
    const { user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Add cover photo / URL' }));
    expect(screen.getByRole('button', { name: 'Take photo' })).toBeInTheDocument();
    expect(screen.getByLabelText('Gallery')).toHaveAttribute('accept', 'image/*');
    expect(screen.getByRole('button', { name: 'URL' })).toBeInTheDocument();
  });

  it('removing the cover opens the URL entry and saves no cover', async () => {
    const { onSave, user } = renderForm({ coverImage: 'https://img.example.com/old.jpg' });
    expect(screen.getByAltText('Cover preview')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove cover image' }));
    expect(screen.queryByAltText('Cover preview')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Paste an image URL…')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save recipe' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ coverImage: undefined }));
  });

  it('shows a placeholder when the cover fails to load', async () => {
    renderForm({ coverImage: 'https://img.example.com/broken.jpg' });
    const img = screen.getByAltText('Cover preview');
    img.dispatchEvent(new Event('error'));
    expect(await screen.findByRole('button', { name: 'Remove cover image' })).toBeInTheDocument();
    expect(screen.queryByAltText('Cover preview')).not.toBeInTheDocument();
  });
});

describe('RecipeForm ingredients and method', () => {
  it('saves typed ingredients, dropping blank rows and filling originalText', async () => {
    const { onSave, user } = renderForm();
    await user.type(screen.getByPlaceholderText('Ingredient'), 'flour');
    await user.type(screen.getByPlaceholderText('Qty'), '200');
    await user.type(screen.getByPlaceholderText('Unit'), 'g');
    await user.click(screen.getByRole('button', { name: /add ingredient/i }));
    expect(screen.getAllByPlaceholderText('Ingredient')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Save recipe' }));
    const flour = { name: 'flour', quantity: 200, unit: 'g', originalText: '200g flour' };
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      ingredientSections: [{ title: '', ingredients: [flour] }],
      ingredients: [flour],
    }));
  });

  it('adds, names and removes ingredient sections and rows', async () => {
    const { onSave, user } = renderForm({
      ingredients: [
        { name: 'salt', quantity: 1, unit: 'tsp', originalText: '1 tsp salt' },
        { name: 'pepper', quantity: 0, unit: '', originalText: 'pepper' },
      ],
    });
    expect(screen.queryByRole('button', { name: 'Remove section' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Remove ingredient' })[1]);
    expect(screen.getAllByPlaceholderText('Ingredient')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: /add section/i }));
    const titles = screen.getAllByPlaceholderText('Section name, e.g. For the dressing');
    expect(titles).toHaveLength(2);
    await user.type(titles[1], 'Dressing');
    await user.type(screen.getAllByPlaceholderText('Ingredient')[1], 'oil');

    await user.click(screen.getByRole('button', { name: /add section/i }));
    expect(screen.getAllByRole('button', { name: 'Remove section' })).toHaveLength(3);
    await user.click(screen.getAllByRole('button', { name: 'Remove section' })[2]);

    await user.click(screen.getByRole('button', { name: 'Save recipe' }));
    const salt = { name: 'salt', quantity: 1, unit: 'tsp', originalText: '1 tsp salt' };
    const oil = { name: 'oil', quantity: 0, unit: '', originalText: '0 oil' };
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      ingredientSections: [
        { title: '', ingredients: [salt] },
        { title: 'Dressing', ingredients: [oil] },
      ],
      ingredients: [salt, oil],
    }));
  });

  it('starts from existing sections and drops empty ones on save', async () => {
    const egg = { name: 'egg', quantity: 2, unit: '', originalText: '2 eggs' };
    const { onSave, user } = renderForm({
      ingredientSections: [{ title: 'Base', ingredients: [egg] }, { title: 'Empty', ingredients: [] }],
    });
    expect(screen.getByDisplayValue('Base')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save recipe' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      ingredientSections: [{ title: 'Base', ingredients: [egg] }],
    }));
  });

  it('adds, edits and removes method steps, dropping blank ones', async () => {
    const { onSave, user } = renderForm({ steps: ['Boil water', 'Add pasta'] });
    expect(screen.getByPlaceholderText('Step 1')).toHaveValue('Boil water');
    await user.click(screen.getAllByRole('button', { name: 'Remove step' })[0]);
    expect(screen.getByPlaceholderText('Step 1')).toHaveValue('Add pasta');

    await user.click(screen.getByRole('button', { name: /add step/i }));
    await user.type(screen.getByPlaceholderText('Step 2'), 'Drain');
    await user.click(screen.getByRole('button', { name: /add step/i }));

    await user.click(screen.getByRole('button', { name: 'Save recipe' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ steps: ['Add pasta', 'Drain'] }));
  });
});

describe('RecipeForm actions', () => {
  it('floats Cancel and Save above the bottom nav, with a save error just above them', () => {
    render(
      <RecipeForm initial={{ title: 'Soup' }} knownSources={[]} onSave={vi.fn()} onCancel={vi.fn()} saveError="Recipe not saved." />,
    );
    const bar = screen.getByTestId('floating-actions');
    expect(within(bar).getByRole('button', { name: 'Save recipe' })).toBeInTheDocument();
    expect(within(bar).getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
    expect(within(bar).getByRole('alert')).toHaveTextContent('Recipe not saved.');
  });
});
