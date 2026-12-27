import { X } from 'lucide-react';
import { InAppBrowserNotice } from '../../components/InAppBrowserNotice';
import { Button } from '../../components/ui/Button';
import { ModalPortal } from '../../components/ui/ModalPortal';

interface Props {
  onClose: () => void;
  /** Sign in here anyway, in case the browser was wrongly taken for another app's. */
  onContinue: () => void;
}

export function OpenInBrowserModal({ onClose, onContinue }: Props) {
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={onClose} />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="open-in-browser-title"
          className="relative z-10 w-full max-w-sm bg-white rounded-2xl p-5 shadow-xl flex flex-col gap-3 animate-slide-up"
        >
          <div className="flex items-center justify-between">
            <h2 id="open-in-browser-title" className="text-base font-semibold text-slate-800">Open in your browser to save</h2>
            <button onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Close">
              <X size={18} />
            </button>
          </div>
          <InAppBrowserNotice url={window.location.href} />
          <Button variant="ghost" fullWidth onClick={onContinue}>Try signing in here anyway</Button>
        </div>
      </div>
    </ModalPortal>
  );
}
