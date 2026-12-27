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
  it('publishes only when the user taps Copy link, which makes the link and copies it', async () => {
    getPublicLink.mockImplementation(async (_id: string, create: boolean) => ({ token: create ? TOKEN : null }));
    await openPublicLink();

    const create = await screen.findByRole('button', { name: 'Copy link' });
    expect(screen.getByText('Visible to anyone with the link.')).toBeInTheDocument();
    expect(getPublicLink).toHaveBeenCalledWith('r1', false);
    expect(getPublicLink).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

    await userEvent.click(create);

    expect(getPublicLink).toHaveBeenLastCalledWith('r1', true);
    expect(await screen.findByLabelText('Public link')).toHaveValue(`${window.location.origin}/r/${TOKEN}`);
  });

  it('shows an existing link straight away, and can stop sharing it once confirmed', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    getPublicLink.mockResolvedValue({ token: TOKEN });
    await openPublicLink();
    await screen.findByLabelText('Public link');

    await userEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('will stop working for good'));
    expect(stopPublicLink).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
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

  it("copies the new link, not the stopped one, after sharing again", async () => {
    vi.stubGlobal('confirm', () => true);
    getPublicLink.mockResolvedValueOnce({ token: TOKEN }).mockResolvedValueOnce({ token: TOKEN.toUpperCase() });
    const user = userEvent.setup();
    await openPublicLink();
    await user.click(await screen.findByRole('button', { name: 'Copy link' }));
    await screen.findByRole('button', { name: 'Copied' });
    await user.click(screen.getByRole('button', { name: 'Stop sharing' }));
    await user.click(await screen.findByRole('button', { name: 'Copy link' }));
    await screen.findByRole('button', { name: 'Copied' });
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/r/${TOKEN.toUpperCase()}`);
  });

  it('still shows the new link when the browser refuses to copy it', async () => {
    getPublicLink.mockImplementation(async (_id: string, create: boolean) => ({ token: create ? TOKEN : null }));
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'write').mockRejectedValue(new Error('denied'));
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    await openPublicLink();
    await user.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText(/Couldn't copy the link/)).toBeInTheDocument();
    expect(screen.getByLabelText('Public link')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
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

    it('offers Share and Copy link from the start; Share makes the link and opens the share sheet', async () => {
      getPublicLink.mockImplementation(async (_id: string, create: boolean) => ({ token: create ? TOKEN : null }));
      await openPublicLink();
      expect(await screen.findByRole('button', { name: 'Copy link' })).toBeInTheDocument();
      expect(getPublicLink).not.toHaveBeenCalledWith('r1', true);
      await userEvent.click(screen.getByRole('button', { name: 'Share' }));
      expect(share).toHaveBeenCalledWith({ title: 'Soup', url });
    });

    it('shares an existing link without touching the server again', async () => {
      getPublicLink.mockResolvedValue({ token: TOKEN });
      await openPublicLink();
      await userEvent.click(await screen.findByRole('button', { name: 'Share' }));
      expect(share).toHaveBeenCalledWith({ title: 'Soup', url });
      expect(getPublicLink).toHaveBeenCalledTimes(1);
    });
  });
});
