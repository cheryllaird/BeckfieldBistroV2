import { Minus, Plus } from 'lucide-react';
import { ModalPortal } from '../../components/ui/ModalPortal';

export function ServingsModal({ servings, onServingsChange, onClose }: {
  servings: number;
  onServingsChange: (delta: number) => void;
  onClose: () => void;
}) {
  return (
    <ModalPortal>
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl p-6 shadow-xl w-56 flex flex-col items-center gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-sm font-semibold text-slate-700">Servings</p>
        <div className="flex items-center gap-5">
          <button
            onClick={() => onServingsChange(-1)}
            className="w-10 h-10 flex items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors"
            aria-label="Reduce servings"
          >
            <Minus size={18} />
          </button>
          <span className="text-3xl font-bold text-slate-800 w-8 text-center">{servings}</span>
          <button
            onClick={() => onServingsChange(1)}
            className="w-10 h-10 flex items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors"
            aria-label="Increase servings"
          >
            <Plus size={18} />
          </button>
        </div>
        <button
          onClick={onClose}
          className="w-full py-2 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 transition-colors"
        >
          Done
        </button>
      </div>
    </div>
    </ModalPortal>
  );
}

export function DeleteConfirmModal({ title, onCancel, onConfirm }: {
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ModalPortal>
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={onCancel}
    >
      <div
        className="bg-white rounded-2xl p-6 shadow-xl w-72 flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-slate-800">Remove meal?</p>
          <p className="text-xs text-slate-500">{title} will be removed from your plan.</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={onCancel}
            className="flex-1 py-2 rounded-xl bg-slate-100 text-slate-600 text-sm font-semibold hover:bg-slate-200 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="flex-1 py-2 rounded-xl bg-red-500 text-white text-sm font-semibold hover:bg-red-600 transition-colors"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
    </ModalPortal>
  );
}
