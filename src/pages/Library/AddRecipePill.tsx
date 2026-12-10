import { Plus } from 'lucide-react';
import { FloatingActions, FloatingPill } from '../../components/ui/FloatingActions';

/** The Library's main action: a pill centred just above the bottom nav. */
export function AddRecipePill({ onClick }: { onClick: () => void }) {
  return (
    <FloatingActions>
      <FloatingPill onClick={onClick}>
        <Plus size={18} strokeWidth={2.5} aria-hidden />
        Add recipe
      </FloatingPill>
    </FloatingActions>
  );
}
