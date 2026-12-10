import { describe, expect, it } from 'vite-plus/test';
import { containerEntries, getOr, optional, pushTo, zip } from '../../src/util/index.ts';

describe('optional', () => {
  it('adds a member only for a defined value', () => {
    expect(optional('a', undefined)).toEqual({});
    expect(Object.keys(optional('a', undefined))).toEqual([]);
    expect(optional('a', null)).toEqual({ a: null });
    expect({ ...optional('a', 0), ...optional('b', '') }).toEqual({ a: 0, b: '' });
  });
});

describe('getOr and containerEntries', () => {
  it('reads map entries with a fallback', () => {
    const map = new Map([['a', 1]]);
    expect(getOr(map, 'a', 0)).toBe(1);
    expect(getOr(map, 'b', 0)).toBe(0);
  });

  it('lists the entries of JSON containers', () => {
    expect(containerEntries(['x', 'y'])).toEqual([
      [0, 'x'],
      [1, 'y'],
    ]);
    expect(containerEntries({ a: 1 })).toEqual([['a', 1]]);
    expect(containerEntries('x')).toEqual([]);
  });
});

describe('zip', () => {
  it('pairs elements up to the shorter array', () => {
    expect(zip([1, 2, 3], ['a', 'b'])).toEqual([
      [1, 'a'],
      [2, 'b'],
    ]);
    expect(zip([1], ['a', 'b'])).toEqual([[1, 'a']]);
  });
});

describe('pushTo', () => {
  it('appends to the list of a key', () => {
    const map = new Map<string, number[]>();
    pushTo(map, 'a', 1);
    pushTo(map, 'a', 2);
    expect(map.get('a')).toEqual([1, 2]);
  });
});
