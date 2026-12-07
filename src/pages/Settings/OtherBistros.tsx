import { useStore } from '../../store';
import { Button } from '../../components/ui/Button';

interface OtherBistrosProps {
  /** The bistro being viewed; it's left out of "Your other bistros". */
  currentId: string;
  /** The signed-in user's uid; their own bistro leads the launch list. */
  userUid: string;
}

// The user's other bistros (to open one) and which bistro the app opens on launch.
export function OtherBistros({ currentId, userUid }: OtherBistrosProps) {
  const bistros = useStore((s) => s.bistros);
  const switchBistro = useStore((s) => s.switchBistro);
  const defaultBistroId = useStore((s) => s.defaultBistroId);
  const setDefaultBistro = useStore((s) => s.setDefaultBistro);

  const otherBistros = Object.values(bistros).filter((b) => b.id !== currentId);
  // Own bistro first, then the rest by name — as in the header menu.
  const launchOptions = Object.values(bistros).sort((a, b) =>
    a.id === userUid ? -1 : b.id === userUid ? 1 : a.name.localeCompare(b.name),
  );

  return (
    <>
      {otherBistros.length > 0 && (
        <div className="flex flex-col gap-2 pt-3 border-t border-slate-100">
          <p className="text-xs font-medium text-slate-600 uppercase tracking-wide">Your other bistros</p>
          {otherBistros.map((b) => (
            <div key={b.id} className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-slate-800 truncate">{b.name}</p>
                <p className="text-xs text-slate-400">
                  {b.memberUids.length} member{b.memberUids.length === 1 ? '' : 's'}
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => switchBistro(b.id)}>
                Open
              </Button>
            </div>
          ))}
        </div>
      )}

      {launchOptions.length > 1 && (
        <div className="flex flex-col gap-1.5 pt-3 border-t border-slate-100">
          <label htmlFor="default-bistro" className="text-xs font-medium text-slate-600 uppercase tracking-wide">
            Open on launch
          </label>
          <select
            id="default-bistro"
            value={defaultBistroId ?? ''}
            onChange={(e) => setDefaultBistro(e.target.value || null)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-300"
          >
            <option value="">Last bistro I had open</option>
            {launchOptions.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}
