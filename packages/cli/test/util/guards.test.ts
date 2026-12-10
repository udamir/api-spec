import { describe, expect, it } from 'vite-plus/test';
import {
  MAX_JSON_DEPTH,
  getArray,
  getObject,
  getProp,
  getString,
  hasOwn,
  isBoolean,
  isFiniteNumber,
  isJson,
  isJsonArray,
  isJsonObject,
  isJsonPrimitive,
  isString,
  objectFromEntries,
  setOwn,
  type Json,
  type MutableJsonObject,
} from '../../src/util/index.ts';

describe('primitive guards', () => {
  it('accept only their type', () => {
    expect(isString('x')).toBe(true);
    expect(isString(1)).toBe(false);
    expect(isFiniteNumber(1.5)).toBe(true);
    expect(isFiniteNumber(Number.NaN)).toBe(false);
    expect(isFiniteNumber(Infinity)).toBe(false);
    expect(isBoolean(false)).toBe(true);
    expect(isBoolean(0)).toBe(false);
    expect(isJsonPrimitive(null)).toBe(true);
    expect(isJsonPrimitive(undefined)).toBe(false);
  });
});

describe('isJsonObject / isJsonArray', () => {
  it('accepts plain and null-prototype objects only', () => {
    expect(isJsonObject({})).toBe(true);
    expect(isJsonObject(Object.create(null))).toBe(true);
    expect(isJsonObject([])).toBe(false);
    expect(isJsonObject(null)).toBe(false);
    expect(isJsonObject(new Date(0))).toBe(false);
    expect(isJsonObject('x')).toBe(false);
    expect(isJsonArray([])).toBe(true);
    expect(isJsonArray({})).toBe(false);
  });
});

describe('isJson', () => {
  it('checks nested values deeply', () => {
    expect(isJson({ a: [1, 'x', null, { b: true }] })).toBe(true);
    expect(isJson({ a: [1, undefined] })).toBe(false);
    expect(isJson({ a: () => 1 })).toBe(false);
    expect(isJson({ a: Number.NaN })).toBe(false);
    expect(isJson(new Map())).toBe(false);
  });

  it('rejects values nested deeper than the limit', () => {
    let deep: Json = 1;
    for (let i = 0; i <= MAX_JSON_DEPTH; i++) deep = [deep];
    expect(isJson(deep)).toBe(false);
  });
});

describe('own-property accessors', () => {
  const object: Json = { s: 'x', o: { a: 1 }, l: [1], n: 1 };

  it('return typed members or undefined', () => {
    if (!isJsonObject(object)) throw new Error('fixture');
    expect(getString(object, 's')).toBe('x');
    expect(getString(object, 'n')).toBeUndefined();
    expect(getObject(object, 'o')).toEqual({ a: 1 });
    expect(getObject(object, 's')).toBeUndefined();
    expect(getArray(object, 'l')).toEqual([1]);
    expect(getArray(object, 'o')).toBeUndefined();
    expect(hasOwn(object, 's')).toBe(true);
  });

  it('never return inherited members', () => {
    if (!isJsonObject(object)) throw new Error('fixture');
    expect(getProp(object, 'constructor')).toBeUndefined();
    expect(getProp(object, 'toString')).toBeUndefined();
    expect(hasOwn(object, 'toString')).toBe(false);
  });
});

describe('setOwn / objectFromEntries', () => {
  it('keeps __proto__ as an own data property', () => {
    const target: MutableJsonObject = {};
    setOwn(target, '__proto__', { polluted: true });
    expect(Object.keys(target)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(target)).toBe(Object.prototype);
    const built = objectFromEntries([
      ['b', 1],
      ['__proto__', 2],
      ['a', 3],
    ]);
    expect(Object.keys(built)).toEqual(['b', '__proto__', 'a']);
    expect(getProp(built, '__proto__')).toBe(2);
  });
});
