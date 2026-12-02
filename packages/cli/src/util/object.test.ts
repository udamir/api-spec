import { describe, expect, it } from 'vite-plus/test';
import { optional } from './index.ts';

describe('optional', () => {
  it('adds a member only for a defined value', () => {
    expect(optional('a', undefined)).toEqual({});
    expect(Object.keys(optional('a', undefined))).toEqual([]);
    expect(optional('a', null)).toEqual({ a: null });
    expect({ ...optional('a', 0), ...optional('b', '') }).toEqual({ a: 0, b: '' });
  });
});
