import { describe, expect, it } from 'vite-plus/test';
import { PAIRING_LIMIT, createEquality, pairElements, similarity } from '../../src/merge/similar.ts';

describe('createEquality', () => {
  it('compares structure, key order included; absent equals only absent', () => {
    const { eq } = createEquality();
    const shared = { a: [1, 'x', null, true] };
    expect(eq({ a: [1, 'x', null, true] }, shared)).toBe(true);
    expect(eq(shared, shared)).toBe(true);
    expect(eq({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
    expect(eq('1', 1)).toBe(false);
    expect(eq(undefined, undefined)).toBe(true);
    expect(eq(undefined, null)).toBe(false);
    expect(eq(null, undefined)).toBe(false);
  });
});

describe('similarity', () => {
  it('is the Jaccard index of leaves with their values', () => {
    expect(similarity({ a: 1, b: 2 }, { a: 1, b: 2 })).toBe(1);
    expect(similarity({ a: 1, b: 2 }, { a: 1, b: 3 })).toBeCloseTo(1 / 3);
    expect(similarity({}, [])).toBe(0);
    expect(similarity({ a: {} }, { a: {} })).toBe(1);
  });
});

describe('pairElements', () => {
  const base = [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }];

  it('pairs keyed elements with the same location only', () => {
    const renamed = [{ name: 'size', in: 'query', schema: { type: 'integer', maximum: 100 } }];
    expect(pairElements({ keyed: true, baseIds: ['l'], base, sideIds: ['s'], side: renamed })).toEqual([
      { base: 0, side: 0, baseId: 'l', sideId: 's', score: 0.6 },
    ]);
    const moved = [{ name: 'limit', in: 'header', schema: { type: 'integer', maximum: 100 } }];
    expect(pairElements({ keyed: true, baseIds: ['l'], base, sideIds: ['h'], side: moved })).toEqual([]);
    expect(pairElements({ keyed: true, baseIds: ['x'], base: [1], sideIds: ['y'], side: [1] })).toHaveLength(1);
  });

  it('pairs sequence elements between the same matched neighbours, best score first', () => {
    const a = { type: 'object', properties: { x: { type: 'string' }, y: { type: 'string' } } };
    const b = { type: 'object', properties: { x: { type: 'string' }, y: { type: 'string' }, z: { type: 'string' } } };
    const c = { type: 'object', properties: { x: { type: 'string' }, y: { type: 'integer' } } };
    const pairs = pairElements({
      keyed: false,
      baseIds: ['k', 'a'],
      base: [1, a],
      sideIds: ['k', 'c', 'b'],
      side: [1, c, b],
    });
    expect(pairs.map((pair) => [pair.baseId, pair.sideId])).toEqual([['a', 'b']]);
    const tie = pairElements({ keyed: false, baseIds: ['p', 'q'], base: [a, a], sideIds: ['r', 's'], side: [b, b] });
    expect(tie.map((pair) => [pair.baseId, pair.sideId])).toEqual([
      ['p', 'r'],
      ['q', 's'],
    ]);
    const apart = pairElements({ keyed: false, baseIds: ['a', 'k'], base: [a, 1], sideIds: ['k', 'b'], side: [1, b] });
    expect(apart).toEqual([]);
  });

  it('does not pair large rewrites', () => {
    const count = Math.ceil(Math.sqrt(PAIRING_LIMIT)) + 1;
    const ids = (prefix: string): string[] => Array.from({ length: count }, (_value, index) => `${prefix}${index}`);
    const items = Array.from({ length: count }, (_value, index) => ({ index }));
    expect(pairElements({ keyed: false, baseIds: ids('b'), base: items, sideIds: ids('s'), side: items })).toEqual([]);
  });
});
