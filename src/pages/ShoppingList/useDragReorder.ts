import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Moves the item at `from` to `to`, returning a new array. */
const moveItem = <T>(items: readonly T[], from: number, to: number): T[] => {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
};

/**
 * Drag-to-reorder state for a list of items, shared by mouse (HTML5 drag) and
 * touch (grip) dragging. `preview` is the list as it would look if dropped now;
 * `onReorder` runs once, on drop, only when the item actually moved.
 */
export function useDragReorder<T extends { id: string }>(
  items: T[],
  onReorder: (next: T[]) => void,
) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  // Refs mirror the state so drop handlers read the latest values even when
  // they fire before React re-renders.
  const draggingIdRef = useRef<string | null>(null);
  const dropTargetIndexRef = useRef<number | null>(null);

  const start = (itemId: string) => {
    setDraggingId(itemId);
    draggingIdRef.current = itemId;
  };

  const enter = (index: number) => {
    setDropTargetIndex(index);
    dropTargetIndexRef.current = index;
  };

  const end = () => {
    const itemId = draggingIdRef.current;
    const targetIndex = dropTargetIndexRef.current;
    // Clear visual state first so the item never stays looking dragged.
    setDraggingId(null);
    setDropTargetIndex(null);
    draggingIdRef.current = null;
    dropTargetIndexRef.current = null;
    if (itemId && targetIndex !== null) {
      const sourceIndex = items.findIndex((i) => i.id === itemId);
      if (sourceIndex !== -1 && sourceIndex !== targetIndex) {
        onReorder(moveItem(items, sourceIndex, targetIndex));
      }
    }
  };

  const endRef = useRef(end);
  useLayoutEffect(() => {
    endRef.current = end;
  });

  // Guaranteed fallback: clear drag state on any window-level touch end,
  // in case mobile browsers consume touchend before it reaches the hook's listeners.
  useEffect(() => {
    const onGlobalTouchEnd = () => {
      if (draggingIdRef.current !== null) endRef.current();
    };
    window.addEventListener('touchend', onGlobalTouchEnd);
    window.addEventListener('touchcancel', onGlobalTouchEnd);
    return () => {
      window.removeEventListener('touchend', onGlobalTouchEnd);
      window.removeEventListener('touchcancel', onGlobalTouchEnd);
    };
  }, []);

  const preview = (() => {
    if (!draggingId || dropTargetIndex === null) return items;
    const sourceIndex = items.findIndex((i) => i.id === draggingId);
    if (sourceIndex === -1 || sourceIndex === dropTargetIndex) return items;
    return moveItem(items, sourceIndex, dropTargetIndex);
  })();

  return { draggingId, preview, start, enter, end };
}
