import { render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('./lib/firebase', () => ({ auth: {}, db: {}, firebaseConfigured: true, googleProvider: {} }));
vi.mock('firebase/auth', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  onAuthStateChanged: vi.fn((_auth: unknown, cb: (user: null) => void) => { cb(null); return () => {}; }),
  getRedirectResult: vi.fn(async () => null),
}));
vi.mock('./lib/firestore');
vi.mock('./lib/idbStorage');
vi.mock('./lib/connectivity', () => ({ startConnectivityManager: vi.fn(() => () => {}) }));

const { useStore } = await import('./store');
const { default: AuthenticatedApp } = await import('./AuthenticatedApp');

beforeEach(() => vi.restoreAllMocks());

// Loaded as its own chunk, the app can first render just before the store finishes hydrating.
it('gets past the splash when the store hydrates between the first render and its effects', async () => {
  useStore.setState({ splashDone: true, isAuthenticated: false });
  let hydrated = false;
  vi.spyOn(useStore.persist, 'hasHydrated').mockImplementation(() => hydrated);
  // Hydration finishes in a child-first effect, before anything has subscribed.
  const HydratesFirst = () => { useEffect(() => { hydrated = true; }, []); return null; };
  render(<MemoryRouter><HydratesFirst /><AuthenticatedApp /></MemoryRouter>);
  expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeInTheDocument();
});
