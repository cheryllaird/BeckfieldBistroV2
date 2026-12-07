import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../lib/firestore');
vi.mock('../../lib/idbStorage');
vi.mock('../../lib/bistro', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/bistro')>()),
  fetchBistroInvites: vi.fn(async () => []),
  fetchIncomingInvites: vi.fn(async () => []),
}));

const { useStore } = await import('../../store');
const { BistroCard } = await import('./BistroCard');

const initialState = useStore.getState();
const ME = { uid: 'me', name: 'Cheryl Laird', email: 'cheryl@example.com' };

const bistroFixture = (id: string, name: string, memberUids: string[]) => ({
  id,
  name,
  ownerUid: id,
  createdAt: '',
  memberUids,
  members: {},
});

beforeEach(() => {
  useStore.setState(initialState, true);
});

describe('BistroCard', () => {
  it("shows the user's own bistro before its doc has loaded", () => {
    // e.g. the bistro doc doesn't exist yet, or can't be read.
    useStore.setState({ user: ME, isAuthenticated: true, bistroMigrated: true, bistros: {} });

    render(<BistroCard />);

    expect(screen.getByText("Cheryl's Bistro")).toBeInTheDocument();
    expect(screen.getByText('Cheryl Laird')).toBeInTheDocument();
  });

  it('lists the other bistros the user can open', () => {
    useStore.setState({
      user: ME,
      isAuthenticated: true,
      bistroMigrated: true,
      bistros: {
        ann: {
          id: 'ann',
          name: "Ann's Bistro",
          ownerUid: 'ann',
          createdAt: '',
          memberUids: ['ann', 'me'],
          members: {},
        },
      },
    });

    render(<BistroCard />);

    expect(screen.getByText('Your other bistros')).toBeInTheDocument();
    expect(screen.getByText("Ann's Bistro")).toBeInTheDocument();
  });

  it('opens another bistro and shows its member count', () => {
    const switchBistro = vi.fn();
    useStore.setState({
      user: ME,
      isAuthenticated: true,
      bistroMigrated: true,
      switchBistro,
      bistros: {
        ann: bistroFixture('ann', "Ann's Bistro", ['ann', 'me']),
        bo: bistroFixture('bo', "Bo's Bistro", ['bo']),
      },
    });

    render(<BistroCard />);

    expect(screen.getByText('2 members')).toBeInTheDocument();
    expect(screen.getByText('1 member')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Open' })[1]);
    expect(switchBistro).toHaveBeenCalledWith('bo');
  });

  it('offers launch bistros own-first then by name, and saves the choice', () => {
    const setDefaultBistro = vi.fn();
    useStore.setState({
      user: ME,
      isAuthenticated: true,
      bistroMigrated: true,
      defaultBistroId: 'zed',
      setDefaultBistro,
      bistros: {
        zed: bistroFixture('zed', "Zed's Bistro", ['zed', 'me']),
        me: bistroFixture('me', "Cheryl's Bistro", ['me']),
        ann: bistroFixture('ann', "Ann's Bistro", ['ann', 'me']),
      },
    });

    render(<BistroCard />);

    const select = screen.getByLabelText('Open on launch') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      'Last bistro I had open',
      "Cheryl's Bistro",
      "Ann's Bistro",
      "Zed's Bistro",
    ]);
    expect(select.value).toBe('zed');

    fireEvent.change(select, { target: { value: 'ann' } });
    expect(setDefaultBistro).toHaveBeenLastCalledWith('ann');
    fireEvent.change(select, { target: { value: '' } });
    expect(setDefaultBistro).toHaveBeenLastCalledWith(null);
  });

  it('hides the launch choice when the user has only one bistro', () => {
    useStore.setState({
      user: ME,
      isAuthenticated: true,
      bistroMigrated: true,
      bistros: { me: bistroFixture('me', "Cheryl's Bistro", ['me']) },
    });

    render(<BistroCard />);

    expect(screen.queryByLabelText('Open on launch')).not.toBeInTheDocument();
    expect(screen.queryByText('Your other bistros')).not.toBeInTheDocument();
  });
});
