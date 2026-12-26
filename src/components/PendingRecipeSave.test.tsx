import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGAL } from '../lib/legal';
import { getPendingSave, setPendingSave } from '../lib/pendingSave';
import { fetchPublicPages, fetchPublicRecipe } from '../lib/publicRecipe';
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
        <Route path="/recipes" element={<p>Library</p>} />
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
  vi.mocked(fetchPublicPages).mockResolvedValue([]);
});

describe('PendingRecipeSave', () => {
  it('does nothing when no recipe was saved from a link', () => {
    open();
    expect(fetchPublicRecipe).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('adds the recipe once, says where, and opens it', async () => {
    setPendingSave('tok');
    open();
    expect(await screen.findByText(/was added to/)).toHaveTextContent("Soup was added to Cook's Bistro.");
    const { recipes } = useStore.getState();
    expect(recipes).toHaveLength(1);
    expect(screen.getByText(`Recipe ${recipes[0].id}`)).toBeInTheDocument();
    expect(getPendingSave()).toBeNull();
  });

  it('waits for the Terms and for the default bistro to open', async () => {
    setPendingSave('tok');
    useStore.setState({ termsAcceptedVersion: undefined, defaultBistroId: 'b2' });
    open();
    expect(fetchPublicRecipe).not.toHaveBeenCalled();
    act(() => { useStore.setState({ termsAcceptedVersion: LEGAL.termsVersion }); });
    expect(fetchPublicRecipe).not.toHaveBeenCalled();
    act(() => { useStore.setState({ activeBistroId: 'b2', bistros: { b2: bistro('b2', 'Shared Kitchen') } }); });
    expect(await screen.findByText(/was added to/)).toHaveTextContent('Shared Kitchen');
  });

  it('keeps the recipe for another try when the network fails', async () => {
    setPendingSave('tok');
    vi.mocked(fetchPublicRecipe).mockResolvedValueOnce({ status: 'offline' });
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/was added to/)).toBeInTheDocument();
  });

  it('keeps every original page photo, and waits for them all', async () => {
    setPendingSave('tok');
    const photo = { ...recipe, originalImage: 'data:image/png;base64,p1', pageCount: 3 };
    vi.mocked(fetchPublicRecipe).mockResolvedValue({ status: 'ok', recipe: photo });
    vi.mocked(fetchPublicPages).mockResolvedValueOnce(['p2', undefined]).mockResolvedValueOnce(['p2', 'p3']);
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await screen.findByText(/was added to/);
    const { recipes, recipePages } = useStore.getState();
    expect(recipes[0]).toMatchObject({ originalImage: photo.originalImage, pageCount: 3 });
    expect(recipePages[recipes[0].id]).toEqual(['p2', 'p3']);
  });

  it('says so when the link has been stopped, and forgets it', async () => {
    setPendingSave('tok');
    vi.mocked(fetchPublicRecipe).mockResolvedValueOnce({ status: 'not-found' });
    open();
    expect(await screen.findByText(/no longer being shared/)).toBeInTheDocument();
    expect(getPendingSave()).toBeNull();
    expect(useStore.getState().recipes).toEqual([]);
  });

  it('forgets an unfinished save after a day', () => {
    setPendingSave('tok', Date.now() - 25 * 60 * 60 * 1000);
    expect(getPendingSave()).toBeNull();
  });
});
