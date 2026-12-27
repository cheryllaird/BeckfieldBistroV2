import { useEffect, useRef, useState } from 'react';
import {
  Edit,
  MoreVertical,
  ScanText,
  Share2,
  Trash2,
} from 'lucide-react';
import { RecipeCover } from '../../components/recipe/RecipeCover';
import type { Recipe } from '../../types';

interface Props {
  recipe: Recipe;
  onEdit: () => void;
  onViewOriginal: () => void;
  onShare: () => void;
  onDelete: () => void;
}

/** Cover image with the title/source overlay and the kebab options menu. */
export function RecipeHero({ recipe, onEdit, onViewOriginal, onShare, onDelete }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  return (
    <RecipeCover recipe={recipe}>
      {/* Kebab menu — top right overlay */}
      <div className="absolute top-3 right-3" ref={menuRef}>
        <button
          onClick={() => setMenuOpen((v) => !v)}
          className="w-8 h-8 rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center transition-colors"
          aria-label="More options"
        >
          <MoreVertical size={16} />
        </button>

        {menuOpen && (
          <div className="absolute right-0 top-10 bg-white rounded-xl shadow-lg border border-slate-100 py-1 min-w-[200px] z-50">
            <button
              onClick={() => { onEdit(); setMenuOpen(false); }}
              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-slate-700 whitespace-nowrap hover:bg-slate-50 transition-colors"
            >
              <Edit size={14} /> Edit recipe
            </button>

            {recipe.originalImage && (
              <button
                onClick={() => { onViewOriginal(); setMenuOpen(false); }}
                className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-slate-700 whitespace-nowrap hover:bg-slate-50 transition-colors"
              >
                <ScanText size={14} /> View original image
              </button>
            )}

            <button
              onClick={() => { onShare(); setMenuOpen(false); }}
              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-slate-700 whitespace-nowrap hover:bg-slate-50 transition-colors"
            >
              <Share2 size={14} /> Share recipe
            </button>

            <div className="my-1 border-t border-slate-100" />

            <button
              onClick={() => { setMenuOpen(false); onDelete(); }}
              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-red-600 whitespace-nowrap hover:bg-red-50 transition-colors"
            >
              <Trash2 size={14} /> Delete recipe
            </button>
          </div>
        )}
      </div>
    </RecipeCover>
  );
}
