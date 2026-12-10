import { describe, expect, it } from 'vite-plus/test';
import { lineMerge, markerBlock, mergeText } from '../../src/merge/text.ts';

describe('mergeText', () => {
  it('merges non-overlapping line edits and refuses overlapping ones', () => {
    expect(mergeText('a\nb\nc\nd', 'A\nb\nc\nd', 'a\nb\nc\nD')).toBe('A\nb\nc\nD');
    expect(mergeText('a\nb', 'x\nb', 'y\nb')).toBeUndefined();
    expect(mergeText('a\nb', 'x\nb', 'x\nb')).toBe('x\nb');
  });
});

describe('lineMerge', () => {
  const texts = { base: 'a\nb\nc\n', current: 'a\nB\nc\n', incoming: 'a\nb2\nc\n' };

  it('writes diff3 markers for overlapping changes', () => {
    expect(lineMerge(texts, { size: 7 }, false)).toEqual({
      text: 'a\n<<<<<<< current\nB\n||||||| base\nb\n=======\nb2\n>>>>>>> incoming\nc\n',
      clean: false,
    });
  });

  it('keeps the base lines in an inner merge', () => {
    expect(lineMerge(texts, { size: 7 }, true)).toEqual({ text: 'a\nb\nc\n', clean: true });
  });
});

describe('markerBlock', () => {
  it('appends a note to the opening and closing markers', () => {
    expect(markerBlock({ size: 3, note: '(n)' }, { current: ['c'], base: [], incoming: ['i'] })).toEqual([
      '<<< current (n)',
      'c',
      '||| base',
      '===',
      'i',
      '>>> incoming (n)',
    ]);
  });
});
