import { describe, expect, it } from 'vite-plus/test';
import type { BlockMap } from './ranges.ts';
import { renderConflicts } from './render.ts';

function map(lines: readonly string[], blocks: Readonly<Record<string, [number, number]>>, body = 0): BlockMap {
  const entries = Object.entries(blocks).map(([path, [start, end]]) => [path, { start, end }] as const);
  return {
    lines,
    body: { start: body, end: lines.length - 1 },
    blocks: new Map(entries),
    parents: new Map(entries.map(([path]) => [path, ''])),
  };
}

const style = { markerSize: 7, note: '(n)' };

describe('renderConflicts', () => {
  it('grows a region whose sides do not reproduce their texts up to the whole file', () => {
    const current = map(['H', 'a: 1'], { '/a': [1, 1] }, 1);
    const base = map(['X', 'a: 0'], { '/a': [1, 1] }, 1);
    const rendered = renderConflicts({
      current,
      base,
      incoming: base,
      anchors: [{ anchor: '/a', derived: false }],
      ...style,
    });
    expect(rendered.text).toBe('<<<<<<< current\nH\na: 1\n||||||| base\nX\na: 0\n=======\nX\na: 0\n>>>>>>> incoming\n');
    expect(rendered.spans).toEqual([{ start: 1, end: 10 }]);
  });

  it('merges blocks that start together and grows a region whose trailing lines differ', () => {
    const current = map(['a: 1', 'b: 1'], { '/a': [0, 0], '/b': [1, 1] });
    const incoming = map(['a: 2', 'b: 2', 'c: 3'], { '/a': [0, 0], '/b': [1, 1], '/c': [2, 2] });
    const rendered = renderConflicts({
      current,
      base: current,
      incoming,
      anchors: [
        { anchor: '/a', derived: true },
        { anchor: '', derived: false },
      ],
      ...style,
    });
    expect(rendered.text).toBe(
      '<<<<<<< current (n)\na: 1\nb: 1\n||||||| base\na: 1\nb: 1\n=======\na: 2\nb: 2\nc: 3\n>>>>>>> incoming (n)\n',
    );
  });

  it('grows the last region when the lines after it differ', () => {
    const current = map(['a: 1', 'z: 1'], { '/a': [0, 0], '/z': [1, 1] });
    const base = map(['a: 0', 'z: 0'], { '/a': [0, 0], '/z': [1, 1] });
    const rendered = renderConflicts({
      current,
      base,
      incoming: current,
      anchors: [{ anchor: '/a', derived: false }],
      ...style,
    });
    expect(rendered.text).toBe(
      '<<<<<<< current\na: 1\nz: 1\n||||||| base\na: 0\nz: 0\n=======\na: 1\nz: 1\n>>>>>>> incoming\n',
    );
  });

  it('grows only the failing region (here up to the body, which then holds both)', () => {
    const current = map(['a: 1', 'x: 0', 'b: 1', 'z: 1'], { '/a': [0, 0], '/x': [1, 1], '/b': [2, 2], '/z': [3, 3] });
    const base = map(['a: 0', 'x: 0', 'b: 0', 'z: 0'], { '/a': [0, 0], '/x': [1, 1], '/b': [2, 2], '/z': [3, 3] });
    const rendered = renderConflicts({
      current,
      base,
      incoming: current,
      anchors: [
        { anchor: '/a', derived: false },
        { anchor: '/b', derived: false },
      ],
      ...style,
    });
    expect(rendered.spans).toEqual([
      { start: 1, end: 16 },
      { start: 1, end: 16 },
    ]);
  });

  it('keeps separate regions apart and climbs to an ancestor present in current', () => {
    const current = map(['a: 1', 'x: 0', 'b: 1'], { '/a': [0, 0], '/x': [1, 1], '/b': [2, 2] });
    const incoming = map(['a: 2', 'x: 0', 'b: 2'], { '/a': [0, 0], '/x': [1, 1], '/b': [2, 2], '/b/c': [2, 2] });
    const rendered = renderConflicts({
      current,
      base: current,
      incoming,
      anchors: [
        { anchor: '/a', derived: false },
        { anchor: '/b/c', derived: false },
      ],
      ...style,
    });
    expect(rendered.spans).toEqual([
      { start: 1, end: 7 },
      { start: 9, end: 15 },
    ]);
  });
});
