import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { canonicalJson, codePointCompare, objectFromEntries, sha256, sortCodePoint } from '../../src/util/index.ts';

function codePoints(text: string): number[] {
  const out: number[] = [];
  for (const char of text) out.push(char.codePointAt(0) ?? 0);
  return out;
}

function referenceCompare(a: string, b: string): number {
  const x = codePoints(a);
  const y = codePoints(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

describe('codePointCompare', () => {
  it('orders by code point, not by UTF-16 unit or locale', () => {
    expect(codePointCompare('a', 'a')).toBe(0);
    expect(codePointCompare('B', 'a')).toBeLessThan(0);
    expect(codePointCompare('ab', 'a')).toBeGreaterThan(0);
    // U+FF5E (BMP, above surrogates) sorts before U+1F600 (astral) by code point, though not by UTF-16 unit
    expect(codePointCompare('～', '\u{1f600}')).toBeLessThan(0);
    expect(codePointCompare('\u{1f600}', '～')).toBeGreaterThan(0);
    expect(codePointCompare('é', 'z')).toBeGreaterThan(0);
  });

  it('agrees in sign with a code-point reference on arbitrary strings', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme' }), fc.string({ unit: 'grapheme' }), (a, b) => {
        expect(Math.sign(codePointCompare(a, b))).toBe(Math.sign(referenceCompare(a, b)));
      }),
    );
  });
});

describe('sortCodePoint', () => {
  it('sorts strings and keyed items without mutating the input', () => {
    const input = ['b', 'a', 'C'];
    expect(sortCodePoint(input)).toEqual(['C', 'a', 'b']);
    expect(input).toEqual(['b', 'a', 'C']);
    expect(sortCodePoint([{ k: 'y' }, { k: 'x' }], (item) => item.k)).toEqual([{ k: 'x' }, { k: 'y' }]);
  });
});

describe('canonicalJson', () => {
  it('sorts members by code point and drops whitespace', () => {
    expect(canonicalJson({ b: 1, a: [true, null, 'x'], c: { z: 1.5, y: -2 } })).toBe(
      '{"a":[true,null,"x"],"b":1,"c":{"y":-2,"z":1.5}}',
    );
    expect(canonicalJson('s')).toBe('"s"');
  });

  it('gives equal text for objects that differ only in member order', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.integer()), (record) => {
        const reversed = objectFromEntries(Object.entries(record).toReversed());
        expect(canonicalJson(reversed)).toBe(canonicalJson(record));
      }),
    );
  });
});

describe('sha256', () => {
  it('hashes strings and bytes identically', () => {
    const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(sha256('abc')).toBe(digest);
    expect(sha256(new TextEncoder().encode('abc'))).toBe(digest);
  });
});
