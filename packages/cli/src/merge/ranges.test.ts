import { Scalar } from 'yaml';
import { describe, expect, it } from 'vite-plus/test';
import { blockMap, lineAt, rangeStart, type BlockMap } from './ranges.ts';

function blocksOf(map: BlockMap, paths: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(paths.map((path) => [path, map.blocks.get(path)]));
}

const PATHS = ['/a', '/a/b', '/a/c', '/d', '/d/0', '/d/1'];

describe('blockMap', () => {
  it('gives each entry its lines, the comments above it at its indentation included', () => {
    const text = '# header\na:\n  # note\n  b: |\n    x\n    # not a comment\n  c: 1\nd:\n  - e\n  # f note\n  - f';
    const value = { a: { b: 'x\n# not a comment\n', c: 1 }, d: ['e', 'f'] };
    const map = blockMap(text, value, 'plain', true);
    expect(map.body).toEqual({ start: 1, end: 10 });
    expect(blocksOf(map, PATHS)).toEqual({
      '/a': { start: 1, end: 6 },
      '/a/b': { start: 2, end: 5 },
      '/a/c': { start: 6, end: 6 },
      '/d': { start: 7, end: 10 },
      '/d/0': { start: 8, end: 8 },
      '/d/1': { start: 9, end: 10 },
    });
  });

  it('finds the blocks of a canonical text on demand, the same as a full walk would', () => {
    const text = '# header\na:\n  b: |\n    x\n    y\n  c: 1\nd:\n  - e\n  - f\n';
    const value = { a: { b: 'x\ny\n', c: 1 }, d: ['e', 'f'] };
    const map = blockMap(text, value, 'plain', true);
    expect(map.body).toEqual({ start: 1, end: 8 });
    expect(blocksOf(map, [...PATHS, '/a/missing', '/d/7', ''])).toEqual({
      '/a': { start: 1, end: 5 },
      '/a/b': { start: 2, end: 4 },
      '/a/c': { start: 5, end: 5 },
      '/d': { start: 6, end: 8 },
      '/d/0': { start: 7, end: 7 },
      '/d/1': { start: 8, end: 8 },
      '/a/missing': undefined,
      '/d/7': undefined,
      '': undefined,
    });
    expect(map.blocks.has('/a/c')).toBe(true);
    expect(map.blocks.has('/x')).toBe(false);
    const plain = blockMap('a: 1\n', { a: 1 }, 'plain', false);
    expect(plain.blocks.get('/a')).toEqual({ start: 0, end: 0 });
  });
});

describe('helpers', () => {
  it('lineAt is empty outside the text; rangeStart is 0 without a range', () => {
    expect(lineAt(['a'], 0)).toBe('a');
    expect(lineAt(['a'], 1)).toBe('');
    expect(rangeStart(null)).toBe(0);
    expect(rangeStart(new Scalar(1))).toBe(0);
  });
});
