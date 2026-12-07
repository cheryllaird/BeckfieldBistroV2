import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PreviewApp } from './PreviewApp';
import { useStore } from '../store';

vi.mock('../lib/firestore');
vi.mock('../lib/idbStorage');

const initialState = useStore.getState();

beforeEach(() => {
  useStore.setState(initialState, true);
});

describe('PreviewApp', () => {
  it('lists the pages when none is chosen', () => {
    render(<PreviewApp search="" />);
    expect(screen.getByRole('heading', { name: 'Page preview' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'pantry' })).toHaveAttribute('href', '?page=pantry');
  });

  it('renders the chosen page inside the app layout with seeded data', async () => {
    render(<PreviewApp search="?page=library" />);
    expect(await screen.findByRole('heading', { name: 'Chicken Traybake' })).toBeInTheDocument();
    expect(screen.getByText('Preview Bistro')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /List/ })).toBeInTheDocument();
  });

  it('opens a recipe page', async () => {
    render(<PreviewApp search="?page=recipe" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Chicken Traybake' })).toBeInTheDocument();
  });
});
