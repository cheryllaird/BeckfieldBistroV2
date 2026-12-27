import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { orLoadFailed } from './lazyPage';

describe('orLoadFailed', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://x/assets/a.js',
    'error loading dynamically imported module: https://x/assets/a.js',
    'Importing a module script failed.',
    "'text/html' is not a valid JavaScript MIME type.",
  ])('offers to try again when the page could not be downloaded: %s', async (message) => {
    const { default: Page } = await orLoadFailed(() => Promise.reject(new TypeError(message)));
    render(<Page />);
    expect(screen.getByRole('alert')).toHaveTextContent('Check your internet connection');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('leaves real errors to the error screen, which reports them', async () => {
    await expect(orLoadFailed(() => Promise.reject(new TypeError('x is undefined')))).rejects.toThrow('x is undefined');
  });
});
