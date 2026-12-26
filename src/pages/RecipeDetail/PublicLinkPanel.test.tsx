import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
}

beforeEach(() => {
  online.isOnline = true;
  getPublicLink.mockReset();
  stopPublicLink.mockClear();
  useStore.setState({ getPublicLink, stopPublicLink });
});

describe('Share', () => {
  it('publishes only when the user taps Create link', async () => {
    getPublicLink.mockImplementation(async (_id: string, create: boolean) => ({ token: create ? TOKEN : null }));
    await openPublicLink();

    const create = await screen.findByRole('button', { name: /Create link/ });
    expect(getPublicLink).toHaveBeenCalledWith('r1', false);
    expect(getPublicLink).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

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

  describe("with the phone's share sheet", () => {
    const share = vi.fn(async () => {});
    beforeEach(() => {
      share.mockClear();
      Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    });
    afterEach(() => {
      Reflect.deleteProperty(navigator, 'share');
    });
    const url = `${window.location.origin}/r/${TOKEN}`;

    it('makes the link and opens the share sheet in one tap', async () => {
      getPublicLink.mockImplementation(async (_id: string, create: boolean) => ({ token: create ? TOKEN : null }));
      await openPublicLink();
      await userEvent.click(await screen.findByRole('button', { name: 'Share link' }));
      expect(share).toHaveBeenCalledWith({ title: 'Soup', url });
    });

    it('updates the copy when an existing link is shared again, and says if that failed', async () => {
      getPublicLink.mockResolvedValueOnce({ token: TOKEN });
      await openPublicLink();
      await screen.findByLabelText('Public link');
      getPublicLink.mockRejectedValueOnce(new Error('x'));
      await userEvent.click(screen.getByRole('button', { name: 'Share' }));
      expect(share).toHaveBeenCalledWith({ title: 'Soup', url });
      expect(getPublicLink).toHaveBeenLastCalledWith('r1', true);
      expect(await screen.findByText(/latest changes may not show/)).toBeInTheDocument();
    });

    it('waits for an update on its way before stopping, so it cannot bring the link back', async () => {
      getPublicLink.mockResolvedValueOnce({ token: TOKEN });
      await openPublicLink();
      await screen.findByLabelText('Public link');
      let finish: (r: { token: string }) => void = () => {};
      getPublicLink.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
      await userEvent.click(screen.getByRole('button', { name: 'Share' }));
      await userEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
      expect(stopPublicLink).not.toHaveBeenCalled();
      finish({ token: TOKEN });
      expect(await screen.findByText(/Stopped sharing/)).toBeInTheDocument();
      expect(stopPublicLink).toHaveBeenCalledTimes(1);
    });
  });

  it('still sends a private copy by email', async () => {
    getPublicLink.mockResolvedValue({ token: null });
    const sendRecipe = vi.fn(async () => {});
    useStore.setState({ sendRecipe });
    await openPublicLink();
    await userEvent.click(screen.getByRole('button', { name: /Send privately by email/ }));
    await userEvent.type(screen.getByLabelText(/email address/), 'friend@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(sendRecipe).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }), 'friend@example.com');
    expect(await screen.findByText(/Recipe sent to/)).toBeInTheDocument();
  });
});
