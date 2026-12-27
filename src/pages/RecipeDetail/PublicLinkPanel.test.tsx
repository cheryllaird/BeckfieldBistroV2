import { act, render, screen } from '@testing-library/react';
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
  it('makes the link as it opens, holding the buttons until it is ready', async () => {
    let arrive!: (token: string) => void;
    getPublicLink.mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    await openPublicLink();
    expect(screen.getByText('Visible to anyone with the link.')).toBeInTheDocument();
    expect(getPublicLink).toHaveBeenCalledExactlyOnceWith('r1');
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeDisabled();

    await act(async () => arrive(TOKEN));
    expect(screen.getByLabelText('Public link')).toHaveValue(`${window.location.origin}/r/${TOKEN}`);
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeEnabled();
  });

  it('makes one link even if the connection drops and returns while it loads', async () => {
    getPublicLink.mockReturnValue(new Promise(() => {}));
    const recipe = makeRecipe({ id: 'r1' });
    const { rerender } = render(<ShareModal recipe={recipe} onClose={() => {}} />);
    online.isOnline = false;
    rerender(<ShareModal recipe={{ ...recipe }} onClose={() => {}} />);
    online.isOnline = true;
    rerender(<ShareModal recipe={{ ...recipe }} onClose={() => {}} />);
    expect(getPublicLink).toHaveBeenCalledTimes(1);
  });

  it('can stop sharing, once confirmed', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    getPublicLink.mockResolvedValue(TOKEN);
    await openPublicLink();
    await screen.findByDisplayValue(/\/r\//);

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
    getPublicLink.mockResolvedValue(TOKEN);
    const user = userEvent.setup();
    render(<ShareModal recipe={makeRecipe({ id: 'r1' })} onClose={() => {}} />);
    await screen.findByDisplayValue(/\/r\//);
    await user.click(screen.getByRole('button', { name: /Copy link/ }));
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/r/${TOKEN}`);
    expect(screen.getByRole('button', { name: /Copied/ })).toBeInTheDocument();
  });

  it("makes a new link after stopping only when asked, and doesn't call it copied", async () => {
    vi.stubGlobal('confirm', () => true);
    getPublicLink.mockResolvedValueOnce(TOKEN).mockResolvedValueOnce(TOKEN.toUpperCase());
    const user = userEvent.setup();
    await openPublicLink();
    await screen.findByDisplayValue(/\/r\//);
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    await screen.findByRole('button', { name: 'Copied' });
    await user.click(screen.getByRole('button', { name: 'Stop sharing' }));
    const again = await screen.findByRole('button', { name: 'Create a new link' });
    expect(getPublicLink).toHaveBeenCalledTimes(1);

    await user.click(again);
    expect(await screen.findByDisplayValue(`${window.location.origin}/r/${TOKEN.toUpperCase()}`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
  });

  it('says so when the browser refuses to copy', async () => {
    getPublicLink.mockResolvedValue(TOKEN);
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    await openPublicLink();
    await screen.findByDisplayValue(/\/r\//);
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText(/Couldn't copy the link/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
  });

  it("says you're offline and sends no request", async () => {
    online.isOnline = false;
    await openPublicLink();
    expect(screen.getByText(/You're offline/)).toBeInTheDocument();
    expect(getPublicLink).not.toHaveBeenCalled();
  });

  it("shows the server's error, and can try again", async () => {
    getPublicLink.mockRejectedValueOnce(new Error("This recipe hasn't synced yet. Try again in a moment.")).mockResolvedValueOnce(TOKEN);
    await openPublicLink();
    expect(await screen.findByText(/hasn't synced yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByDisplayValue(/\/r\//)).toBeInTheDocument();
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

    it('opens the share sheet with the link, without asking the server again', async () => {
      getPublicLink.mockResolvedValue(TOKEN);
      await openPublicLink();
      await screen.findByDisplayValue(/\/r\//);
      await userEvent.click(screen.getByRole('button', { name: 'Share' }));
      expect(share).toHaveBeenCalledWith({ title: 'Soup', url });
      expect(getPublicLink).toHaveBeenCalledTimes(1);
    });
  });
});
