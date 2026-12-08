import { useRef } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';

// One box for the store cupboard: typing filters the list, Enter or + adds.
export function PantryAddFilter({
  value,
  onChange,
  onAdd,
  duplicate,
}: {
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
  /** The last add was refused because the item is already in the cupboard. */
  duplicate: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-2 items-center">
        <div className="flex-1 min-w-0">
          <Input
            inputRef={inputRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onAdd()}
            placeholder="Find or add…"
            aria-label="Find or add"
            enterKeyHint="done"
            icon={<Search size={15} />}
            trailing={
              value ? (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    inputRef.current?.focus();
                  }}
                  className="w-10 h-10 flex items-center justify-center text-slate-400 hover:text-slate-600 transition-colors"
                  aria-label="Clear"
                >
                  <X size={15} />
                </button>
              ) : undefined
            }
          />
        </div>
        <Button size="sm" onClick={onAdd} disabled={!value.trim()} aria-label="Add" className="min-h-11 min-w-11 justify-center">
          <Plus size={14} />
        </Button>
      </div>
      {duplicate && (
        <p role="status" className="px-1 text-xs text-slate-500">
          Already in your cupboard
        </p>
      )}
    </div>
  );
}
