import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PantryPage } from './index';
import { useStore } from '../../store';
import * as firestore from '../../lib/firestore';
import { makePantryItem } from '../../test/factories';
import type { PantryItem, ShoppingCategory } from '../../types';

vi.mock('../../lib/firestore');
vi.mock('../../lib/idbStorage');

const initialState = useStore.getState();

const item = (name: string, category: ShoppingCategory, extra: Partial<PantryItem> = {}) =>
  makePantryItem({ id: name, name, normalizedName: name, category, ...extra });

const renderPage = () =>
  render(
    <MemoryRouter>
      <PantryPage />
    </MemoryRouter>,
  );

const heading = (name: RegExp) => screen.getByRole('button', { name });
const box = () => screen.getByRole('textbox', { name: 'Find or add' });
const visibleNames = () => screen.queryAllByRole('button', { name: /^Edit / }).map((b) => b.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState(initialState, true);
  useStore.setState({
    isAuthenticated: true,
    user: { uid: 'user-1', name: 'Test', email: 't@example.com' },
    pantryItems: [
      item('salt', 'Herbs & Spices'),
      item('olive oil', 'Pantry'),
      item('cumin', 'Herbs & Spices', { inStock: false }),
      item('sesame oil', 'Pantry'),
      item('plain flour', 'Pantry'),
    ],
  });
});

describe('PantryPage — headings', () => {
  it('shows headings in aisle order with counts, Pantry split by shelf, items A–Z', () => {
    renderPage();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(['Herbs & Spices (2)', 'Oils & Vinegars (2)', 'Baking (1)']);
    expect(visibleNames()).toEqual([
      'cuminHerbs & Spices',
      'saltHerbs & Spices',
      'olive oilPantry',
      'sesame oilPantry',
      'plain flourPantry',
    ]);
  });

  it('has no drag handles or Auto sort, and keeps a run-out item dimmed in place', () => {
    const { container } = renderPage();
    expect(screen.queryByText(/Auto sort/)).not.toBeInTheDocument();
    expect(container.querySelector('[draggable="true"], [data-drag-index]')).toBeNull();
    expect(screen.getByRole('switch', { name: 'cumin in stock' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('cumin')).toHaveClass('line-through');
  });

  it('folds and unfolds a heading and remembers it on this device only', async () => {
    const user = userEvent.setup();
    renderPage();
    const herbs = heading(/^Herbs & Spices/);
    expect(herbs).toHaveAttribute('aria-expanded', 'true');

    await user.click(herbs);
    expect(herbs).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('salt')).not.toBeInTheDocument();
    expect(useStore.getState().foldedPantryHeadings).toEqual(['Herbs & Spices']);
    expect(Object.values(firestore).some((fn) => vi.isMockFunction(fn) && fn.mock.calls.length > 0)).toBe(false);

    await user.click(herbs);
    expect(herbs).toHaveAttribute('aria-expanded', 'true');
    expect(useStore.getState().foldedPantryHeadings).toEqual([]);
  });
});

describe('PantryPage — find or add', () => {
  it('filters by name in any case, opens folded matches without changing saved folds, and X clears', async () => {
    const user = userEvent.setup();
    useStore.setState({ foldedPantryHeadings: ['Oils & Vinegars'] });
    renderPage();
    expect(screen.queryByText('olive oil')).not.toBeInTheDocument();

    await user.type(box(), 'OIL');
    expect(visibleNames()).toEqual(['olive oilPantry', 'sesame oilPantry']);
    expect(heading(/^Oils & Vinegars/)).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('button', { name: /^Herbs/ })).not.toBeInTheDocument();
    expect(useStore.getState().foldedPantryHeadings).toEqual(['Oils & Vinegars']);

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(box()).toHaveValue('');
    expect(heading(/^Oils & Vinegars/)).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('salt')).toBeInTheDocument();
  });

  it('adds a new name on Enter and clears the box', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(box(), 'Ground ginger{Enter}');
    expect(useStore.getState().pantryItems.map((p) => p.name)).toContain('Ground ginger');
    expect(box()).toHaveValue('');
    expect(firestore.savePantryItem).toHaveBeenCalledTimes(1);
  });

  it('adds with the + button', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(box(), 'cocoa');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(useStore.getState().pantryItems.map((p) => p.name)).toContain('cocoa');
  });

  it('refuses an exact match, keeps the text and says so', async () => {
    const user = userEvent.setup();
    useStore.setState({ foldedPantryHeadings: [] });
    renderPage();
    await user.type(box(), 'Olive Oil{Enter}');
    expect(useStore.getState().pantryItems).toHaveLength(5);
    expect(box()).toHaveValue('Olive Oil');
    expect(screen.getByRole('status')).toHaveTextContent('Already in your cupboard');

    await user.type(box(), 's');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('checks duplicates against every item, not just the filtered ones', async () => {
    const user = userEvent.setup();
    renderPage();
    // "salts" normalises to "salt" but doesn't contain it as text, so nothing shows.
    await user.type(box(), 'salts');
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Add “salts”' }));
    expect(useStore.getState().pantryItems).toHaveLength(5);
    expect(screen.getByRole('status')).toHaveTextContent('Already in your cupboard');
  });

  it('offers to add the text when nothing matches', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(box(), 'saffron');
    await user.click(screen.getByRole('button', { name: 'Add “saffron”' }));
    expect(useStore.getState().pantryItems.map((p) => p.name)).toContain('saffron');
    expect(within(screen.getByRole('heading', { name: /^Herbs/ })).getByText(/\(3\)/)).toBeInTheDocument();
  });
});
