import { useRef, useState, useCallback, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { Button } from './ui/Button';

interface CropRect {
  x: number; // percentage 0–100 of displayed image
  y: number;
  w: number;
  h: number;
}

type HandleMode = 'move' | 'nw' | 'ne' | 'sw' | 'se';

interface DragState {
  mode: HandleMode;
  startClientX: number;
  startClientY: number;
  startCrop: CropRect;
}

/**
 * Two ways to confirm the crop, e.g. "Create recipe" (primary) or "Add next
 * page" (secondary). Cancel then moves to a close button at the top.
 */
export interface CropChoice {
  hint?: string;
  primary: { label: string; icon?: ReactNode };
  /** Omit when there's only one way forward (e.g. the last page allowed). */
  secondary?: { label: string; icon?: ReactNode; onConfirm: (croppedDataUrl: string) => void };
}

interface Props {
  src: string;
  /** Called by the confirm button, or by the primary choice when `choice` is set. */
  onConfirm: (croppedDataUrl: string) => void;
  onCancel: () => void;
  /** Label for the single confirm button (default "Accept"). Ignored with `choice`. */
  confirmLabel?: string;
  choice?: CropChoice;
}

const MIN_PCT = 10;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const CORNERS = [
  { id: 'nw' as const, style: { top: -8, left: -8 }, cursor: 'nw-resize' },
  { id: 'ne' as const, style: { top: -8, right: -8 }, cursor: 'ne-resize' },
  { id: 'sw' as const, style: { bottom: -8, left: -8 }, cursor: 'sw-resize' },
  { id: 'se' as const, style: { bottom: -8, right: -8 }, cursor: 'se-resize' },
];

export function ImageCropper({ src, onConfirm, onCancel, confirmLabel = 'Accept', choice }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const cropRef = useRef<CropRect>({ x: 5, y: 5, w: 90, h: 90 });
  const [crop, setCrop] = useState<CropRect>({ x: 5, y: 5, w: 90, h: 90 });
  useLayoutEffect(() => {
    cropRef.current = crop;
  });

  const onHandleDown = useCallback((e: React.PointerEvent, mode: HandleMode) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCrop: { ...cropRef.current },
    };
  }, []);

  const onMove = useCallback((e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const el = containerRef.current;
    if (!el) return;
    const { width: cw, height: ch } = el.getBoundingClientRect();
    const dx = ((e.clientX - drag.startClientX) / cw) * 100;
    const dy = ((e.clientY - drag.startClientY) / ch) * 100;
    const { x, y, w, h } = drag.startCrop;

    setCrop(() => {
      switch (drag.mode) {
        case 'move':
          return { x: clamp(x + dx, 0, 100 - w), y: clamp(y + dy, 0, 100 - h), w, h };
        case 'nw': {
          const nx = clamp(x + dx, 0, x + w - MIN_PCT);
          const ny = clamp(y + dy, 0, y + h - MIN_PCT);
          return { x: nx, y: ny, w: w - (nx - x), h: h - (ny - y) };
        }
        case 'ne': {
          const ny = clamp(y + dy, 0, y + h - MIN_PCT);
          return { x, y: ny, w: clamp(w + dx, MIN_PCT, 100 - x), h: h - (ny - y) };
        }
        case 'sw': {
          const nx = clamp(x + dx, 0, x + w - MIN_PCT);
          return { x: nx, y, w: w - (nx - x), h: clamp(h + dy, MIN_PCT, 100 - y) };
        }
        case 'se':
          return { x, y, w: clamp(w + dx, MIN_PCT, 100 - x), h: clamp(h + dy, MIN_PCT, 100 - y) };
      }
    });
  }, []);

  const onUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  const applyCrop = (done: (croppedDataUrl: string) => void = onConfirm) => {
    const img = imgRef.current;
    if (!img) return;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((crop.w / 100) * nw);
    canvas.height = Math.round((crop.h / 100) * nh);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(
      img,
      (crop.x / 100) * nw,
      (crop.y / 100) * nh,
      (crop.w / 100) * nw,
      (crop.h / 100) * nh,
      0,
      0,
      canvas.width,
      canvas.height
    );
    done(canvas.toDataURL('image/jpeg', 0.92));
  };

  // The image area uses a CSS grid wrapper so the containerRef div
  // sizes itself to the image content rather than stretching to fill width.
  // This ensures crop percentages map correctly to displayed image pixels.
  const ui = (
    <div className="fixed inset-0 z-[200] bg-black flex flex-col overflow-hidden">
      <div className="shrink-0 relative flex items-center justify-center min-h-11">
        <p className="text-white/70 text-xs text-center">Drag handles to crop</p>
        {choice && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="absolute right-0 top-0 w-11 h-11 flex items-center justify-center text-white/80 hover:text-white"
          >
            <X size={20} />
          </button>
        )}
      </div>

      {/* grid wrapper: centres the container and lets it shrink to image size */}
      <div
        style={{ flex: '1 1 0', minHeight: 0, display: 'grid', placeItems: 'center', overflow: 'hidden' }}
      >
        <div
          ref={containerRef}
          className="relative select-none touch-none"
          style={{ lineHeight: 0 }}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerLeave={onUp}
        >
          <img
            ref={imgRef}
            src={src}
            alt="Crop preview"
            style={{
              display: 'block',
              maxWidth: '100vw',
              maxHeight: choice ? 'calc(100dvh - 13rem)' : 'calc(100dvh - 8rem)',
              width: 'auto',
              height: 'auto',
            }}
            draggable={false}
          />

          {/* Dimmed areas outside crop */}
          <div className="absolute inset-0 pointer-events-none overflow-hidden">
            <div className="absolute bg-black/55" style={{ top: 0, left: 0, right: 0, height: `${crop.y}%` }} />
            <div className="absolute bg-black/55" style={{ bottom: 0, left: 0, right: 0, top: `${crop.y + crop.h}%` }} />
            <div className="absolute bg-black/55" style={{ top: `${crop.y}%`, left: 0, width: `${crop.x}%`, height: `${crop.h}%` }} />
            <div className="absolute bg-black/55" style={{ top: `${crop.y}%`, right: 0, left: `${crop.x + crop.w}%`, height: `${crop.h}%` }} />
          </div>

          {/* Crop rectangle */}
          <div
            className="absolute border-2 border-white cursor-move"
            style={{ left: `${crop.x}%`, top: `${crop.y}%`, width: `${crop.w}%`, height: `${crop.h}%` }}
            onPointerDown={(e) => onHandleDown(e, 'move')}
          >
            {/* Rule-of-thirds grid */}
            <div className="absolute inset-0 pointer-events-none">
              <div className="absolute left-0 right-0 border-t border-white/30" style={{ top: '33.33%' }} />
              <div className="absolute left-0 right-0 border-t border-white/30" style={{ top: '66.66%' }} />
              <div className="absolute top-0 bottom-0 border-l border-white/30" style={{ left: '33.33%' }} />
              <div className="absolute top-0 bottom-0 border-l border-white/30" style={{ left: '66.66%' }} />
            </div>

            {/* Corner handles */}
            {CORNERS.map(({ id, style, cursor }) => (
              <div
                key={id}
                className="absolute w-6 h-6 bg-white rounded-sm shadow-md"
                style={{ ...style, cursor, position: 'absolute' }}
                onPointerDown={(e) => onHandleDown(e, id)}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Action buttons */}
      {choice ? (
        <div className="shrink-0 flex flex-col gap-2 px-6 pt-3 pb-4">
          {choice.hint && <p className="text-white/70 text-xs text-center">{choice.hint}</p>}
          <Button fullWidth onClick={() => applyCrop()}>
            {choice.primary.icon} {choice.primary.label}
          </Button>
          {choice.secondary && (
            <Button variant="secondary" fullWidth onClick={() => applyCrop(choice.secondary?.onConfirm)}>
              {choice.secondary.icon} {choice.secondary.label}
            </Button>
          )}
        </div>
      ) : (
        <div className="shrink-0 flex gap-3 px-6 py-4">
          <Button variant="secondary" fullWidth onClick={onCancel}>
            <X size={14} /> Cancel
          </Button>
          <Button fullWidth onClick={() => applyCrop()}>
            <Check size={14} /> {confirmLabel}
          </Button>
        </div>
      )}
    </div>
  );

  return createPortal(ui, document.body);
}
