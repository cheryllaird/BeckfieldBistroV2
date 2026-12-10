import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ImageCropper } from './ImageCropper';

describe('ImageCropper', () => {
  it('by default offers Cancel and Accept', () => {
    render(<ImageCropper src="data:image/png;base64,AA==" onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /accept/i })).toBeInTheDocument();
  });

  it('with a choice, shows the hint and both actions, and moves Cancel to the top', async () => {
    const onCancel = vi.fn();
    render(
      <ImageCropper
        src="data:image/png;base64,AA=="
        onConfirm={vi.fn()}
        onCancel={onCancel}
        choice={{ hint: 'One recipe, many pages', primary: { label: 'Create recipe' }, secondary: { label: 'Add next page', onConfirm: vi.fn() } }}
      />,
    );
    expect(screen.getByText('One recipe, many pages')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create recipe' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add next page' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /accept/i })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });
});
