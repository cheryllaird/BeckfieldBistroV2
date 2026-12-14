import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeRecipe } from '../../test/factories';

vi.mock('../../lib/firestore');
vi.mock('../../lib/idbStorage');
const online = vi.hoisted(() => ({ isOnline: true }));
vi.mock('../../hooks/useOnlineStatus', () => ({ useOnlineStatus: () => ({ isOnline: online.isOnline, isSyncing: false }) }));

const { useStore } = await import('../../store');
const { ShareModal } = await import('./ShareModal');

const getPublicLink = vi.fn();
const stopPublicLink = vi.fn(async () => {});
const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345';

async function openPublicLink() {
  render(<ShareModal recipe={makeRecipe({ id: 'r1', title: 'Soup' })} onClose={() => {}} />);
  await userEvent.click(screen.getByRole('tab', { name: 'Public link' }));
}

beforeEach(() => {
  online.isOnline = true;
  getPublicLink.mockReset();
  stopPublicLink.mockClear();
  useStore.setState({ getPublicLink, stopPublicLink });
});

describe('Share → Public link', () => {
  it('asks for the rights confirmation before the first publish', async () => {
    getPublicLink.mockImplementation(async (_id: string, confirm: boolean) =>
      confirm ? { token: TOKEN } : { needsConfirmation: true });
    await openPublicLink();

    const create = await screen.findByRole('button', { name: /Create link/ });
    expect(getPublicLink).toHaveBeenCalledWith('r1', false);
    expect(create).toBeDisabled();

    await userEvent.click(screen.getByRole('checkbox', { name: /I have the right to share this recipe/ }));
    await userEvent.click(create);

    expect(getPublicLink).toHaveBeenLastCalledWith('r1', true);
    expect(await screen.findByLabelText('Public link')).toHaveValue(`${window.location.origin}/r/${TOKEN}`);
  });

  it('shows an existing link straight away, and can stop sharing it', async () => {
    getPublicLink.mockResolvedValue({ token: TOKEN });
    await openPublicLink();
    await screen.findByLabelText('Public link');

    await userEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));

    expect(stopPublicLink).toHaveBeenCalledWith('r1');
    expect(await screen.findByText(/Stopped sharing/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Public link')).not.toBeInTheDocument();
  });

  it('copies the link', async () => {
    getPublicLink.mockResolvedValue({ token: TOKEN });
    const user = userEvent.setup();
    render(<ShareModal recipe={makeRecipe({ id: 'r1' })} onClose={() => {}} />);
    await user.click(screen.getByRole('tab', { name: 'Public link' }));
    await user.click(await screen.findByRole('button', { name: /Copy link/ }));
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/r/${TOKEN}`);
    expect(screen.getByRole('button', { name: /Copied/ })).toBeInTheDocument();
  });

  it("says you're offline and sends no request", async () => {
    online.isOnline = false;
    await openPublicLink();
    expect(screen.getByText(/You're offline/)).toBeInTheDocument();
    expect(getPublicLink).not.toHaveBeenCalled();
  });

  it("shows the server's error", async () => {
    getPublicLink.mockRejectedValue(new Error("You've shared a lot of recipes today. Try again tomorrow."));
    await openPublicLink();
    expect(await screen.findByText(/shared a lot of recipes today/)).toBeInTheDocument();
  });
});
