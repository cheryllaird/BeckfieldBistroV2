import { useId } from 'react';
import { ChevronDown } from 'lucide-react';
import type { PantryItem, ShoppingCategory } from '../../types';
import { PantryItemRow } from './PantryItemRow';

// A store cupboard heading with its count; tapping it folds or unfolds the items.
export function PantryCategorySection({
  heading,
  items,
  open,
  onToggle,
  onCategoryChange,
  onRemove,
}: {
  heading: string;
  items: PantryItem[];
  open: boolean;
  onToggle: () => void;
  onCategoryChange: (id: string, category: ShoppingCategory) => void;
  onRemove: (id: string) => void;
}) {
  const listId = useId();

  return (
    <section className="flex flex-col gap-1">
      <h3>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          className="w-full min-h-11 flex items-center gap-2 px-1 text-left"
        >
          <ChevronDown
            size={16}
            className={['shrink-0 text-slate-400 transition-transform', open ? '' : '-rotate-90'].join(' ')}
          />
          <span className="flex-1 min-w-0 text-sm font-semibold text-slate-700 truncate">
            {heading} <span className="font-normal text-slate-400">({items.length})</span>
          </span>
        </button>
      </h3>
      {open && (
        <div id={listId} className="flex flex-col gap-1">
          {items.map((item) => (
            <PantryItemRow
              key={item.id}
              item={item}
              onCategoryChange={(cat) => onCategoryChange(item.id, cat)}
              onRemove={() => onRemove(item.id)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
