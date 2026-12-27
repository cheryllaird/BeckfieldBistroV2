import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPendingSave } from '../../lib/pendingSave';
import type { PublicRecipe } from '../../types';

// The page is opened by people without an account, so App must route /r/<token>
// before any sign-in gate and never even load lib/firebase: loading the SDK is
// enough to make a phone contact Google. The mock records whether it was loaded.
const firebase = vi.hoisted(() => ({ loaded: false }));
vi.mock('../../lib/firebase', () => {
  firebase.loaded = true;
  return { auth: {}, db: {}, firebaseConfigured: true, googleProvider: {} };
});
vi.mock('firebase/auth', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  onAuthStateChanged: vi.fn((_auth: unknown, cb: (user: null) => void) => { cb(null); return () => {}; }),
  getRedirectResult: vi.fn(async () => null),
}));
vi.mock('../../lib/firestore');
vi.mock('../../lib/idbStorage');
vi.mock('../../lib/connectivity', () => ({ startConnectivityManager: vi.fn(() => () => {}) }));

const { default: App } = await import('../../App');

const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345';

const recipe: PublicRecipe = {
  title: 'Leek and potato soup',
  source: 'BBC Good Food',
  sourceUrl: 'https://www.bbcgoodfood.com/recipes/leek-potato-soup',
  servings: 4,
  prepTime: '10 mins',
  totalTime: '40 mins',
  ingredients: [{ name: 'leeks', quantity: 3, unit: '', originalText: '3 leeks' }],
  steps: ['Soften the leeks.', 'Simmer with the potatoes.'],
};

function respond(status: number, body: unknown) {
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

function open(path = `/r/${TOKEN}`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

afterEach(() => vi.restoreAllMocks());

describe('public recipe page', () => {
  // First, while no other test has opened the app itself.
  it('makes one plain request to the API and never loads Firebase', async () => {
    respond(200, { recipe });
    open();
    await screen.findByRole('heading', { name: 'Leek and potato soup' });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(`/api/public-recipe?token=${TOKEN}`);
    expect(vi.mocked(fetch).mock.calls[0][1]).toBeUndefined(); // no Authorization header
    expect(firebase.loaded).toBe(false);
  });

  it('shows the shared recipe, signed out, with the badge and source, laid out as in the app', async () => {
    respond(200, { recipe });
    open();

    expect(await screen.findByRole('heading', { name: 'Leek and potato soup' })).toBeInTheDocument();
    expect(screen.getByText('Shared from Beckfield Bistro')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /BBC Good Food/ })).toHaveAttribute('href', recipe.sourceUrl);
    expect(screen.getByText('leeks')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Increase servings' }));
    expect(screen.getByText('5')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'method' }));
    expect(screen.getByText('Simmer with the potatoes.')).toBeInTheDocument();
    // Nothing that needs an account.
    expect(screen.queryByRole('button', { name: /More options|Plan this meal/ })).not.toBeInTheDocument();
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  });

  it('shows a cover from another website without a referrer, and hides it if it fails', async () => {
    respond(200, { recipe: { ...recipe, coverImage: 'https://elsewhere.example/a.jpg' } });
    open();
    await screen.findByRole('heading', { name: 'Leek and potato soup' });

    const img = document.querySelector('article img')!;
    expect(img).toHaveAttribute('src', 'https://elsewhere.example/a.jpg');
    expect(img).toHaveAttribute('referrerpolicy', 'no-referrer');
    fireEvent.error(img);
    expect(document.querySelector('article img')).toBeNull();
  });

  it('takes a visitor who saves it straight to a sign-in page that names the recipe', async () => {
    await import('../../AuthenticatedApp'); // so the wait below isn't for the module to compile
    respond(200, { recipe });
    open();
    const save = await screen.findByRole('button', { name: 'Save this recipe' });
    expect(getPendingSave()).toBeNull(); // opening the link alone saves nothing

    await userEvent.click(save);
    expect(getPendingSave()).toEqual({ token: TOKEN, title: recipe.title });
    // Well inside the 2.2 s the splash would take.
    expect(await screen.findByRole('heading', { name: 'Sign in to save “Leek and potato soup”' })).toBeInTheDocument();
    expect(screen.queryByText('Entering the Bistro...')).not.toBeInTheDocument();

    // Going back drops the save: only another tap on Save asks for it again.
    respond(200, { recipe });
    await userEvent.click(screen.getByRole('link', { name: 'Back to the recipe' }));
    expect(await screen.findByRole('button', { name: 'Save this recipe' })).toBeInTheDocument();
    expect(getPendingSave()).toBeNull();
  });

  it("sends a visitor in another app's browser to their own before signing in", async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone AppleWebKit Mobile/15E148 Instagram 389.0');
    respond(200, { recipe });
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Save this recipe' }));
    expect(screen.getByRole('dialog', { name: 'Open in your browser to save' })).toBeInTheDocument();
    expect(getPendingSave()).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Try signing in here anyway' }));
    expect(getPendingSave()).toEqual({ token: TOKEN, title: recipe.title });
  });

  it('links to the policies and a way to report the recipe', async () => {
    respond(200, { recipe });
    open();
    expect(await screen.findByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: 'Copyright' })).toHaveAttribute('href', '/copyright');
    expect(screen.getByRole('link', { name: 'Report this recipe' })).toHaveAttribute('href', expect.stringMatching(/^mailto:\S+\?subject=Report%20a/));
  });

  it('offers "Add to my bistro" on a device that is signed in', async () => {
    localStorage.setItem('bistro-session-hint', '1');
    respond(200, { recipe });
    open();
    expect(await screen.findByRole('button', { name: 'Add to my bistro' })).toBeInTheDocument();
    expect(screen.queryByText(/Join free or sign in/)).not.toBeInTheDocument();
  });

  it('says the link does not work for an unknown or stopped link', async () => {
    respond(404, { error: 'Not found' });
    open();
    expect(await screen.findByText("This link doesn't work")).toBeInTheDocument();
    // No referral or tracking parameter.
    expect(screen.getByRole('link', { name: 'Join Beckfield Bistro' })).toHaveAttribute('href', '/');
  });

  it('shows an offline message and retries', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    open();
    expect(await screen.findByText(/You're offline/)).toBeInTheDocument();

    respond(200, { recipe });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Leek and potato soup' })).toBeInTheDocument();
  });
});
