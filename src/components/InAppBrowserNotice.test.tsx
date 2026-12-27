import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { InAppBrowserNotice } from './InAppBrowserNotice';

it('suggests "Open in browser" only where that opens the right page', () => {
  const { rerender } = render(<InAppBrowserNotice url="https://x.example/r/tok" />);
  expect(screen.getByText('Open in browser')).toBeInTheDocument();
  rerender(<InAppBrowserNotice url="https://x.example/r/tok" isThisPage={false} />);
  expect(screen.queryByText('Open in browser')).not.toBeInTheDocument();
  expect(screen.getByText(/Copy the link to the recipe/)).toBeInTheDocument();
});
