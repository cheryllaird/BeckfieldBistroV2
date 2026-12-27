import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGAL } from '../lib/legal';
import { getPendingSave, setPendingSave } from '../lib/pendingSave';
import { fetchPublicRecipe, type PublicRecipeResult } from '../lib/publicRecipe';
import { useStore } from '../store';
import type { Bistro } from '../types';
import { PendingRecipeSave } from './PendingRecipeSave';

vi.mock('../lib/firestore');
vi.mock('../lib/idbStorage');
vi.mock('../lib/publicRecipe');

const initialState = useStore.getState();
const recipe = { title: 'Soup', source: 'BBC', servings: 4, prepTime: '', totalTime: '', ingredients: [], steps: ['Simmer.'] };
const bistro = (id: string, name: string) => ({ id, name, ownerUid: id, memberUids: [id], members: {}, createdAt: '' }) as Bistro;

const Recipe = () => <p>Recipe {useParams().id}</p>;
const open = () =>
  render(
    <MemoryRouter initialEntries={['/recipes']}>
      <PendingRecipeSave />
      <Routes>
        <Route path="/recipes" element={<Link to="/recipes/new">Add recipe</Link>} />
        <Route path="/recipes/new" element={<input aria-label="Title" />} />
        <Route path="/recipes/:id" element={<Recipe />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  useStore.setState(initialState, true);
  useStore.setState({
    user: { uid: 'u1', name: 'Cook', email: '' },
    isAuthenticated: true,
    bistroMigrated: true,
    termsAcceptedVersion: LEGAL.termsVersion,
    bistros: { u1: bistro('u1', "Cook's Bistro") },
  });
  vi.mocked(fetchPublicRecipe).mockResolvedValue({ status: 'ok', recipe });
});

describe('PendingRecipeSave', () => {
  it('does nothing when no recipe was saved from a link', () => {
    open();
    expect(fetchPublicRecipe).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('adds the recipe once, says where, and opens it', async () => {
    setPendingSave({ token: 'tok', title: 'Soup' });
    open();
    expect(await screen.findByText(/was added to/)).toHaveTextContent("Soup was added to Cook's Bistro.");
    const { recipes } = useStore.getState();
    expect(recipes).toHaveLength(1);
    // The page opens just after the message shows, so wait for it.
    expect(await screen.findByText(`Recipe ${recipes[0].id}`)).toBeInTheDocument();
    expect(getPendingSave()).toBeNull();
  });

  it('waits for the Terms and for the default bistro to open', async () => {
    setPendingSave({ token: 'tok', title: 'Soup' });
    useStore.setState({ termsAcceptedVersion: undefined, defaultBistroId: 'b2' });
    open();
    expect(fetchPublicRecipe).not.toHaveBeenCalled();
    act(() => { useStore.setState({ termsAcceptedVersion: LEGAL.termsVersion }); });
    expect(fetchPublicRecipe).not.toHaveBeenCalled();
    act(() => { useStore.setState({ activeBistroId: 'b2', bistros: { b2: bistro('b2', 'Shared Kitchen') } }); });
    expect(await screen.findByText(/was added to/)).toHaveTextContent('Shared Kitchen');
  });

  it('keeps the recipe for another try when the network fails', async () => {
    setPendingSave({ token: 'tok', title: 'Soup' });
    vi.mocked(fetchPublicRecipe).mockResolvedValueOnce({ status: 'offline' });
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/was added to/)).toBeInTheDocument();
  });

  it('leaves a recipe being typed alone when the save finishes, and offers to view the new one', async () => {
    setPendingSave({ token: 'tok', title: 'Soup' });
    let finish!: (r: PublicRecipeResult) => void;
    vi.mocked(fetchPublicRecipe).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    open();
    await userEvent.click(screen.getByRole('link', { name: 'Add recipe' }));
    await userEvent.type(screen.getByLabelText('Title'), 'Half-typed');
    await act(async () => finish({ status: 'ok', recipe }));
    expect(await screen.findByText(/was added to/)).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveValue('Half-typed');

    await userEvent.click(screen.getByRole('button', { name: 'View' }));
    expect(screen.getByText(`Recipe ${useStore.getState().recipes[0].id}`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View' })).not.toBeInTheDocument();
  });

  it('says so when the link has been stopped, and forgets it', async () => {
    setPendingSave({ token: 'tok', title: 'Soup' });
    vi.mocked(fetchPublicRecipe).mockResolvedValueOnce({ status: 'not-found' });
    open();
    expect(await screen.findByText(/no longer being shared/)).toBeInTheDocument();
    expect(getPendingSave()).toBeNull();
    expect(useStore.getState().recipes).toEqual([]);
  });

  it('forgets an unfinished save after a day', () => {
    setPendingSave({ token: 'tok', title: 'Soup' }, Date.now() - 25 * 60 * 60 * 1000);
    expect(getPendingSave()).toBeNull();
  });
});
