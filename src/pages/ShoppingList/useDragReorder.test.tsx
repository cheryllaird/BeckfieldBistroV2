import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useDragReorder } from './useDragReorder';

const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
const ids = (list: { id: string }[]) => list.map((i) => i.id);

describe('useDragReorder', () => {
  it('previews the move while dragging and reports it once on drop', () => {
    const onReorder = vi.fn();
    const { result } = renderHook(() => useDragReorder(items, onReorder));

    act(() => result.current.start('a'));
    expect(result.current.draggingId).toBe('a');
    expect(ids(result.current.preview)).toEqual(['a', 'b', 'c']);

    act(() => result.current.enter(2));
    expect(ids(result.current.preview)).toEqual(['b', 'c', 'a']);

    act(() => result.current.end());
    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(ids(onReorder.mock.calls[0][0])).toEqual(['b', 'c', 'a']);
    expect(result.current.draggingId).toBeNull();
    expect(result.current.preview).toBe(items);
  });

  it('does not report a drop on the starting position or without a target', () => {
    const onReorder = vi.fn();
    const { result } = renderHook(() => useDragReorder(items, onReorder));

    act(() => result.current.start('b'));
    act(() => result.current.end());
    act(() => result.current.start('b'));
    act(() => result.current.enter(1));
    act(() => result.current.end());

    expect(onReorder).not.toHaveBeenCalled();
  });

  it('finishes the drag on a window touchend or touchcancel, and ignores them when idle', () => {
    const onReorder = vi.fn();
    const { result } = renderHook(() => useDragReorder(items, onReorder));

    act(() => window.dispatchEvent(new Event('touchend')));
    expect(onReorder).not.toHaveBeenCalled();

    act(() => result.current.start('c'));
    act(() => result.current.enter(0));
    act(() => window.dispatchEvent(new Event('touchcancel')));
    expect(ids(onReorder.mock.calls[0][0])).toEqual(['c', 'a', 'b']);
    expect(result.current.draggingId).toBeNull();
  });
});
