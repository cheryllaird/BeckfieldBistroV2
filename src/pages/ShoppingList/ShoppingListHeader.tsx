import { useNavigate } from 'react-router-dom';
import { Undo2, ShoppingBag, Pencil, ChevronRight } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import type { ShoppingListType } from '../../types';
import { LIST_TABS } from './listTabs';

export type Mode = 'shop' | 'edit';


const toggleClass = (active: boolean, size: string) =>
  [
    size,
    'rounded-lg transition-all',
    active ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700',
  ].join(' ');

/** Title, undo, Shop/Edit switcher and the store cupboard link. */
export function ShoppingListHeader({
  mode,
  onModeChange,
  canUndo,
  onUndo,
}: {
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  canUndo: boolean;
  onUndo: () => void;
}) {
  const navigate = useNavigate();
  const modeButton = 'flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium';

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xl font-bold text-slate-800 shrink-0">Shopping list</h2>
        <div className="flex items-center gap-1.5">
          {canUndo && (
            <Button variant="ghost" size="sm" onClick={onUndo} aria-label="Undo">
              <Undo2 size={14} />
            </Button>
          )}
          {/* Tab switcher */}
          <div className="flex gap-1 bg-slate-100 rounded-xl p-0.5">
            <button onClick={() => onModeChange('shop')} className={toggleClass(mode === 'shop', modeButton)}>
              <ShoppingBag size={12} /> Shop
            </button>
            <button onClick={() => onModeChange('edit')} className={toggleClass(mode === 'edit', modeButton)}>
              <Pencil size={12} /> Edit
            </button>
          </div>
        </div>
      </div>
      <button
        onClick={() => navigate('/pantry')}
        className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-amber-600 transition-colors self-start"
      >
        View store cupboard <ChevronRight size={12} />
      </button>
    </div>
  );
}

/** Immediate / Stock up list switcher. */
export function ListTabs({
  activeList,
  onChange,
}: {
  activeList: ShoppingListType;
  onChange: (list: ShoppingListType) => void;
}) {
  return (
    <div className="flex gap-1 bg-slate-100 rounded-xl p-1">
      {LIST_TABS.map(({ id, label }) => (
        <button
          key={id}
          onClick={() => onChange(id)}
          className={toggleClass(
            activeList === id,
            'flex-1 flex items-center justify-center px-3 py-2 text-sm font-medium'
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
