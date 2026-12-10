/**
 * The canonical reader against the strict parser: whatever it accepts, `parseYaml` accepts with the same value
 * (fuzzed texts and canonical serializations of random values); the serializer's output is accepted; everything
 * outside the subset is refused; every entry and item gets its line.
 */
import { isDeepStrictEqual } from 'node:util';
import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { jsonArbitrary } from '../support/json.ts';
import type { Json } from '../../src/util/index.ts';
import { GENERATED_HEADER, parseYaml, serializeYaml, stripHeader } from '../../src/yaml/index.ts';
import { readCanonical, type LineNode } from '../../src/merge/canonical.ts';

/** Fragments that exercise every corner of YAML scalars and keys. */
const TOKENS = [
  '',
  ' ',
  '  ',
  'a',
  'key',
  'x-aspec',
  '/api/{id}',
  '$ref',
  '-',
  '- ',
  '?',
  ':',
  ': ',
  '#',
  ' #',
  "'",
  "''",
  '"',
  '\\',
  '\\n',
  '\\x41',
  '\\u00e9',
  '\\U0001F600',
  '|',
  '|-',
  '|+',
  '>',
  '{}',
  '[]',
  '{',
  '[',
  ',',
  '&a',
  '*a',
  '!',
  '%',
  '@',
  '`',
  'true',
  'False',
  'null',
  '~',
  '0',
  '-0',
  '007',
  '+1',
  '12',
  '1.5',
  '.5',
  '1e3',
  '1e999',
  '0x1F',
  '0o17',
  '.inf',
  '.NaN',
  '9007199254740993',
  '\n',
  '\n  ',
  '\t',
  '\r',
  'é',
  '\u00a0',
  '\u2028',
  '\u0085',
  '---',
  '...',
  '<<',
  '<<<<<<<',
  '=======',
  '__proto__',
];

const token = fc.constantFrom(...TOKENS);
const tricky = fc.array(token, { maxLength: 4 }).map((parts) => parts.join(''));
const scalar: fc.Arbitrary<Json> = fc.oneof(
  tricky,
  fc.string(),
  fc.integer(),
  fc.double(),
  fc.boolean(),
  fc.constant(null),
);

const { value: trickyValue } = fc.letrec<{ value: Json }>((tie) => ({
  value: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    scalar,
    fc.array(tie('value'), { maxLength: 4 }),
    fc.dictionary(tricky, tie('value'), { maxKeys: 4 }),
  ),
}));

/** Text a tree holds: printable lines without leading or trailing blanks (those need an indentation indicator or folded double quotes). */
const oneLine = fc
  .string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 20 })
  .filter((text) => !/^\s|\s$/.test(text));
const treeText = fc.oneof(
  oneLine,
  fc.array(oneLine, { minLength: 2, maxLength: 4 }).map((lines) => lines.join('\n')),
);

const { value: treeValue } = fc.letrec<{ value: Json }>((tie) => ({
  value: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    treeText,
    fc.maxSafeInteger(),
    fc.double({ noNaN: true, noDefaultInfinity: true }).filter((x) => !Number.isInteger(x) || Number.isSafeInteger(x)),
    fc.boolean(),
    fc.constant(null),
    fc.array(tie('value'), { maxLength: 4 }),
    fc.dictionary(treeText, tie('value'), { maxKeys: 4 }),
  ),
}));

/** The canonical text of a value, with the header sometimes. */
function canonical(value: Json, header: boolean): string {
  return serializeYaml(value, { header });
}

/** The reader's verdict agrees with the strict parser: refused, or the same value with nothing reported. */
function agrees(text: string): boolean {
  const fast = readCanonical(stripHeader(text));
  if (fast === undefined) return true;
  const strict = parseYaml(text);
  return strict.ok && isDeepStrictEqual(fast.value, strict.value);
}

const mutation = fc.oneof(
  fc.record({ kind: fc.constant('insert' as const), at: fc.nat(), text: tricky }),
  fc.record({ kind: fc.constant('delete' as const), at: fc.nat(), length: fc.integer({ min: 1, max: 6 }) }),
  fc.record({ kind: fc.constant('indent' as const), at: fc.nat(), by: fc.integer({ min: -2, max: 2 }) }),
);

type Mutation = typeof mutation extends fc.Arbitrary<infer T> ? T : never;

function mutate(text: string, change: Mutation): string {
  if (change.kind === 'insert') {
    const at = change.at % (text.length + 1);
    return text.slice(0, at) + change.text + text.slice(at);
  }
  if (change.kind === 'delete') {
    const at = change.at % (text.length + 1);
    return text.slice(0, at) + text.slice(at + change.length);
  }
  const lines = text.split('\n');
  const row = change.at % lines.length;
  const line = lines[row] ?? '';
  lines[row] = change.by > 0 ? ' '.repeat(change.by) + line : line.slice(Math.min(-change.by, line.length));
  return lines.join('\n');
}

describe('readCanonical against parseYaml', () => {
  it('reads every canonical text of a random value as the strict parser does', () => {
    fc.assert(
      fc.property(fc.oneof(trickyValue, jsonArbitrary()), fc.boolean(), (value, header) => {
        expect(agrees(canonical(value, header))).toBe(true);
      }),
      { numRuns: 1500 },
    );
  });

  it('accepts the canonical text of tree-like values and returns the value', () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.stringMatching(/^[a-z][a-z0-9/_.$-]{0,12}$/), treeValue, { minKeys: 1 }),
        (value) => {
          const text = canonical(value, false);
          const read = readCanonical(text);
          expect(read?.value).toEqual(value);
          expect(isDeepStrictEqual(read?.value, parseYaml(text).value)).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('never accepts a fuzzed text the strict parser reads differently or refuses', () => {
    fc.assert(
      fc.property(trickyValue, fc.array(mutation, { minLength: 1, maxLength: 3 }), (value, changes) => {
        const text = changes.reduce(mutate, canonical(value, false));
        expect(agrees(text), JSON.stringify(text)).toBe(true);
      }),
      { numRuns: 3000 },
    );
  });
});

const ACCEPTED: readonly (readonly [string, Json])[] = [
  ['a: 1\n', { a: 1 }],
  ['a: 1', { a: 1 }],
  ['{}\n', {}],
  ['[]\n', []],
  ['- 1\n- - 2\n  - 3\n- a: 1\n  b: x\n- {}\n- []\n', [1, [2, 3], { a: 1, b: 'x' }, {}, []]],
  ['a:\n  b:\n    - c\nd:\n', { a: { b: ['c'] }, d: null }],
  ["'1': 'it''s'\n\"k\\tx\": \"\\x41\\u00e9\\U0001F600\\\\\\\"\\/\\ \"\n", { '1': "it's", 'k\tx': 'Aé😀\\"/ ' }],
  [
    'a: true\nb: FALSE\nc: ~\nd: Null\ne: -12\nf: +3\ng: 007\nh: 1.50\ni: .5\nj: 2e3\nk: x:y\nl: a#b\n',
    {
      a: true,
      b: false,
      c: null,
      d: null,
      e: -12,
      f: 3,
      g: 7,
      h: 1.5,
      i: 0.5,
      j: 2000,
      k: 'x:y',
      l: 'a#b',
    },
  ],
  ['a: |\n  x\n\n  y\nb: |-\n  z\nc: |+\n  w\n\nd: 1\n', { a: 'x\n\ny\n', b: 'z', c: 'w\n\n', d: 1 }],
  ['- |\n  x\n-  \n'.replace('-  \n', '- y\n'), ['x\n', 'y']],
  ['a: |+\n  x\n\n', { a: 'x\n\n' }],
  ['__proto__: 1\n-x: -y\n', { ['__proto__']: 1, '-x': '-y' }],
];

const REFUSED: readonly string[] = [
  '',
  '\n',
  'a: 1\n\nb: 2\n',
  '# comment\na: 1\n',
  'a: 1 # comment\n',
  'a:\tb\n',
  'a: 1\r\n',
  '---\na: 1\n',
  '<<<<<<< ours\na: 1\n',
  'scalar\n',
  '  a: 1\n',
  'a: 1\n  b: 2\n',
  'a: 1\nb\n',
  'a:\n- 1\n',
  'a: 1\na: 2\n',
  '1: x\n',
  'null: x\n',
  'a : 1\n',
  "'a'x: 1\n",
  "'a':1\n",
  'a:b\n',
  ': x\n',
  'a::\n',
  'a: \n',
  'a:  b\n',
  'a: b\n  c\n',
  'a: - b\n',
  'a: b: c\n',
  'a: b:\n',
  'a: b \n',
  'a: &x 1\n',
  'a: *x\n',
  'a: !t 1\n',
  'a: {b: 1}\n',
  'a: [1]\n',
  'a: >\n  x\n',
  'a: |2\n  x\n',
  'a: |\n x\n',
  'a: |\nb: 1\n',
  'a: |\n  x\n   \n',
  'a: |\n\n',
  "a: 'x\n",
  'a: "x\n',
  'a: "x" y\n',
  'a: "\\q"\n',
  'a: "\\x4"\n',
  'a: "\\xZZ"\n',
  'a: "\\U00110000"\n',
  'a: 0x1F\n',
  'a: 0o17\n',
  'a: .inf\n',
  'a: 9007199254740993\n',
  'a: 1e999\n',
  '-\n',
  '- \n',
  '-  a\n',
  '-a\n',
  '- a\n  b\n',
  '- a\n b: 1\n',
  '- a\nb: 1\n',
  `${'k'.repeat(1001)}: 1\n`,
  `${'a:\n '.repeat(0)}${Array.from({ length: 202 }, (_, depth) => `${'  '.repeat(depth)}k:`).join('\n')}\n`,
];

describe('readCanonical subset', () => {
  it('reads the subset exactly', () => {
    for (const [text, value] of ACCEPTED) {
      expect(readCanonical(text)?.value, JSON.stringify(text)).toEqual(value);
      expect(agrees(text), JSON.stringify(text)).toBe(true);
    }
  });

  it('refuses everything outside it', () => {
    for (const text of REFUSED) {
      expect(readCanonical(text), JSON.stringify(text)).toBeUndefined();
      expect(agrees(text)).toBe(true);
    }
  });

  it('records the line of every entry and item', () => {
    const text = 'a:\n  b: 1\n  c:\n    - x\n    - y: |\n        z\n      w: 2\nd: {}\n';
    const lines = (node: LineNode): unknown => node.items.map((item) => [item.line, lines(item)]);
    expect(lines(readCanonical(text)?.root ?? { line: -1, items: [] })).toEqual([
      [
        0,
        [
          [1, []],
          [
            2,
            [
              [3, []],
              [
                4,
                [
                  [4, []],
                  [6, []],
                ],
              ],
            ],
          ],
        ],
      ],
      [7, []],
    ]);
    expect(readCanonical(stripHeader(`${GENERATED_HEADER}\na: 1\n`))?.root.items).toEqual([{ line: 0, items: [] }]);
  });
});
