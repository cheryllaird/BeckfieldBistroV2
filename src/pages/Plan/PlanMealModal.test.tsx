import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanMealModal } from './PlanMealModal';
import { useStore } from '../../store';
import { makeRecipe } from '../../test/factories';

vi.mock('../../lib/firestore');
vi.mock('../../lib/idbStorage');

const initialState = useStore.getState();
const onClose = vi.fn();

const search = async (text: string) => {
  render(<PlanMealModal date="2026-11-03" onClose={onClose} />);
  await userEvent.type(screen.getByPlaceholderText('Search recipes…'), text);
};

beforeEach(() => {
  onClose.mockClear();
  useStore.setState(initialState, true);
  useStore.setState({ recipes: [makeRecipe({ id: 'r1', title: 'Chicken Curry' })] });
});

describe('PlanMealModal custom meals', () => {
  it('offers the typed text as a custom meal alongside matching recipes', async () => {
    await search('chicken ');
    expect(screen.getByText('Chicken Curry')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Add as custom meal'));
    expect(useStore.getState().mealEntries).toEqual([
      expect.objectContaining({ type: 'custom', customTitle: 'chicken', date: '2026-11-03' }),
    ]);
    expect(onClose).toHaveBeenCalled();
  });

  it('does not offer a custom meal when a recipe has that exact title', async () => {
    await search('chicken curry ');
    expect(screen.getByText('Chicken Curry')).toBeInTheDocument();
    expect(screen.queryByText('Add as custom meal')).not.toBeInTheDocument();
  });

  it('does not offer a custom meal for a blank search', async () => {
    await search('  ');
    expect(screen.getByText('Chicken Curry')).toBeInTheDocument();
    expect(screen.queryByText('Add as custom meal')).not.toBeInTheDocument();
  });
});
