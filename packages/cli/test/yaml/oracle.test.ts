import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { sortCodePoint } from '../../src/util/index.ts';
import { oracleParseYaml, oracleYamlComments } from '../support/yamlOracle.ts';
import { MAX_YAML_DEPTH, parseYaml, yamlComments, type ParsedYaml } from '../../src/yaml/index.ts';

/** Texts that reach every finding and every kind of range of the strict parse, and comments in every place. */
const TEXTS = [
  'a:\n  b: [1, x]\n  e:\nc: "s"\n',
  '? k\n',
  '',
  '# only\n',
  '---\n',
  '__proto__: {x: 1}\nconstructor: 2\n',
  'a: [1, 2\n',
  'a: 1\n---\nb: 2\n',
  'a: 1\n---\n',
  'a: 1\nb: 2\na: 3\na: 4\n',
  'a: &x 1\nb: *x\n',
  'a: !foo x\n',
  'a: !!binary aGVsbG8=\n',
  'a: !!timestamp 2026-01-01\n',
  'a: !!str 1\n',
  'a: .inf\nb: -.Inf\nc: .nan\n',
  'a: 9007199254740993\nb: 9007199254740992\nc: 33251957256157350\nd: +0012\n',
  'a: 1e400\nb: -0\nc: 0x1F\nd: 0o17\ne: 1_000\n',
  '1: x\ntrue: y\n',
  '? \n: 1\n',
  '? [a]\n: 1\n',
  '&k a: 1\n*k : 2\n',
  '200: ok\n~: n\n',
  `${'['.repeat(MAX_YAML_DEPTH + 2)}${']'.repeat(MAX_YAML_DEPTH + 2)}\n`,
  'a: 1\n<<<<<<< ours\nb: 2\n=======\nb: 3\n>>>>>>> theirs\n',
  '# leading\na: 1 # on a\n# before b\nb:\n  # first item\n  - x # on x\n  - y\nc:\n  d: 2\n# trailing\n',
  'x',
  '# doc\n\na: 1\n',
  '# lead\nx # on x\n',
  'a: # empty\n  {}\n',
  '- 1 # one\n',
  'a: |\n  line\n  more\nb: >-\n  folded\n\n"q": \'s\'\n',
];

/** The YAML files of the CLI's test fixtures. */
function fixtures(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return fixtures(path);
    return /\.ya?ml$/.test(entry.name) ? [readFileSync(path, 'utf8')] : [];
  });
}

/** A JSON replacer that keeps what `JSON.stringify` hides: `-0` and objects without `Object.prototype`. */
function exact(_key: string, item: unknown): unknown {
  if (Object.is(item, -0)) return '-0';
  const plain = typeof item !== 'object' || item === null || Array.isArray(item);
  return plain || Object.getPrototypeOf(item) === Object.prototype ? item : ['<prototype>', { ...item }];
}

/**
 * Everything a consumer can see of a parse, as text: findings (messages, ranges, related), value, every range by
 * pointer (sorted: the ranges are listed in the value's key order, where integer-like keys come first, and yaml's map
 * listed them in document order; no consumer iterates them).
 */
function observed(parsed: ParsedYaml): string {
  const value = JSON.stringify(parsed.value, exact);
  return JSON.stringify({ ...parsed, value, ranges: sortCodePoint(parsed.ranges, ([pointer]) => pointer) });
}

function syntaxError(parsed: ParsedYaml): boolean {
  return parsed.findings.some((finding) => finding.message.template === 'syntax');
}

describe('parseYaml and yamlComments against the yaml 2.9.1 implementation they replace', () => {
  it('give identical findings, values, ranges and comments', () => {
    const texts = [...TEXTS, ...fixtures(join(import.meta.dirname, '../fixtures'))];
    for (const text of texts.filter((item) => !syntaxError(oracleParseYaml(item)))) {
      const ours = parseYaml(text, { file: 'f.yaml' });
      expect(observed(ours), text).toBe(observed(oracleParseYaml(text, { file: 'f.yaml' })));
      if (ours.ok) expect(yamlComments(text), text).toEqual(oracleYamlComments(text));
    }
  });

  it("report a syntax error as IN-001 `syntax` without a value, at the first error instead of yaml's recovery", () => {
    for (const text of ['a: [1, 2\n', 'a: b: c\n', 'a:\n  - x\n y: 1\n', '"open\n', 'a: 1\n  b: 2\n']) {
      expect(syntaxError(oracleParseYaml(text)), text).toBe(true);
      const ours = parseYaml(text);
      expect(ours.findings.map((finding) => finding.message.template)).toEqual(['syntax']);
      expect(ours).toMatchObject({ ok: false, value: null, ranges: new Map() });
    }
  });
});
