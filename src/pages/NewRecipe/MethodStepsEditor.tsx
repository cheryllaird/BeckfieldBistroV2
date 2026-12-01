import type { Dispatch, SetStateAction } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';

interface Props {
  steps: string[];
  setSteps: Dispatch<SetStateAction<string[]>>;
}

/** Edits a recipe's numbered method steps. */
export function MethodStepsEditor({ steps, setSteps }: Props) {
  const addStep = () => setSteps((prev) => [...prev, '']);
  const updateStep = (idx: number, value: string) =>
    setSteps((prev) => prev.map((s, i) => (i === idx ? value : s)));
  const removeStep = (idx: number) =>
    setSteps((prev) => prev.filter((_, i) => i !== idx));

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-slate-700 uppercase tracking-wide">Method</h3>
      {steps.map((step, idx) => (
        <div key={idx} className="flex gap-2 items-start">
          <span className="mt-2.5 shrink-0 w-5 h-5 rounded-full bg-amber-100 text-amber-700 text-xs font-bold flex items-center justify-center">
            {idx + 1}
          </span>
          <textarea
            value={step}
            onChange={(e) => updateStep(idx, e.target.value)}
            placeholder={`Step ${idx + 1}`}
            rows={2}
            className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder-slate-400 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100 resize-none transition-colors"
          />
          <button
            onClick={() => removeStep(idx)}
            className="mt-2.5 text-slate-300 hover:text-red-400 transition-colors shrink-0"
            aria-label="Remove step"
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      <Button variant="ghost" size="sm" onClick={addStep}>
        <Plus size={13} /> Add step
      </Button>
    </section>
  );
}
