import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { NewRecipePage } from './index';
import { useStore } from '../../store';
import { RecipeExtractionError } from '../../lib/recipeExtraction';
import { RecipeSaveRefusedError } from '../../lib/recipeSaveErrors';

vi.mock('../../lib/firestore');
vi.mock('../../lib/idbStorage');
const reportError = vi.hoisted(() => vi.fn());
vi.mock('../../lib/errorReporting', () => ({ reportError }));

const extractRecipeFromUrl = vi.fn();
const extractRecipeFromImages = vi.fn();
vi.mock('../../lib/recipeExtraction', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/recipeExtraction')>()),
  extractRecipeFromUrl: (...args: unknown[]) => extractRecipeFromUrl(...args),
  extractRecipeFromImages: (...args: unknown[]) => extractRecipeFromImages(...args),
  resizeImage: async (src: string) => `resized:${src}`,
}));
// The real cropper needs a canvas; this one confirms the photo as picked.
vi.mock('../../components/ImageCropper', () => ({
  ImageCropper: ({ src, onConfirm, confirmLabel, choice }: { src: string; onConfirm: (s: string) => void; confirmLabel?: string; choice?: { primary: { label: string } } }) => (
    <button onClick={() => onConfirm(src)}>{choice?.primary.label ?? confirmLabel}</button>
  ),
}));

const initialState = useStore.getState();
const BLOCKED = "This site doesn't allow automatic imports. Take a screenshot and use Photo, or add it with Manual.";

beforeEach(() => {
  useStore.setState(initialState, true);
  useStore.setState({ hasGeminiApiKey: true });
  extractRecipeFromUrl.mockReset().mockRejectedValue(new RecipeExtractionError(BLOCKED));
  extractRecipeFromImages.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('NewRecipePage extraction errors', () => {
  it('shows a URL error only on the URL tab', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><NewRecipePage /></MemoryRouter>);

    await user.click(screen.getByRole('button', { name: 'URL' }));
    await user.type(screen.getByPlaceholderText(/^https:/), 'https://recipes.example.com/soup');
    await user.click(screen.getByRole('button', { name: 'Create recipe' }));
    expect(await screen.findByText(BLOCKED)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Photo' }));
    expect(screen.getByText('Add a recipe photo')).toBeInTheDocument();
    expect(screen.queryByText(BLOCKED)).not.toBeInTheDocument();

    // Going back to the tab that raised it still shows it.
    await user.click(screen.getByRole('button', { name: 'URL' }));
    expect(screen.getByText(BLOCKED)).toBeInTheDocument();
  });
});

describe('NewRecipePage URL field', () => {
  it('can be cleared, which also clears its error and refocuses the field', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><NewRecipePage /></MemoryRouter>);

    await user.click(screen.getByRole('button', { name: 'URL' }));
    const field = screen.getByPlaceholderText(/^https:/);
    expect(screen.queryByRole('button', { name: 'Clear URL' })).not.toBeInTheDocument();

    await user.type(field, 'https://recipes.example.com/soup');
    await user.click(screen.getByRole('button', { name: 'Create recipe' }));
    expect(await screen.findByText(BLOCKED)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear URL' }));
    expect(field).toHaveValue('');
    expect(field).toHaveFocus();
    expect(screen.queryByText(BLOCKED)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear URL' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create recipe' })).toBeDisabled();
  });
});

describe('NewRecipePage photo pages (#277)', () => {
  it('reads 3 pages with one request, in order, into one draft with page 1 as the cover', async () => {
    extractRecipeFromImages.mockResolvedValue({ title: 'Two-page stew', steps: ['Brown', 'Simmer'], extractionMethod: 'gemini-vision' });
    const user = userEvent.setup();
    const { container } = render(<MemoryRouter><NewRecipePage /></MemoryRouter>);

    const names = ['one', 'two', 'three'];
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, names.map((n) => new File([n], `${n}.jpg`, { type: 'image/jpeg' })));
    for (let i = 0; i < names.length - 1; i++) await user.click(await screen.findByRole('button', { name: `Add page ${i + 1}` }));
    await user.click(await screen.findByRole('button', { name: 'Create recipe from 3 pages' }));

    expect(await screen.findByDisplayValue('Two-page stew')).toBeInTheDocument();
    expect(extractRecipeFromImages).toHaveBeenCalledTimes(1);
    const sent = extractRecipeFromImages.mock.calls[0][0] as string[];
    expect(sent).toEqual(names.map((n) => `data:image/jpeg;base64,${btoa(n)}`));
    expect(screen.getByAltText('Cover preview')).toHaveAttribute('src', `resized:${sent[0]}`);
  });

  it('saves every page with the recipe: page 1 as the original, pages 2 and 3 alongside (#279)', async () => {
    extractRecipeFromImages.mockResolvedValue({ title: 'Three-page pie', steps: ['Bake'], extractionMethod: 'gemini-vision' });
    const addRecipe = vi.fn(async () => {});
    useStore.setState({ addRecipe });
    const user = userEvent.setup();
    const { container } = render(<MemoryRouter><NewRecipePage /></MemoryRouter>);

    const names = ['one', 'two', 'three'];
    const urls = names.map((n) => `data:image/jpeg;base64,${btoa(n)}`);
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, names.map((n) => new File([n], `${n}.jpg`, { type: 'image/jpeg' })));
    for (let i = 0; i < names.length - 1; i++) await user.click(await screen.findByRole('button', { name: `Add page ${i + 1}` }));
    await user.click(await screen.findByRole('button', { name: 'Create recipe from 3 pages' }));
    await user.click(await screen.findByRole('button', { name: 'Save recipe' }));

    expect(addRecipe).toHaveBeenCalledTimes(1);
    const [recipe, extraPages] = addRecipe.mock.calls[0] as unknown as [{ originalImage: string }, string[]];
    expect(recipe.originalImage).toBe(`resized:${urls[0]}`);
    expect(extraPages).toEqual([`resized:${urls[1]}`, `resized:${urls[2]}`]);
  });

  it('a single photo is saved with no extra pages, as before', async () => {
    extractRecipeFromImages.mockResolvedValue({ title: 'One-page soup', steps: ['Stir'] });
    const addRecipe = vi.fn(async () => {});
    useStore.setState({ addRecipe });
    const user = userEvent.setup();
    const { container } = render(<MemoryRouter><NewRecipePage /></MemoryRouter>);

    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, [new File(['one'], 'one.jpg', { type: 'image/jpeg' })]);
    await user.click(await screen.findByRole('button', { name: 'Create recipe' }));
    await user.click(await screen.findByRole('button', { name: 'Save recipe' }));

    const [, extraPages] = addRecipe.mock.calls[0] as unknown as [unknown, string[]];
    expect(extraPages).toEqual([]);
  });
});

it('importing from a URL after a photo leaves no page photo as the cover (ADR 0028)', async () => {
  extractRecipeFromImages.mockResolvedValue({ title: 'From the book', steps: ['Bake'] });
  extractRecipeFromUrl.mockReset().mockResolvedValue({ title: 'From the web', steps: ['Fry'] });
  const addRecipe = vi.fn(async () => {});
  useStore.setState({ addRecipe });
  const user = userEvent.setup();
  const { container } = render(<MemoryRouter><NewRecipePage /></MemoryRouter>);
  await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, new File(['p'], 'p.jpg', { type: 'image/jpeg' }));
  await user.click(await screen.findByRole('button', { name: 'Create recipe' }));
  await screen.findByDisplayValue('From the book');

  await user.click(screen.getByRole('button', { name: 'URL' }));
  await user.type(screen.getByPlaceholderText(/^https:/), 'https://recipes.example.com/soup');
  await user.click(screen.getByRole('button', { name: 'Create recipe' }));
  await screen.findByDisplayValue('From the web');
  await user.click(screen.getByRole('button', { name: 'Save recipe' }));

  expect(addRecipe).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'From the web', coverImage: undefined, originalImage: undefined }),
    undefined,
  );
});

describe('NewRecipePage save after a Firestore crash (ADR 0027)', () => {
  async function saveManualRecipe() {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/recipes/new']}>
        <Routes>
          <Route path="/recipes/new" element={<NewRecipePage />} />
          <Route path="/recipes" element={<p>Library</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: 'Manual' }));
    await user.type(screen.getByPlaceholderText('e.g. Spaghetti Carbonara'), 'Soup');
    await user.click(screen.getByRole('button', { name: 'Save recipe' }));
  }

  beforeEach(() => {
    reportError.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('goes to the library when the recipe was kept to send after the restart', async () => {
    useStore.setState({ addRecipe: vi.fn(async () => { throw new RecipeSaveRefusedError(true); }) });
    await saveManualRecipe();
    expect(await screen.findByText('Library')).toBeInTheDocument();
  });

  it('asks for a restart, and reports it, when the recipe could not be kept', async () => {
    const refused = new RecipeSaveRefusedError(false);
    useStore.setState({ addRecipe: vi.fn(async () => { throw refused; }) });
    await saveManualRecipe();
    expect(await screen.findByText(/the app needs to restart/)).toBeInTheDocument();
    expect(reportError).toHaveBeenCalledWith(refused, 'newRecipe.save');
  });

  it('reports any other save failure, so it shows up in the logs', async () => {
    const err = new Error('boom');
    useStore.setState({ addRecipe: vi.fn(async () => { throw err; }) });
    await saveManualRecipe();
    expect(await screen.findByText('Recipe not saved. Try again in a moment.')).toBeInTheDocument();
    expect(reportError).toHaveBeenCalledWith(err, 'newRecipe.save');
  });

  it('reports only the code of a Firestore error, never its message', async () => {
    const err = Object.assign(new Error('Unsupported field value in field title'), { code: 'invalid-argument' });
    useStore.setState({ addRecipe: vi.fn(async () => { throw err; }) });
    await saveManualRecipe();
    await screen.findByText(/too large to save/);
    const [sent] = reportError.mock.calls[0] as [Error];
    expect(sent.message).toBe('recipe save failed: invalid-argument');
  });
});
