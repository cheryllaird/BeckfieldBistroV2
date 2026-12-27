import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecipeDetailPage } from './index';
import { useStore } from '../../store';
import { makeIngredient, makeRecipe } from '../../test/factories';

vi.mock('../../lib/firestore');
vi.mock('../../lib/idbStorage');

const initialState = useStore.getState();

function renderPage(recipeId = 'r1') {
  return render(
    <MemoryRouter initialEntries={[`/recipes/${recipeId}`]}>
      <Routes>
        <Route path="/recipes/:id" element={<RecipeDetailPage />} />
        <Route path="/recipes/:id/edit" element={<p>Edit page</p>} />
        <Route path="/recipes" element={<p>Library page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useStore.setState(initialState, true);
});

describe('RecipeDetailPage', () => {
  it('shows a not-found message for an unknown recipe', () => {
    renderPage('missing');
    expect(screen.getByText('Recipe not found.')).toBeInTheDocument();
  });

  it('scales ingredient quantities with the servings adjuster', async () => {
    useStore.setState({
      recipes: [
        makeRecipe({
          id: 'r1',
          servings: 2,
          ingredients: [makeIngredient({ name: 'flour', quantity: 100, unit: 'g' })],
        }),
      ],
    });
    renderPage();
    const row = () => screen.getByText('flour').closest('li') as HTMLElement;
    expect(within(row()).getByText(/100\s+g/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Increase servings' }));
    expect(within(row()).getByText(/150\s+g/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Decrease servings' }));
    await userEvent.click(screen.getByRole('button', { name: 'Decrease servings' }));
    await userEvent.click(screen.getByRole('button', { name: 'Decrease servings' }));
    // Never drops below one serving.
    expect(within(row()).getByText(/50\s+g/)).toBeInTheDocument();
  });

  it('opens the next recipe at its own servings when going straight from one to another', async () => {
    const flour = [makeIngredient({ name: 'flour', quantity: 100, unit: 'g' })];
    useStore.setState({
      recipes: [makeRecipe({ id: 'r1', servings: 8, ingredients: flour }), makeRecipe({ id: 'r2', servings: 2, ingredients: flour })],
    });
    render(
      <MemoryRouter initialEntries={['/recipes/r1']}>
        <Link to="/recipes/r2">Next</Link>
        <Routes><Route path="/recipes/:id" element={<RecipeDetailPage />} /></Routes>
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('link', { name: 'Next' }));
    expect(within(screen.getByText('flour').closest('li') as HTMLElement).getByText(/100\s+g/)).toBeInTheDocument();
  });

  it('shows ingredient section titles when the recipe has sections', () => {
    useStore.setState({
      recipes: [
        makeRecipe({
          id: 'r1',
          ingredientSections: [
            { title: 'For the sauce', ingredients: [makeIngredient({ name: 'tomatoes' })] },
            { title: 'For the pasta', ingredients: [makeIngredient({ name: 'spaghetti' })] },
          ],
        }),
      ],
    });
    renderPage();
    expect(screen.getByText('For the sauce')).toBeInTheDocument();
    expect(screen.getByText('For the pasta')).toBeInTheDocument();
    expect(screen.getByText('tomatoes')).toBeInTheDocument();
    expect(screen.getByText('spaghetti')).toBeInTheDocument();
  });

  it('switches to the numbered method steps', async () => {
    useStore.setState({ recipes: [makeRecipe({ id: 'r1', steps: ['Boil water.', 'Add pasta.'] })] });
    renderPage();
    expect(screen.queryByText('Boil water.')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'method' }));
    const steps = screen.getAllByRole('listitem');
    expect(steps).toHaveLength(2);
    expect(within(steps[0]).getByText('1')).toBeInTheDocument();
    expect(within(steps[1]).getByText('Add pasta.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Increase servings' })).not.toBeInTheDocument();
  });

  it('shows the title, and links the source when the recipe has a URL', () => {
    useStore.setState({
      recipes: [makeRecipe({ id: 'r1', title: 'Lasagne', source: '', sourceUrl: 'https://www.example.com/lasagne' })],
    });
    renderPage();
    expect(screen.getByRole('heading', { name: 'Lasagne' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'example.com' })).toHaveAttribute(
      'href',
      'https://www.example.com/lasagne',
    );
  });

  it('opens the options menu and closes it on an outside click', async () => {
    useStore.setState({ recipes: [makeRecipe({ id: 'r1' })] });
    renderPage();
    expect(screen.queryByRole('button', { name: /Edit recipe/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'More options' }));
    expect(screen.getByRole('button', { name: /Edit recipe/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Share recipe/ })).toBeInTheDocument();
    // Only offered when the recipe was scanned from a photo.
    expect(screen.queryByRole('button', { name: /View original image/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('heading', { name: 'Test Recipe' }));
    expect(screen.queryByRole('button', { name: /Edit recipe/ })).not.toBeInTheDocument();
  });

  it('navigates to the editor from the options menu', async () => {
    useStore.setState({ recipes: [makeRecipe({ id: 'r1' })] });
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'More options' }));
    await userEvent.click(screen.getByRole('button', { name: /Edit recipe/ }));
    expect(screen.getByText('Edit page')).toBeInTheDocument();
  });

  it('opens the original image from the options menu', async () => {
    useStore.setState({
      recipes: [makeRecipe({ id: 'r1', originalImage: 'data:image/png;base64,AAAA' })],
    });
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'More options' }));
    await userEvent.click(screen.getByRole('button', { name: /View original image/ }));
    expect(screen.getByText('Original image')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit recipe/ })).not.toBeInTheDocument();
    // A single photo: no page count or page buttons, as before.
    expect(screen.queryByText(/Page 1 of/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument();
  });

  describe('a multi-page photo import (ADR 0026)', () => {
    const openOriginal = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'More options' }));
      await userEvent.click(screen.getByRole('button', { name: /View original image/ }));
    };
    const shown = () => screen.getByRole('img', { name: /Original image, page/ }).getAttribute('src');
    const signedInWith = (recipePages: Record<string, (string | null)[]>) =>
      useStore.setState({
        user: { uid: 'u1', name: 'Cook', email: '' },
        isAuthenticated: true,
        bistroMigrated: true,
        recipes: [makeRecipe({ id: 'r1', originalImage: 'page-1', pageCount: 3 })],
        recipePages,
      });

    it('shows "Page 1 of 3" and steps through every page by button and arrow key', async () => {
      signedInWith({ r1: ['page-2', 'page-3'] });
      renderPage();
      await openOriginal();

      expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
      expect(shown()).toBe('page-1');
      expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

      await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
      expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();
      expect(shown()).toBe('page-2');

      await userEvent.keyboard('{ArrowRight}');
      expect(shown()).toBe('page-3');
      expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();

      await userEvent.keyboard('{ArrowLeft}');
      expect(shown()).toBe('page-2');
    });

    it("says when a page isn't on this device while offline", async () => {
      const firestore = await import('../../lib/firestore');
      vi.mocked(firestore.loadRecipePages).mockResolvedValue([null, 'page-3']); // still offline
      signedInWith({ r1: [null, 'page-3'] });
      renderPage();
      await openOriginal();
      await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
      expect(screen.getByText(/isn't on this device yet/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
      expect(shown()).toBe('page-3');
      vi.mocked(firestore.loadRecipePages).mockReset();
    });

    it('fetches the other pages when the recipe opens', async () => {
      const firestore = await import('../../lib/firestore');
      vi.mocked(firestore.loadRecipePages).mockClear();
      signedInWith({});
      renderPage();
      expect(firestore.loadRecipePages).toHaveBeenCalledWith('u1', 'r1', 3);
    });
  });

  it('deletes the recipe only after confirmation', async () => {
    const deleteRecipe = vi.fn();
    useStore.setState({ recipes: [makeRecipe({ id: 'r1', title: 'Lasagne' })], deleteRecipe });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'More options' }));
    await userEvent.click(screen.getByRole('button', { name: /Delete recipe/ }));
    expect(confirmSpy).toHaveBeenCalledWith('Delete "Lasagne"? This cannot be undone.');
    expect(deleteRecipe).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Delete recipe/ })).not.toBeInTheDocument();

    confirmSpy.mockReturnValueOnce(true);
    await userEvent.click(screen.getByRole('button', { name: 'More options' }));
    await userEvent.click(screen.getByRole('button', { name: /Delete recipe/ }));
    expect(deleteRecipe).toHaveBeenCalledWith('r1');
    expect(screen.getByText('Library page')).toBeInTheDocument();
    confirmSpy.mockRestore();
  });

  it('floats Plan this meal above the bottom nav, where the Library puts Add recipe', async () => {
    useStore.setState({ recipes: [makeRecipe({ id: 'r1' })] });
    renderPage();
    const bar = screen.getByTestId('floating-actions');
    await userEvent.click(within(bar).getByRole('button', { name: 'Plan this meal' }));
    // The pill steps aside while the plan dialog is open.
    expect(screen.queryByTestId('floating-actions')).not.toBeInTheDocument();
  });
});
