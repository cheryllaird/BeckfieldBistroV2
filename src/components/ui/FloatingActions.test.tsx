import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FloatingActions, FloatingPill, FLOATING_ACTIONS_BOTTOM } from './FloatingActions';

describe('FloatingActions', () => {
  it('portals its buttons out of the page to a fixed row above the bottom nav', () => {
    const { container } = render(
      <div style={{ transform: 'translateY(0)' }}>
        <FloatingActions above={<p>Oops</p>}>
          <FloatingPill>Go</FloatingPill>
        </FloatingActions>
      </div>,
    );
    const bar = screen.getByTestId('floating-actions');
    // Not inside the transformed page, so `position: fixed` works.
    expect(container).not.toContainElement(bar);
    expect(bar.className).toContain('fixed');
    expect(bar.className).toContain(FLOATING_ACTIONS_BOTTOM);
    expect(within(bar).getByRole('button', { name: 'Go' })).toHaveAttribute('type', 'button');
    expect(within(bar).getByText('Oops')).toBeInTheDocument();
  });
});
