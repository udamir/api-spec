/** Replaced list elements: base elements both sides removed, with what each side inserted in their place. */
import { describe, expect, it } from 'vite-plus/test';
import { replacements, type Element } from '../../src/merge/replaced.ts';

function list(...ids: readonly string[]): Element[] {
  return ids.map((id) => [id, id]);
}

describe('replacements', () => {
  it('finds a removal against a replacement and two different replacements, between kept anchors', () => {
    expect(replacements({ base: list('a', 'b', 'c'), current: list('a', 'x', 'c'), incoming: list('a', 'c') })).toEqual(
      [{ removed: [['b', 'b']], current: [['x', 'x']], incoming: [] }],
    );
    expect(replacements({ base: list('b'), current: list('x'), incoming: list('y', 'z') })).toEqual([
      { removed: [['b', 'b']], current: [['x', 'x']], incoming: list('y', 'z') },
    ]);
  });

  it('finds nothing for the same replacement, a removal on one side only, or removals without insertions', () => {
    expect(replacements({ base: list('a', 'b'), current: list('a', 'x'), incoming: list('a', 'x') })).toEqual([]);
    expect(replacements({ base: list('a', 'b'), current: list('a', 'x'), incoming: list('a', 'b') })).toEqual([]);
    expect(replacements({ base: list('a', 'b'), current: list('a'), incoming: list('a') })).toEqual([]);
    expect(replacements({ base: list('a'), current: list('a', 'x'), incoming: list('a', 'y') })).toEqual([]);
  });
});
