import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { jsonArbitrary } from '../../test/support/json.ts';
import { deepEqual } from '../util/index.ts';
import { GENERATED_HEADER, SERIALIZER_ID, YAML11_CACHE_LIMIT, forcedQuote, parseYaml, serializeYaml } from './index.ts';

describe('serializeYaml', () => {
  it('writes block style, 2-space indentation and indented sequences', () => {
    const value = { a: { b: [1, { c: 'x' }], e: {}, l: [] }, z: null, t: true, f: 1.5 };
    expect(serializeYaml(value)).toBe('a:\n  b:\n    - 1\n    - c: x\n  e: {}\n  l: []\nz: null\nt: true\nf: 1.5\n');
  });

  it('writes an object met twice in full, never as an anchor and alias', () => {
    const shared = { error: { code: '1' } };
    const text = serializeYaml({ a: shared, b: [shared, shared] });
    expect(text).toBe("a:\n  error:\n    code: '1'\nb:\n  - error:\n      code: '1'\n  - error:\n      code: '1'\n");
    expect(parseYaml(text).findings).toEqual([]);
  });

  it('keeps the value key order', () => {
    expect(serializeYaml({ z: 1, a: 2 })).toBe('z: 1\na: 2\n');
  });

  it('quotes ambiguous strings and keeps the rest plain', () => {
    expect(serializeYaml({ '400': 'yes', s: 'plain text', n: '12', d: '2026-01-01', h: '#x', c: 'a: b' })).toBe(
      "'400': 'yes'\ns: plain text\n'n': '12'\nd: '2026-01-01'\nh: '#x'\nc: 'a: b'\n",
    );
  });

  it('writes multi-line strings as literals unless lines end in blanks', () => {
    expect(serializeYaml({ m: 'a\nb\n' })).toBe('m: |\n  a\n  b\n');
    expect(serializeYaml({ m: 'a\nb' })).toBe('m: |-\n  a\n  b\n');
    expect(serializeYaml({ t: 'a \nb' })).toBe('t: "a\\ \\nb"\n');
  });

  it('never wraps long lines', () => {
    const long = 'word '.repeat(60).trim();
    expect(serializeYaml({ long })).toBe(`long: ${long}\n`);
  });

  it('prepends the header when asked', () => {
    expect(serializeYaml({ a: 1 }, { header: true })).toBe(`${GENERATED_HEADER}\na: 1\n`);
    expect(serializeYaml(null)).toBe('null\n');
    expect(serializeYaml({})).toBe('{}\n');
    expect(SERIALIZER_ID).toBe('yaml@2.9.1');
  });

  it('round-trips and is byte-stable for any JSON value', () => {
    fc.assert(
      fc.property(jsonArbitrary(), (value) => {
        const text = serializeYaml(value, { header: true });
        const parsed = parseYaml(text);
        expect(parsed.findings).toEqual([]);
        expect(deepEqual(parsed.value, value)).toBe(true);
        expect(serializeYaml(parsed.value, { header: true })).toBe(text);
      }),
      { numRuns: 500 },
    );
  });

  it('round-trips arbitrary unicode strings and keys', () => {
    const unicode = fc.string({ unit: 'binary' }).filter((s) => !/\p{Cs}/u.test(s));
    fc.assert(
      fc.property(fc.dictionary(unicode, unicode), (value) => {
        const text = serializeYaml(value);
        expect(text.endsWith('\n')).toBe(true);
        expect(text).not.toContain('\r');
        const parsed = parseYaml(text);
        expect(parsed.value).toEqual(value);
        expect(serializeYaml(parsed.value)).toBe(text);
      }),
      { numRuns: 500 },
    );
  });
});

describe('forcedQuote', () => {
  it('flags YAML 1.1 types, controls and fragile multi-line strings', () => {
    for (const s of ['on', 'NO', '~', '0b101', '12:30:00', '1_000', '+1', '.5']) expect(forcedQuote(s)).toBe('single');
    for (const s of ['\u00a0x', 'a\u2028b', 'x\r', 'a \nb']) expect(forcedQuote(s)).toBe('double');
    for (const s of ['hello', '1.0.0-rc', '-x', 'a\nb', '1' + 'x'.repeat(70)]) expect(forcedQuote(s)).toBeUndefined();
    expect(forcedQuote('1.2.3')).toBe(forcedQuote('1.2.3'));
    expect(forcedQuote('1: a: b')).toBe('single');
  });

  it('bounds its cache', () => {
    for (let n = 0; n <= YAML11_CACHE_LIMIT; n++) forcedQuote(`9-${n}`);
    expect(forcedQuote('9-0')).toBeUndefined();
  });
});
