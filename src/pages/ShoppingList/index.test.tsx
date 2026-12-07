import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ShoppingListPage } from './index';
import { useStore } from '../../store';
import { makeShoppingItem } from '../../test/factories';

vi.mock('../../lib/firestore');
vi.mock('../../lib/idbStorage');

const initialState = useStore.getState();

const renderPage = () =>
  render(
    <MemoryRouter>
      <ShoppingListPage />
    </MemoryRouter>,
  );

const itemById = (id: string) => useStore.getState().shoppingItems.find((i) => i.id === id);

const openSheetFor = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole('button', { name: /Edit$/ }));
  await user.click(screen.getByRole('button', { name: `Edit ${name}` }));
  return within(screen.getByRole('dialog', { name: 'Edit item' }));
};

beforeEach(() => {
  useStore.setState(initialState, true);
  useStore.setState({
    shoppingItems: [
      makeShoppingItem({ id: 'milk', name: 'milk', checked: true, listType: 'immediate' }),
      makeShoppingItem({ id: 'salt', name: 'salt', listType: 'stock-up' }),
    ],
  });
});

describe('ShoppingListPage — item sheet in edit mode', () => {
  it('moves an item to Stock up, confirms where it went, and the toast undo puts it back ticked', async () => {
    const user = userEvent.setup();
    renderPage();
    const sheet = await openSheetFor(user, 'milk');

    expect(sheet.getByRole('button', { name: 'Immediate' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(sheet.getByRole('button', { name: 'Stock up' }));

    expect(itemById('milk')).toMatchObject({ listType: 'stock-up', checked: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('milk')).not.toBeInTheDocument();
    const toast = screen.getByRole('status');
    expect(toast).toHaveTextContent('Moved to Stock up');

    await user.click(within(toast).getByRole('button', { name: 'Undo' }));

    expect(itemById('milk')).toMatchObject({ listType: 'immediate', checked: true });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('renames an item from the sheet', async () => {
    const user = userEvent.setup();
    renderPage();
    const sheet = await openSheetFor(user, 'milk');

    const input = sheet.getByRole('textbox', { name: 'Item name' });
    await user.clear(input);
    await user.type(input, 'oat milk{Enter}');
    await user.click(sheet.getByRole('button', { name: 'Done' }));

    expect(itemById('milk')?.name).toBe('oat milk');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('changes category with one tap and keeps the sheet open', async () => {
    const user = userEvent.setup();
    renderPage();
    const sheet = await openSheetFor(user, 'milk');

    await user.click(sheet.getByRole('button', { name: 'Frozen' }));

    expect(itemById('milk')?.category).toBe('Frozen');
    expect(sheet.getByRole('button', { name: 'Frozen' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('removes an item from the sheet with an undo toast', async () => {
    const user = userEvent.setup();
    renderPage();
    const sheet = await openSheetFor(user, 'milk');

    await user.click(sheet.getByRole('button', { name: 'Remove item' }));

    expect(itemById('milk')).toBeUndefined();
    expect(screen.getByRole('status')).toHaveTextContent('Removed milk');
  });
});

describe('ShoppingListPage — Pantry shelves', () => {
  beforeEach(() => {
    useStore.setState({
      shoppingItems: [
        makeShoppingItem({ id: 'milk', name: 'milk', category: 'Dairy & Eggs' }),
        makeShoppingItem({ id: 'honey', name: 'honey', category: 'Pantry' }),
      ],
    });
  });

  it('shows the shelf picker only for Pantry items', async () => {
    const user = userEvent.setup();
    renderPage();
    expect((await openSheetFor(user, 'milk')).queryByRole('group', { name: 'Shelf' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    const sheet = await openSheetFor(user, 'honey');
    expect(sheet.getByRole('button', { name: 'Spreads & Syrups' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('remembers a chosen shelf, and forgets it when the worked-out shelf is chosen again', async () => {
    const user = userEvent.setup();
    renderPage();
    const sheet = await openSheetFor(user, 'honey');
    await user.click(sheet.getByRole('button', { name: 'Baking' }));
    expect(useStore.getState().shelfOverrides).toEqual({ honey: 'Baking' });
    expect(sheet.getByRole('button', { name: 'Baking' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(sheet.getByRole('button', { name: 'Spreads & Syrups' }));
    expect(useStore.getState().shelfOverrides).toEqual({});
  });

  it('Auto sort keeps category order and orders Pantry items by shelf', async () => {
    useStore.setState({
      shoppingItems: [
        makeShoppingItem({ id: 'honey', name: 'honey', category: 'Pantry' }),
        makeShoppingItem({ id: 'milk', name: 'milk', category: 'Dairy & Eggs' }),
        makeShoppingItem({ id: 'flour', name: 'plain flour', category: 'Pantry' }),
        makeShoppingItem({ id: 'oil', name: 'olive oil', category: 'Pantry' }),
        makeShoppingItem({ id: 'carrot', name: 'carrots', category: 'Vegetables' }),
      ],
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /Edit$/ }));
    await user.click(screen.getByRole('button', { name: /Auto sort/ }));
    expect(useStore.getState().shoppingItems.map((i) => i.id)).toEqual(['carrot', 'milk', 'oil', 'flour', 'honey']);
  });
});

describe('ShoppingListPage — empty state and manual add', () => {
  it('shows the Immediate empty state with Generate and adds a typed item to that list', async () => {
    useStore.setState({ shoppingItems: [] });
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByText('Your Immediate list is empty')).toBeInTheDocument();
    expect(screen.getByText('Generate from your meal plan or add items manually')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Generate from plan/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();

    await user.type(screen.getByPlaceholderText('Add item manually…'), '  eggs  {Enter}');

    expect(useStore.getState().shoppingItems).toEqual([
      expect.objectContaining({ name: 'eggs', listType: 'immediate', checked: false, manual: true }),
    ]);
    expect(screen.queryByText('Your Immediate list is empty')).not.toBeInTheDocument();
  });

  it('shows the Stock up empty state without Generate', async () => {
    useStore.setState({ shoppingItems: [] });
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Stock up' }));

    expect(screen.getByText('Your Stock up list is empty')).toBeInTheDocument();
    expect(screen.getByText('Add items you want to keep topped up')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generate from plan/ })).not.toBeInTheDocument();
  });

  it('adds a manual item from edit mode with the Add button and clears the input', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /Edit$/ }));

    const input = screen.getByPlaceholderText('Add item manually…');
    await user.type(input, 'bread');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(useStore.getState().shoppingItems[0]).toMatchObject({
      name: 'bread',
      listType: 'immediate',
      manual: true,
    });
    expect(input).toHaveValue('');
  });
});

describe('ShoppingListPage — header', () => {
  it('shows Undo only after a change and undoes the last tick', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /milk/ }));
    expect(itemById('milk')?.checked).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(itemById('milk')?.checked).toBe(true);
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('switches between Shop and Edit modes', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByRole('button', { name: 'Edit milk' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Edit$/ }));
    expect(screen.getByRole('button', { name: 'Edit milk' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Shop$/ }));
    expect(screen.queryByRole('button', { name: 'Edit milk' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /milk/ })).toBeInTheDocument();
  });

  it('links to the store cupboard', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/shopping']}>
        <Routes>
          <Route path="/shopping" element={<ShoppingListPage />} />
          <Route path="/pantry" element={<p>Pantry page</p>} />
        </Routes>
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /View store cupboard/ }));
    expect(screen.getByText('Pantry page')).toBeInTheDocument();
  });

  it('switches between the Immediate and Stock up lists', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByRole('button', { name: /milk/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /salt/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Stock up' }));
    expect(screen.getByRole('button', { name: /salt/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /milk/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Immediate' }));
    expect(screen.getByRole('button', { name: /milk/ })).toBeInTheDocument();
  });
});

describe('ShoppingListPage — drag to reorder', () => {
  const rowOf = (name: string) =>
    screen.getByRole('button', { name: `Edit ${name}` }).closest('[data-drag-index]') as HTMLElement;
  const startDrag = (name: string) => {
    const row = rowOf(name);
    fireEvent.mouseDown(row.firstElementChild as HTMLElement);
    fireEvent.dragStart(row);
  };
  const order = () => useStore.getState().shoppingItems.map((i) => i.id);

  beforeEach(() => {
    useStore.setState({
      shoppingItems: [
        makeShoppingItem({ id: 'eggs', name: 'eggs', listType: 'immediate' }),
        makeShoppingItem({ id: 'salt', name: 'salt', listType: 'stock-up' }),
        makeShoppingItem({ id: 'flour', name: 'flour', listType: 'immediate' }),
        makeShoppingItem({ id: 'milk', name: 'milk', listType: 'immediate' }),
        makeShoppingItem({ id: 'jam', name: 'jam', checked: true, listType: 'immediate' }),
      ],
    });
  });

  it('moves a dragged item to the drop position, leaves the other list in place, and can be undone', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /Edit$/ }));

    startDrag('eggs');
    fireEvent.dragEnter(rowOf('milk'));
    fireEvent.dragEnd(rowOf('eggs'));

    expect(order()).toEqual(['flour', 'salt', 'milk', 'eggs', 'jam']);

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(order()).toEqual(['eggs', 'salt', 'flour', 'milk', 'jam']);
  });

  it('does nothing when an item is dropped where it started', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /Edit$/ }));

    startDrag('flour');
    fireEvent.dragEnter(rowOf('flour'));
    fireEvent.dragEnd(rowOf('flour'));

    expect(order()).toEqual(['eggs', 'salt', 'flour', 'milk', 'jam']);
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('finishes a drag on a window-level touch end', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /Edit$/ }));

    startDrag('milk');
    fireEvent.dragEnter(rowOf('eggs'));
    act(() => {
      window.dispatchEvent(new Event('touchend'));
    });

    expect(order()).toEqual(['milk', 'salt', 'eggs', 'flour', 'jam']);
  });
});
