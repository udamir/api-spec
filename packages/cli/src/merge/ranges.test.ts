import { Scalar } from 'yaml';
import { describe, expect, it } from 'vite-plus/test';
import { blockMap, lineAt, rangeStart } from './ranges.ts';

describe('blockMap', () => {
  it('gives each entry its lines, the comments above it at its indentation included', () => {
    const text = '# header\na:\n  # note\n  b: |\n    x\n    # not a comment\n  c: 1\nd:\n  - e\n  # f note\n  - f';
    const value = { a: { b: 'x\n# not a comment\n', c: 1 }, d: ['e', 'f'] };
    const map = blockMap(text, value, 'plain', true);
    expect(map.body).toEqual({ start: 1, end: 10 });
    expect(Object.fromEntries(map.blocks)).toEqual({
      '/a': { start: 1, end: 6 },
      '/a/b': { start: 2, end: 5 },
      '/a/c': { start: 6, end: 6 },
      '/d': { start: 7, end: 10 },
      '/d/0': { start: 8, end: 8 },
      '/d/1': { start: 9, end: 10 },
    });
    expect(map.parents.get('/a/b')).toBe('/a');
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
