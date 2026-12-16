import { readFileSync, readdirSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { jsonArbitrary } from '../support/json.ts';
import { deepEqual } from '../../src/util/index.ts';
import { GENERATED_HEADER, SERIALIZER_ID, parseYaml, serializeYaml } from '../../src/yaml/index.ts';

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
    expect(serializeYaml({ t: 'a \nb' })).toBe('t: "a \\nb"\n');
    expect(serializeYaml({ m: ' a\nb\n\n' })).toBe('m: |2+\n   a\n  b\n\n');
  });

  it('never wraps long lines, also of double-quoted strings with line breaks', () => {
    const long = 'word '.repeat(60).trim();
    expect(serializeYaml({ long })).toBe(`long: ${long}\n`);
    expect(serializeYaml({ long: `${long} \n${long}` })).toBe(`long: "${long} \\n${long}"\n`);
  });

  it('quotes what a YAML 1.1 or 1.2 reader types otherwise, and escapes what single quotes cannot carry', () => {
    const value = { a: 'e123', b: 'on', c: '0b101', d: '12:30:00', e: '1_000', f: '+1', g: '.5', h: '<<', i: '~' };
    expect(serializeYaml(value)).toBe(
      "a: 'e123'\nb: 'on'\nc: '0b101'\nd: '12:30:00'\ne: '1_000'\nf: '+1'\ng: '.5'\nh: '<<'\ni: '~'\n",
    );
    expect(serializeYaml(['\u00a0x', 'a\u2028b', 'x\r', '1.0.0-rc', '-x'])).toBe(
      '- " x"\n- "a\\u2028b"\n- "x\\r"\n- 1.0.0-rc\n- -x\n',
    );
  });

  it('writes comments at their nodes', () => {
    const comments = [
      { path: [], placement: 'before', text: ' file' },
      { path: ['a'], placement: 'after', text: ' on a' },
      { path: ['b', 0], placement: 'before', text: ' first' },
    ] as const;
    expect(serializeYaml({ a: 1, b: ['x'] }, { header: true, comments })).toBe(
      `${GENERATED_HEADER}\n# file\n\na: 1 # on a\nb:\n  # first\n  - x\n`,
    );
  });

  it('prepends the header when asked', () => {
    expect(serializeYaml({ a: 1 }, { header: true })).toBe(`${GENERATED_HEADER}\na: 1\n`);
    expect(serializeYaml(null)).toBe('null\n');
    expect(serializeYaml({})).toBe('{}\n');
    const manifest = readFileSync(new URL(import.meta.resolve('@api-spec/yaml/package.json')), 'utf8');
    const version = /"version": "([^"]+)"/.exec(manifest)?.[1];
    expect(SERIALIZER_ID).toBe(`@api-spec/yaml@${version ?? '?'}`);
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

  it('double-quotes keys and values with non-printable code points so they read back identically', () => {
    // fast-check counterexample (seed -1710859249): U+FFFE was written plain and the strict reader rejected it.
    expect(serializeYaml({ '￾': '' })).toBe('"\\ufffe": \'\'\n');
    const lone = [String.fromCharCode(0xd800), String.fromCharCode(0xdfff)];
    for (const s of ['￾', '￿', '\u0085', 'a￾b', ...lone]) {
      const value = { [s]: '', k: s, l: [s, `${s}\nb`] };
      const text = serializeYaml(value);
      const parsed = parseYaml(text);
      expect([text, parsed.findings]).toEqual([text, []]);
      expect(parsed.value).toEqual(value);
      expect(serializeYaml(parsed.value)).toBe(text);
    }
  });
});

describe('the YAML library', () => {
  it('is @api-spec/yaml only: no source module imports yaml (it is a devDependency of the test oracles)', () => {
    const root = new URL('../../src/', import.meta.url);
    const sources = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
    const importers = sources.filter((file) =>
      /from 'yaml(?:\/[^']*)?'/.test(readFileSync(new URL(file, root), 'utf8')),
    );
    expect(sources.length).toBeGreaterThan(100);
    expect(importers).toEqual([]);
  });
});
