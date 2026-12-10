import fc from 'fast-check';
import { jsonArbitrary } from '../support/json.ts';
import { describe, expect, it } from 'vite-plus/test';
import { clone, deepEqual, deepEqualOrdered, deepFreeze, isJsonObject } from '../../src/util/index.ts';

describe('clone', () => {
  it('copies deeply and keeps order and __proto__ keys', () => {
    const source: unknown = JSON.parse('{"b":[1,{"c":2}],"__proto__":{"x":1},"a":null}');
    if (!isJsonObject(source)) throw new Error('fixture');
    const copy = clone(source);
    expect(copy).toEqual(source);
    expect(copy).not.toBe(source);
    expect(Object.keys(copy)).toEqual(['b', '__proto__', 'a']);
  });

  it('round-trips arbitrary JSON', () => {
    fc.assert(fc.property(jsonArbitrary(), (value) => deepEqual(clone(value), value)));
  });
});

describe('deepEqual', () => {
  it('ignores member order but not array order', () => {
    expect(deepEqual({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(deepEqual([1, 2], [2, 1])).toBe(false);
    expect(deepEqual([1], [1, 2])).toBe(false);
    expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(deepEqual({ a: 1 }, { b: 1 })).toBe(false);
    expect(deepEqual({ a: 1 }, [1])).toBe(false);
    expect(deepEqual([1], { 0: 1 })).toBe(false);
    expect(deepEqual(1, '1')).toBe(false);
    expect(deepEqual(null, null)).toBe(true);
  });

  it('deepEqualOrdered also compares member order', () => {
    expect(deepEqualOrdered({ a: 1, b: 2 }, { a: 1, b: 2 })).toBe(true);
    expect(deepEqualOrdered({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
  });
});

describe('deepFreeze', () => {
  it('freezes nested containers', () => {
    const value = deepFreeze({ a: [{ b: 1 }] });
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.a)).toBe(true);
    expect(Object.isFrozen(value.a[0])).toBe(true);
    expect(deepFreeze('x')).toBe('x');
  });
});
