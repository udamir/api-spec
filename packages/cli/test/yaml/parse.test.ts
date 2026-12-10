import { describe, expect, it } from 'vite-plus/test';
import {
  GENERATED_HEADER,
  MAX_YAML_DEPTH,
  conflictMarkerLines,
  parseYaml,
  parseYamlBytes,
} from '../../src/yaml/index.ts';

function templates(text: string): string[] {
  return parseYaml(text).findings.map((finding) => `${finding.rule}:${finding.message.template}`);
}

describe('parseYaml', () => {
  it('builds the value and the range of every node by pointer', () => {
    const parsed = parseYaml('a:\n  b: [1, x]\n  e:\nc: "s"\n', { file: 'f.yaml' });
    expect(parsed.ok).toBe(true);
    expect(parsed.value).toEqual({ a: { b: [1, 'x'], e: null }, c: 's' });
    expect(parsed.ranges.get('/a/b/1')).toEqual({ startLine: 2, startColumn: 10, endLine: 2, endColumn: 11 });
    expect(parsed.ranges.get('/c')).toEqual({ startLine: 4, startColumn: 4, endLine: 4, endColumn: 7 });
    expect(parsed.ranges.get('/a/e')).toEqual({ startLine: 3, startColumn: 5, endLine: 3, endColumn: 5 });
    expect(parseYaml('? k\n').ranges.get('/k')).toEqual({ startLine: 1, startColumn: 3, endLine: 1, endColumn: 4 });
    expect(parsed.ranges.get('')?.startLine).toBe(1);
    expect(parsed.hasHeader).toBe(false);
  });

  it('looks ranges up by pointer and lists them all in document order', () => {
    const parsed = parseYaml('a:\n  b: [1, x]\n  e:\n"~/": 2\n', { file: 'f.yaml' });
    const ranges = parsed.ranges;
    expect(ranges.get('/~0~1')).toEqual({ startLine: 4, startColumn: 7, endLine: 4, endColumn: 8 });
    expect(ranges.has('/a/b/0')).toBe(true);
    for (const missing of ['/a/b/01', '/a/b/2', '/a/b/-', '/a/x', '/a/b/0/c', 'a', '/~2'])
      expect(ranges.has(missing), missing).toBe(false);
    const pointers = ['', '/a', '/a/b', '/a/b/0', '/a/b/1', '/a/e', '/~0~1'];
    expect([...ranges.keys()]).toEqual(pointers);
    expect(ranges.size).toBe(7);
    expect([...ranges].map(([pointer]) => pointer)).toEqual(pointers);
    expect([...ranges.entries()].map(([pointer, range]) => [pointer, range.startLine])).toEqual(
      pointers.map((pointer, index) => [pointer, [1, 2, 2, 2, 2, 3, 4][index]]),
    );
    expect([...ranges.values()]).toEqual(pointers.map((pointer) => ranges.get(pointer)));
    const seen: string[] = [];
    ranges.forEach((range, pointer, map) => {
      expect(map.get(pointer)).toEqual(range);
      seen.push(pointer);
    });
    expect(seen).toEqual(pointers);
    expect([...parseYaml('').ranges]).toEqual([]);
    expect(parseYaml('a: [1\n').ranges.size).toBe(0);
  });

  it('accepts the header, empty files and comment-only files', () => {
    expect(parseYaml(`${GENERATED_HEADER}\na: 1\n`)).toMatchObject({ ok: true, value: { a: 1 }, hasHeader: true });
    expect(parseYaml('')).toMatchObject({ ok: true, value: null });
    expect(parseYaml('# only\n')).toMatchObject({ ok: true, value: null });
    expect(parseYaml('---\n')).toMatchObject({ ok: true, value: null });
  });

  it('keeps __proto__ and other special keys as own data', () => {
    const parsed = parseYaml('__proto__: {x: 1}\nconstructor: 2\n');
    expect(Object.keys(parsed.value ?? {})).toEqual(['__proto__', 'constructor']);
    expect(Object.getPrototypeOf(parsed.value)).toBe(Object.prototype);
  });

  it('reports syntax errors and extra documents as IN-001', () => {
    const broken = parseYaml('a: [1, 2\n', { file: 'x.yaml' });
    expect(broken.ok).toBe(false);
    expect(broken.value).toBeNull();
    expect(broken.findings[0]).toMatchObject({ rule: 'IN-001', location: { file: 'x.yaml' } });
    expect(broken.findings[0]?.location.range?.startLine).toBeGreaterThan(0);
    expect(templates('a: 1\n---\nb: 2\n')).toEqual(['IN-001:multiple-documents']);
    expect(parseYaml('a: 1\n---\n').findings[0]?.location.range?.startLine).toBe(2);
  });

  it('reports a repeated key as IN-002 with every earlier definition, keeping the first', () => {
    const parsed = parseYaml('a: 1\nb: 2\na: 3\na: 4\n');
    expect(parsed.value).toEqual({ a: 1, b: 2 });
    expect(parsed.findings).toHaveLength(2);
    expect(parsed.findings[1]?.related?.map((r) => r.range?.startLine)).toEqual([1, 3]);
    expect(parsed.findings[1]?.related?.[0]?.role).toBe('previous-definition');
  });

  it('reports features outside the JSON data model as IN-003', () => {
    expect(templates('a: &x 1\nb: *x\n')).toEqual(['IN-003:anchor', 'IN-003:alias']);
    expect(templates('a: !foo x\n')).toEqual(['IN-003:tag']);
    expect(templates('a: !!binary aGVsbG8=\n')).toEqual(['IN-003:tag']);
    expect(templates('a: !!timestamp 2026-01-01\n')).toEqual(['IN-003:tag']);
    expect(templates('a: !!str 1\n')).toEqual([]);
    expect(templates('a: .inf\nb: -.Inf\nc: .nan\n')).toEqual([
      'IN-003:non-finite-number',
      'IN-003:non-finite-number',
      'IN-003:non-finite-number',
    ]);
    expect(templates('a: 9007199254740993\nb: 9007199254740992\nc: 33251957256157350\nd: +0012\n')).toEqual([
      'IN-003:unsafe-integer',
    ]);
    expect(templates('a: 1e400\n')).toEqual(['IN-003:non-finite-number']);
    expect(templates('1: x\ntrue: y\n')).toEqual(['IN-003:non-string-key', 'IN-003:non-string-key']);
    expect(parseYaml('? \n: 1\n').value).toEqual({ '': 1 });
    expect(templates('? [a]\n: 1\n')).toEqual(['IN-003:complex-key']);
    expect(templates('&k a: 1\n*k : 2\n')).toEqual(['IN-003:anchor', 'IN-003:alias']);
  });

  it('uses the written form of non-string keys', () => {
    expect(parseYaml('200: ok\n~: n\n').value).toEqual({ '200': 'ok', '~': 'n' });
  });

  it('limits nesting depth', () => {
    const deep = `${'['.repeat(MAX_YAML_DEPTH + 2)}${']'.repeat(MAX_YAML_DEPTH + 2)}\n`;
    expect(templates(deep)).toEqual(['IN-003:too-deep']);
  });

  it('reports conflict markers as IN-004 before parsing', () => {
    const text = 'a: 1\n<<<<<<< ours\nb: 2\n=======\nb: 3\n>>>>>>> theirs\n';
    const parsed = parseYaml(text, { file: 'c.yaml' });
    expect(parsed.value).toBeNull();
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.findings[0]).toMatchObject({
      rule: 'IN-004',
      message: { text: 'The file contains 3 unresolved merge-conflict marker line(s).' },
      location: { file: 'c.yaml', range: { startLine: 2 } },
    });
    expect(parsed.findings[0]?.related?.map((r) => r.range?.startLine)).toEqual([4, 6]);
    expect(conflictMarkerLines('a: "<<<<<<< x"\n|||||||\n=======x\n')).toEqual([2]);
  });
});

describe('parseYamlBytes', () => {
  it('decodes UTF-8, drops a BOM and refuses invalid bytes', () => {
    expect(parseYamlBytes(new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x3a, 0x20, 0x31]))).toMatchObject({
      value: { a: 1 },
    });
    const bad = parseYamlBytes(new Uint8Array([0x61, 0x3a, 0x20, 0xff]), { file: 'b.yaml' });
    expect(bad).toMatchObject({ ok: false, value: null, hasHeader: false });
    expect(bad.findings[0]).toMatchObject({
      rule: 'IN-001',
      message: { template: 'encoding' },
      location: { file: 'b.yaml' },
    });
  });
});
