import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicRecipe } from '../../types';

// The page is opened by people without an account, so App must route /r/<token>
// before any sign-in gate and nothing may touch Firebase. lib/firebase is
// mocked as configured, with every Firebase entry point App and the store use
// as a spy, so a call would show up here.
const firebaseAuth = vi.hoisted(() => ({
  onAuthStateChanged: vi.fn(() => () => {}),
  getRedirectResult: vi.fn(async () => null),
  signOut: vi.fn(),
}));
vi.mock('firebase/auth', async (importOriginal) => ({ ...(await importOriginal<object>()), ...firebaseAuth }));
vi.mock('../../lib/firebase', () => ({ auth: {}, db: {}, firebaseConfigured: true, googleProvider: {} }));
vi.mock('../../lib/firestore');
vi.mock('../../lib/idbStorage');
vi.mock('../../lib/connectivity', () => ({ startConnectivityManager: vi.fn(() => () => {}) }));

const firestore = await import('../../lib/firestore');
const { startConnectivityManager } = await import('../../lib/connectivity');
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
});

describe('public recipe page', () => {
  it('shows the shared recipe, signed out, with the badge, source and a plain Join link', async () => {
    respond(200, { recipe });
    open();

    expect(await screen.findByRole('heading', { name: 'Leek and potato soup' })).toBeInTheDocument();
    expect(screen.getByText('Shared from Beckfield Bistro')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /BBC Good Food/ })).toHaveAttribute('href', recipe.sourceUrl);
    expect(screen.getByText('leeks')).toBeInTheDocument();
    expect(screen.getByText('Simmer with the potatoes.')).toBeInTheDocument();
    // No referral or tracking parameter.
    expect(screen.getByRole('link', { name: 'Join Beckfield Bistro' })).toHaveAttribute('href', '/');
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  });

  it('makes one plain request to the API and no Firebase calls', async () => {
    respond(200, { recipe });
    open();
    await screen.findByRole('heading', { name: 'Leek and potato soup' });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(`/api/public-recipe?token=${TOKEN}`);
    expect(vi.mocked(fetch).mock.calls[0][1]).toBeUndefined(); // no Authorization header
    expect(firebaseAuth.onAuthStateChanged).not.toHaveBeenCalled();
    expect(firebaseAuth.getRedirectResult).not.toHaveBeenCalled();
    expect(startConnectivityManager).not.toHaveBeenCalled();
    for (const fn of Object.values(firestore)) {
      if (vi.isMockFunction(fn)) expect(fn).not.toHaveBeenCalled();
    }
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

  it('says the link does not work for an unknown or stopped link', async () => {
    respond(404, { error: 'Not found' });
    open();
    expect(await screen.findByText("This link doesn't work")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Join Beckfield Bistro' })).toBeInTheDocument();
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
