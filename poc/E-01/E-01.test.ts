import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseLoose } from 'yaml';
import { serializeDoc, serializeValue, SERIALIZER_ID, SERIALIZER_OPTIONS } from '../../src/yaml/serialize.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { lineMap, serializeWithLineMap } from '../../src/yaml/linemap.ts';
import { orderValue } from '../../src/normalize/order.ts';
import { PRIORITY } from '../../src/oas/tables.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { classify } from '../../src/layout/tree.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { measure, note, POC_ROOT } from '../lib.ts';
import { clean, operationValue, rng, schemaValue } from './gen.ts';

const E = 'E-01';
const DIR = join(POC_ROOT, 'E-01');

/** Deep equality that also requires identical key order everywhere. */
function strictEq(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => strictEq(x, b[i]));
  if (a && typeof a === 'object') {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return false;
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && strictEq((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return Object.is(a, b) || (a === 0 && b === 0);
}

function roundTrip(text: string, ctx: string): string {
  const p = parseYaml(text);
  expect(p.diagnostics).toEqual([]);
  return serializeDoc(p.doc, ctx, { comments: p.header.comments, links: p.header.links, malformed: p.header.malformed });
}

function shuffle<T>(a: T[], r: () => number): T[] {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [x[i], x[j]] = [x[j]!, x[i]!]; }
  return x;
}

function corpus(): { name: string; value: unknown; ctx: string }[] {
  const out: { name: string; value: unknown; ctx: string }[] = [];
  const r = rng(20260927);
  for (let i = 0; i < 300; i++) out.push({ name: `schema-${i}`, value: clean(schemaValue(r)), ctx: 'Schema' });
  for (let i = 0; i < 60; i++) out.push({ name: `operation-${i}`, value: operationValue(r, i), ctx: 'Operation' });
  out.push({ name: 'root', value: { tags: [{ name: 'z' }, { name: 'a' }], info: { version: '1.0.0', title: 'T', description: 'multi\nline\n' }, openapi: '3.1.0', servers: [{ url: 'https://b' }, { url: 'https://a' }] }, ctx: 'OpenAPI' });
  out.push({ name: 'scheme', value: { flows: { clientCredentials: { scopes: { b: 'B', a: 'A' }, tokenUrl: 'https://t' } }, type: 'oauth2' }, ctx: 'SecurityScheme' });
  return out;
}

describe('E-01 canonical serialization and ordering', () => {
  it('TC-E01-01 every corpus node is idempotent under serialize, parse, serialize', () => {
    const items = corpus();
    let bytes = 0;
    const t0 = performance.now();
    const texts = items.map((c) => serializeValue(c.value, c.ctx));
    const tSer = performance.now() - t0;
    for (const t of texts) bytes += Buffer.byteLength(t);
    const t1 = performance.now();
    for (let i = 0; i < items.length; i++) expect(roundTrip(texts[i]!, items[i]!.ctx)).toBe(texts[i]);
    const tRt = performance.now() - t1;
    // the sample tree files are canonical bytes already: parse -> serialize is byte-identical
    const files = sampleTreeFiles();
    let n = 0;
    for (const [path, text] of Object.entries(files)) {
      if (path === 'apispectree.yaml') continue;
      const kind = classify(path.slice('api/'.length), 'templates').kind;
      expect(roundTrip(text, rootContextForKind(kind))).toBe(text);
      n++;
    }
    measure(E, 'serialize.files', items.length);
    measure(E, 'serialize.filesPerSec', Math.round(items.length / (tSer / 1000)));
    measure(E, 'serialize.MiBPerSec', Number((bytes / 1048576 / (tSer / 1000)).toFixed(2)));
    measure(E, 'parseAndReserialize.filesPerSec', Math.round(items.length / (tRt / 1000)));
    measure(E, 'sampleTree.canonicalFiles', n);
    measure(E, 'serializer', { library: SERIALIZER_ID, options: SERIALIZER_OPTIONS });
    note(E, 'Corpus: 300 generated schemas, 60 operations, a root and a scheme (seeded generator poc/E-01/gen.ts) plus every sample-tree file; the external corpus of DD Appendix D was not available offline, so the naive-split corpus is synthetic.');
  });

  it('TC-E01-02 property test: 10,000 random JSON values under random contexts', () => {
    const tricky = fc.constantFrom('on', 'yes', 'null', '~', '2026-09-27', '1e3', '0x10', ' x', 'x ', 'a\nb', 'a\nb\n', 'a\nb\n\n', 'x: y', '#', '', '$ref', 'type', 'properties', 'enum', 'required', 'x-apispectree-route', 'parameters', '__proto__', 'constructor', '200', 'default', `a${String.fromCodePoint(0x2028)}b`, 'é');
    const str = fc.oneof(fc.string(), fc.fullUnicodeString({ maxLength: 8 }), tricky);
    const { value } = fc.letrec((tie) => ({
      value: fc.oneof({ depthSize: 'small', withCrossShrink: true },
        fc.constant(null), fc.boolean(), fc.integer(), fc.double({ noNaN: true, noDefaultInfinity: true }), str,
        fc.array(tie('value'), { maxLength: 4 }),
        fc.dictionary(str, tie('value'), { maxKeys: 5 })),
    }));
    const ctxs = ['Schema', 'Operation', 'OpenAPI', 'Parameter', 'Response', 'MediaType', 'RequestBody', 'Header', 'SecurityScheme', 'Example', 'Opaque', 'Info', 'Tag', 'Server'];
    let runs = 0;
    const t0 = performance.now();
    fc.assert(fc.property(value, fc.constantFrom(...ctxs), (v, ctx) => {
      runs++;
      const v0 = JSON.parse(JSON.stringify(v)) as unknown;
      const s1 = serializeValue(v0, ctx);
      const p = parseYaml(s1);
      if (!p.ok) throw new Error(`not accepted: ${JSON.stringify(p.diagnostics)}\n${s1}`);
      const s2 = serializeDoc(p.doc, ctx);
      if (s1 !== s2) throw new Error(`not idempotent:\n${s1}\n---\n${s2}`);
      const back = toValue(p);
      const expected = orderValue(v0, ctx);
      if (!strictEq(back, expected === undefined ? null : expected)) throw new Error(`value changed: ${JSON.stringify(back)} vs ${JSON.stringify(expected)}`);
    }), { numRuns: 10000, seed: 20260927 });
    measure(E, 'property.runs', runs);
    measure(E, 'property.ms', Math.round(performance.now() - t0));
  });

  it('TC-E01-03 ambiguous scalars round-trip as strings and are quoted where needed', () => {
    const src = readFileSync(join(DIR, 'scalars.yaml'), 'utf8');
    const p = parseYaml(src);
    expect(p.ok).toBe(true);
    const strings = (toValue(p) as { strings: string[] }).strings;
    expect(strings.length).toBeGreaterThan(60);
    const out = serializeValue({ examples: strings }, 'Schema');
    const back = (toValue(parseYaml(out)) as { examples: unknown[] }).examples;
    expect(back).toEqual(strings);
    for (const b of back) expect(typeof b).toBe('string');
    // each element line: quoted whenever a YAML 1.2 or YAML 1.1 reader would see another type or lose whitespace
    const lines = out.split('\n').filter((l) => l.startsWith('  - '));
    expect(lines.length).toBe(strings.length);
    const reparse = (s: string, version: '1.1' | '1.2') => { try { return parseLoose(s, { version }); } catch { return Symbol('error'); } };
    const unquoted: string[] = [];
    strings.forEach((s, i) => {
      const ambiguous = reparse(s, '1.2') !== s || reparse(s, '1.1') !== s || s !== s.trim() || s === '';
      if (ambiguous && !lines[i]!.startsWith('  - "')) unquoted.push(s);
    });
    expect(unquoted).toEqual([]);
    note(E, 'Serializer fix (src/yaml/serialize.ts forcedQuote): the pinned yaml@2.9.1 quotes only YAML 1.2 core ambiguities, so `2026-09-27`, `on`, `yes`, `1_000`, `12:30:00`, `0b101` were written plain although DD §6.3.2 requires quoting them (js-yaml, used by Swagger UI and Redoc, reads `2026-09-27` as a Date). They are now double-quoted; strings with U+2028/U+2029/NBSP/BOM/control characters are double-quoted too. Limitation: the library does not escape U+2028/U+2029 inside double quotes, so a YAML 1.1 reader may still fold them.');
  });

  it('TC-E01-04 multi-line strings keep their value with the right block chomping or double quotes', () => {
    const cases: [string, RegExp][] = [
      ['one\ntwo', /^d: \|-$/m],
      ['one\ntwo\n', /^d: \|$/m],
      ['one\ntwo\n\n', /^d: \|\+$/m],
      ['one  \ntwo\n', /^d: "one\s*\\ \\ntwo\\n"$|^d: "one \\ \\ntwo\\n"$/m],
      ['\n', /^d: "\\n"$|^d: \|/m],
    ];
    for (const [v, re] of cases) {
      const out = serializeValue({ d: v }, 'Opaque');
      expect(out).toMatch(re);
      expect((toValue(parseYaml(out)) as { d: string }).d).toBe(v);
      expect(roundTrip(out, 'Opaque')).toBe(out);
    }
    // nested block scalars with every chomping mode inside nested maps and sequences
    const nested = { description: 'a\nb', items: { description: 'c\nd\n', examples: ['e\nf\n\n', 'g\n\nh'] } };
    const out = serializeValue(nested, 'Schema');
    expect(toValue(parseYaml(out))).toEqual(nested);
    expect(roundTrip(out, 'Schema')).toBe(out);
    expect(out).toContain('description: |-');
    expect(out).toContain('- |+');
    note(E, 'Multi-line strings whose lines end in spaces or tabs are double-quoted (escaped `\\ `) instead of block literals, because editors and `git diff --check` strip trailing whitespace, which would silently change the value.');
  });

  it('TC-E01-05 schema keywords follow the golden 3.1 priority order', () => {
    const all: Record<string, unknown> = {};
    for (const k of PRIORITY.Schema!) all[k] = k === 'properties' ? { b: {}, a: {} } : k === 'required' ? ['b', 'a'] : k === 'enum' ? ['x'] : k === 'prefixItems' || k === 'allOf' || k === 'oneOf' || k === 'anyOf' ? [{}] : k === 'examples' ? ['x'] : k === 'discriminator' ? { propertyName: 'k' } : k === '$ref' ? './X.yaml' : 1;
    Object.assign(all, { dependentRequired: { a: ['b'] }, $comment: 'c', unevaluatedProperties: false, 'x-b': 1, 'x-a': 2, contains: {} });
    const expected = [...PRIORITY.Schema!, '$comment', 'contains', 'dependentRequired', 'unevaluatedProperties', 'x-a', 'x-b'];
    const r = rng(5);
    for (let seed = 0; seed < 20; seed++) {
      const shuffled = Object.fromEntries(shuffle(Object.entries(all), r));
      const out = orderValue(shuffled, 'Schema') as Record<string, unknown>;
      expect(Object.keys(out)).toEqual(expected);
      const text = serializeValue(shuffled, 'Schema');
      expect(Object.keys(toValue(parseYaml(text)) as object)).toEqual(expected);
    }
    const s = PRIORITY.Schema!;
    expect(s.indexOf('const')).toBe(s.indexOf('enum') + 1);
    expect(s.indexOf('prefixItems')).toBe(s.indexOf('items') - 1);
    expect(s).toContain('examples');
    expect(s).not.toContain('example');
    expect(s).not.toContain('nullable');
  });

  it('TC-E01-05b golden ordering fixture per context (R3)', () => {
    const contexts = ['Operation', 'Schema', 'Parameter', 'Response', 'MediaType', 'RequestBody', 'Header', 'OpenAPI', 'Info', 'Server', 'SecurityScheme', 'Tag'];
    const goldenDir = join(DIR, 'golden');
    mkdirSync(goldenDir, { recursive: true });
    const created: string[] = [];
    for (const ctx of contexts) {
      const table = PRIORITY[ctx];
      expect(table, ctx).toBeDefined();
      const v: Record<string, unknown> = {};
      for (const k of [...table!].reverse()) v[k] = `v-${k}`;
      v['zUnlisted'] = 1; v['aUnlisted'] = 2; v['x-z'] = 3; v['x-a'] = 4;
      const out = serializeValue(v, ctx);
      const keys = Object.keys(toValue(parseYaml(out)) as object);
      expect(keys).toEqual([...table!, 'aUnlisted', 'zUnlisted', 'x-a', 'x-z']);
      const f = join(goldenDir, `${ctx}.yaml`);
      if (!existsSync(f)) { writeFileSync(f, out); created.push(ctx); }
      expect(out).toBe(readFileSync(f, 'utf8'));
    }
    if (created.length) note(E, `Golden ordering fixtures bootstrapped for: ${created.join(', ')} (poc/E-01/golden).`);
  });

  it('TC-E01-06 schema properties keep their authored order', () => {
    const v = { type: 'object', properties: { zeta: { type: 'string' }, alpha: { type: 'integer' }, mid: { properties: { z: {}, a: {} }, type: 'object' } } };
    const back = toValue(parseYaml(serializeValue(v, 'Schema'))) as { properties: Record<string, { properties?: object }> };
    expect(Object.keys(back.properties)).toEqual(['zeta', 'alpha', 'mid']);
    expect(Object.keys(back.properties.mid!.properties!)).toEqual(['z', 'a']);
  });

  it('TC-E01-07 a type array is a set with "null" last', () => {
    const back = toValue(parseYaml(serializeValue({ type: ['null', 'string', 'integer'] }, 'Schema'))) as { type: string[] };
    expect(back.type).toEqual(['integer', 'string', 'null']);
  });

  it('TC-E01-08 enum, oneOf, servers and tags keep their order', () => {
    const s = toValue(parseYaml(serializeValue({ enum: ['z', 'a', 'm'], oneOf: [{ $ref: './Z.yaml' }, { $ref: './A.yaml' }] }, 'Schema'))) as Record<string, unknown>;
    expect(s.enum).toEqual(['z', 'a', 'm']);
    expect(s.oneOf).toEqual([{ $ref: './Z.yaml' }, { $ref: './A.yaml' }]);
    const r = toValue(parseYaml(serializeValue({ openapi: '3.1.0', servers: [{ url: 'https://z' }, { url: 'https://a' }], tags: [{ name: 'z' }, { name: 'a' }] }, 'OpenAPI'))) as Record<string, { url?: string; name?: string }[]>;
    expect(r.servers!.map((x) => x.url)).toEqual(['https://z', 'https://a']);
    expect(r.tags!.map((x) => x.name)).toEqual(['z', 'a']);
    const o = toValue(parseYaml(serializeValue({ tags: ['z', 'a'], responses: {} }, 'Operation'))) as { tags: string[] };
    expect(o.tags).toEqual(['z', 'a']);
  });

  it('TC-E01-09 x-apispectree-route is the first key of an operation file', () => {
    const out = serializeValue({ summary: 's', responses: { '200': { description: 'ok' } }, operationId: 'x', 'x-apispectree-route': 'GET /a' }, 'Operation');
    expect(out.split('\n')[0]).toBe('x-apispectree-route: GET /a');
    const w = serializeValue({ responses: {}, 'x-apispectree-webhook': 'POST evt' }, 'Operation');
    expect(w.split('\n')[0]).toBe('x-apispectree-webhook: POST evt');
  });

  it('TC-E01-10 parameters sort by in (path, query, header, cookie) then name', () => {
    const params = [
      { name: 'b', in: 'header' }, { name: 'z', in: 'path' }, { name: 'c', in: 'cookie' }, { name: 'q2', in: 'query' }, { name: 'a', in: 'header' }, { name: 'q1', in: 'query' }, { name: 'a', in: 'path' },
    ];
    const back = toValue(parseYaml(serializeValue({ parameters: params, responses: {} }, 'Operation'))) as { parameters: { name: string; in: string }[] };
    expect(back.parameters.map((p) => `${p.in}:${p.name}`)).toEqual(['path:a', 'path:z', 'query:q1', 'query:q2', 'header:a', 'header:b', 'cookie:c']);
  });

  it('TC-E01-11 duplicate keys give IN-002 with both ranges', () => {
    const p = parseYaml('# header\ntype: object\nproperties:\n  a:\n    type: string\n  b: {}\n  a:\n    type: integer\n');
    const d = p.diagnostics.filter((x) => x.rule === 'IN-002');
    expect(d).toHaveLength(1);
    expect(d[0]!.range).toMatchObject({ startLine: 7, startCol: 3 });
    expect(d[0]!.related).toEqual([{ startLine: 4, startCol: 3, endLine: 4, endCol: 4 }]);
    expect(p.ok).toBe(false);
  });

  it('TC-E01-12 conflict markers give IN-004 with the marker lines and no parse error', () => {
    const text = 'type: object\n<<<<<<< current\nmaxLength: 1\n||||||| base\nmaxLength: 2\n=======\nmaxLength: 3\n>>>>>>> incoming\n';
    const p = parseYaml(text);
    expect(p.diagnostics.map((d) => d.rule)).toEqual(['IN-004']);
    expect(p.diagnostics[0]!.related!.map((r) => r.startLine)).toEqual([2, 4, 6, 8]);
  });

  it('TC-E01-13 anchors, aliases, custom tags, numeric keys and deep nesting are rejected', () => {
    const msgs = (t: string) => parseYaml(t).diagnostics.map((d) => `${d.rule}:${d.message}`);
    expect(msgs('a: &x 1\nb: *x\n')).toEqual(['IN-003:anchor-not-allowed', 'IN-003:alias-not-allowed']);
    expect(msgs('a: !custom 1\n')).toEqual(['IN-003:custom-tag']);
    expect(msgs('responses:\n  200:\n    description: ok\n')).toEqual(['IN-003:non-string-key']);
    let deep = '1';
    for (let i = 0; i < 257; i++) deep = `[${deep}]`;
    expect(msgs(`a: ${deep}\n`)).toContain('IN-003:nesting-too-deep');
    let ok = '1';
    for (let i = 0; i < 255; i++) ok = `[${ok}]`;
    expect(msgs(`a: ${ok}\n`)).toEqual([]);
    note(E, 'Parser fix (src/yaml/parse.ts): numeric, boolean and null map keys (for example an unquoted `200:`) were silently converted to strings; DD §6.3.1 requires string keys, so they now give IN-003 `non-string-key` (the value is still normalized so later stages can run). Canonical files never contain them because the serializer quotes such keys.');
  });

  it('TC-E01-14 line map of a 2,000-line operation file', () => {
    const r = rng(14);
    const op = operationValue(r, 1, 200, 60);
    // add block scalars and a keyed-array of servers
    (op as Record<string, unknown>).description = 'first line\nsecond line\n';
    (op as Record<string, unknown>).servers = [{ url: 'https://a', description: 'x\ny' }];
    const { text, lines } = serializeWithLineMap(parseYaml(serializeValue(op, 'Operation', { links: [] })).doc, 'Operation', { comments: ['# a header comment', '# another'] });
    const all = text.split('\n');
    const total = all.length - 1;
    expect(total).toBeGreaterThan(2000);
    expect(lineMap(text, 'Operation')).toEqual(lines);
    // independent oracle from indentation: an entry ends before the next non-empty line indented at or left of its start
    const indent = (l: string) => l.length - l.trimStart().length;
    let checked = 0;
    const blocks = [...lines.values()].filter((x) => x.block);
    for (const [id, e] of lines) {
      if (id === '') { expect(e.start).toBe(3); expect(e.end).toBe(total); continue; }
      const startText = all[e.start - 1]!;
      const lastSeg = id.slice(id.lastIndexOf('/') + 1);
      let col: number;
      if (lastSeg.endsWith(']')) col = indent(startText); // element: its "- " marker column
      else {
        col = /^[ -]*/.exec(startText)![0].length; // key column after any "- " markers
        const key = lastSeg.replace(/\[.*$/, '').replace(/~1/g, '/').replace(/~2/g, '[').replace(/~3/g, ']').replace(/~0/g, '~');
        const rest = startText.slice(col);
        expect(rest.startsWith(key + ':') || rest.startsWith(`"${key}":`), `${id} at line ${e.start}: ${startText}`).toBe(true);
      }
      let end = e.start;
      for (let i = e.start; i < total; i++) {
        const l = all[i]!;
        if (l.trim() === '') { end = i + 1; continue; }
        if (indent(l) <= col) break;
        end = i + 1;
      }
      // trailing blank lines belong to a node only when they are block-scalar content (keep chomping)
      const inKeepBlock = (line: number) => blocks.some((b) => b.start < line && b.end >= line);
      while (end > e.start && all[end - 1]!.trim() === '' && !inKeepBlock(end)) end--;
      expect(e.end, `${id} end`).toBe(end);
      expect(e.block, id).toBe(/: [|>][-+]?$|^\s*- [|>][-+]?$/.test(startText));
      checked++;
    }
    expect(checked).toBeGreaterThan(1500);
    expect(lines.get('parameters[header:p0]')).toBeDefined();
    expect([...lines.values()].some((x) => x.block)).toBe(true);
    measure(E, 'linemap.entries', lines.size);
    measure(E, 'linemap.lines', total);
  });
});
