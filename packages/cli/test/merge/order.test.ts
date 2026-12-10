import { describe, expect, it } from 'vite-plus/test';
import { mergeOrder, type OrderInput } from '../../src/merge/order.ts';

function input(patch: Partial<OrderInput<number>>): OrderInput<number> {
  const ids = ['a', 'b', 'c', 'x', 'y', 'z'];
  return {
    base: ['a', 'b', 'c'],
    current: ['a', 'b', 'c'],
    incoming: ['a', 'b', 'c'],
    kept: new Map(ids.map((id, index) => [id, index])),
    onReorder: () => 'current',
    ...patch,
  };
}

const ids = (result: ReturnType<typeof mergeOrder<number>>): string[] => result.order.map(([id]) => id);

describe('mergeOrder', () => {
  it('keeps insertions after the member they followed, current first at the same place', () => {
    const result = mergeOrder(input({ current: ['x', 'a', 'b', 'c'], incoming: ['y', 'a', 'b', 'z', 'c'] }));
    expect(ids(result)).toEqual(['x', 'y', 'a', 'b', 'z', 'c']);
    expect(result.collisions).toEqual([{ current: ['x'], incoming: ['y'] }]);
  });

  it('follows the side that reordered; both reordered the same way; a conflicting reorder asks', () => {
    expect(ids(mergeOrder(input({ current: ['b', 'a', 'c'] })))).toEqual(['b', 'a', 'c']);
    expect(ids(mergeOrder(input({ incoming: ['c', 'b', 'a'] })))).toEqual(['c', 'b', 'a']);
    expect(ids(mergeOrder(input({ current: ['c', 'b', 'a'], incoming: ['c', 'b', 'a'] })))).toEqual(['c', 'b', 'a']);
    const asked: string[] = [];
    const result = mergeOrder(
      input({
        current: ['b', 'a', 'c'],
        incoming: ['a', 'c', 'b'],
        onReorder: () => {
          asked.push('reorder');
          return 'incoming';
        },
      }),
    );
    expect(ids(result)).toEqual(['a', 'c', 'b']);
    expect(asked).toEqual(['reorder']);
  });

  it('places a member kept only from the base, and one both sides inserted at different places once', () => {
    const kept = new Map([
      ['a', 0],
      ['b', 1],
      ['x', 2],
    ]);
    const result = mergeOrder(input({ base: ['a', 'b'], current: ['a'], incoming: ['a', 'x'], kept }));
    expect(ids(result)).toEqual(['a', 'x', 'b']);
    const twice = mergeOrder(input({ current: ['x', 'a', 'b', 'c'], incoming: ['a', 'b', 'c', 'x'] }));
    expect(ids(twice)).toEqual(['x', 'a', 'b', 'c']);
  });
});
