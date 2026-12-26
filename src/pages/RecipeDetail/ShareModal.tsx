import { useState } from 'react';
import { Mail, X } from 'lucide-react';
import type { Recipe } from '../../types';
import { ModalPortal } from '../../components/ui/ModalPortal';
import { EmailSharePanel } from './EmailSharePanel';
import { PublicLinkPanel } from './PublicLinkPanel';

interface Props {
  recipe: Recipe;
  onClose: () => void;
}

/** One link for everyone, with a private send to one person's library underneath (ADR 0028). */
export function ShareModal({ recipe, onClose }: Props) {
  const [byEmail, setByEmail] = useState(false);

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={onClose} />
        <div className="relative z-10 w-full max-w-sm bg-white rounded-2xl p-5 shadow-xl flex flex-col animate-slide-up">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-slate-800">Share recipe</h3>
            <button onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Close">
              <X size={18} />
            </button>
          </div>

          <p className="text-xs text-slate-500 mb-3">
            Sharing: <strong>{recipe.title}</strong>
          </p>

          <PublicLinkPanel recipe={recipe} />

          <div className="border-t border-slate-100 mt-4 pt-3">
            {byEmail ? (
              <EmailSharePanel recipe={recipe} onDone={onClose} />
            ) : (
              <button
                onClick={() => setByEmail(true)}
                className="flex items-center justify-center gap-2 w-full min-h-11 text-sm font-medium text-slate-600 hover:text-slate-800"
              >
                <Mail size={14} aria-hidden /> Send privately by email instead
              </button>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
