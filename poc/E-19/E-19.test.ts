import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mergeFile, type MergeFileResult } from '../../src/merge/engine.ts';
import { takeSide } from '../../src/merge/render.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { clone, deepEqual } from '../../src/util/canon.ts';
import { GitSandbox } from '../../test/harness/gitSandbox.ts';
import { measure, note } from '../lib.ts';

const S = (v: unknown) => serializeValue(v, 'Schema');
const O = (v: unknown) => serializeValue(v, 'Operation');
const valueOf = (t: string) => toValue(parseYaml(t));

/** Lines of the current section of the n-th marker region. */
function sections(text: string, L = 7): { current: string[]; base: string[]; incoming: string[] }[] {
  const out: { current: string[]; base: string[]; incoming: string[] }[] = [];
  let st: 'out' | 'current' | 'base' | 'incoming' = 'out';
  for (const l of text.split('\n')) {
    if (l.startsWith('<'.repeat(L) + ' ')) { out.push({ current: [], base: [], incoming: [] }); st = 'current'; continue; }
    if (st !== 'out' && l.startsWith('|'.repeat(L) + ' ')) { st = 'base'; continue; }
    if (st !== 'out' && l === '='.repeat(L)) { st = 'incoming'; continue; }
    if (st !== 'out' && l.startsWith('>'.repeat(L) + ' ')) { st = 'out'; continue; }
    if (st !== 'out') out[out.length - 1]![st].push(l);
  }
  return out;
}

function sidesOk(r: MergeFileResult): void {
  for (const s of ['current', 'base', 'incoming'] as const) {
    const t = takeSide(r.text, s);
    const p = parseYaml(t);
    expect(p.ok, `${s} parses`).toBe(true);
    expect(t).toBe(r.variants![s]);
    expect(deepEqual(toValue(p), valueOf(r.variants![s]))).toBe(true);
  }
}

function nest(depth: number, leaf: Record<string, unknown>): Record<string, unknown> {
  let v: Record<string, unknown> = { type: 'object', properties: { leaf } };
  for (let d = 1; d < depth; d++) v = { type: 'object', properties: { [`n${d}`]: v } };
  return v;
}

describe('E-19 conflict block rendering', () => {
  it('TC-E19-01 scalar conflict at depth 1, 4 and 8: block = the enclosing entry only', () => {
    for (const depth of [1, 4, 8]) {
      const b = nest(depth, { type: 'string', maxLength: 5, minLength: 1 });
      const c = JSON.parse(JSON.stringify(b).replace('"maxLength":5', '"maxLength":10'));
      const i = JSON.parse(JSON.stringify(b).replace('"maxLength":5', '"maxLength":20'));
      const r = mergeFile(S(b), S(c), S(i), 'local-schema');
      const sec = sections(r.text);
      expect(sec.length).toBe(1);
      expect(sec[0]!.current.map((l) => l.trim())).toEqual(['maxLength: 10']);
      expect(sec[0]!.base.map((l) => l.trim())).toEqual(['maxLength: 5']);
      expect(sec[0]!.incoming.map((l) => l.trim())).toEqual(['maxLength: 20']);
      sidesOk(r);
    }
  });

  it('TC-E19-02 conflict next to a block scalar: block never starts or ends inside it', () => {
    const long = 'First line.\n\nThird line after a blank line.\nFourth line.';
    const b = { type: 'object', properties: { a: { description: long, type: 'string', maxLength: 5 } } };
    const c = clone(b); c.properties.a.maxLength = 6;
    const i = clone(b); i.properties.a.maxLength = 7;
    const r = mergeFile(S(b), S(c), S(i), 'local-schema');
    expect(sections(r.text)[0]!.current.map((l) => l.trim())).toEqual(['maxLength: 6']);
    expect(r.text).toContain('description: |-\n      First line.\n\n      Third line');
    sidesOk(r);
    // conflict on the block scalar itself: the whole entry, all lines of the block scalar
    const c2 = clone(b); c2.properties.a.description = long.replace('Third', 'THIRD (c)');
    const i2 = clone(b); i2.properties.a.description = long.replace('Third', 'THIRD (i)');
    const r2 = mergeFile(S(b), S(c2), S(i2), 'local-schema');
    const s2 = sections(r2.text)[0]!;
    expect(s2.current[0]!.trim()).toBe('description: |-');
    expect(s2.current.length).toBe(5);
    sidesOk(r2);
  });

  it('TC-E19-03 conflict inside a sequence of maps: block = the sequence element', () => {
    const op = { 'x-apispectree-route': 'GET /x', parameters: [{ name: 'a', in: 'query', schema: { type: 'string' } }], responses: { '200': { description: 'ok' } } };
    const c = clone(op); c.parameters.push({ name: 'z', in: 'query', schema: { type: 'integer' } } as never);
    const i = clone(op); i.parameters.push({ name: 'z', in: 'query', schema: { type: 'boolean' } } as never);
    const r = mergeFile(O(op), O(c), O(i), 'operation');
    expect(r.conflicts.map((x) => `${x.rule}@${x.identityPath}`)).toEqual(['MG-003@parameters[query:z]']);
    const s = sections(r.text)[0]!;
    expect(s.current.map((l) => l.trim())).toEqual(['- name: z', 'in: query', 'schema:', 'type: integer']);
    expect(s.base).toEqual([]);
    sidesOk(r);
    // an entry inside an element (not the first key) stays an entry
    const c2 = clone(op); (c2.parameters[0] as Record<string, unknown>).description = 'x';
    const b2 = clone(op); (b2.parameters[0] as Record<string, unknown>).description = 'base';
    const i2 = clone(op); (i2.parameters[0] as Record<string, unknown>).description = 'y';
    const r2 = mergeFile(O(b2), O(c2), O(i2), 'operation');
    expect(sections(r2.text)[0]!.current.map((l) => l.trim())).toEqual(['description: x']);
    sidesOk(r2);
  });

  it('TC-E19-04 conflict in properties: block = the property entry', () => {
    const b = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } } };
    const c = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' }, z: { type: 'string', format: 'uri' } } };
    const i = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' }, z: { type: 'integer' } } };
    const r = mergeFile(S(b), S(c), S(i), 'local-schema');
    const s = sections(r.text)[0]!;
    expect(s.current).toEqual(['  z:', '    type: string', '    format: uri']);
    expect(s.incoming).toEqual(['  z:', '    type: integer']);
    sidesOk(r);
  });

  it('TC-E19-05 two adjacent conflicts; two overlapping conflicts: one region', () => {
    const b = { type: 'object', properties: { a: { type: 'string', maxLength: 5, minLength: 1 } } };
    const c = clone(b); c.properties.a.maxLength = 6; c.properties.a.minLength = 2;
    const i = clone(b); i.properties.a.maxLength = 7; i.properties.a.minLength = 3;
    const r = mergeFile(S(b), S(c), S(i), 'local-schema');
    expect(r.conflicts.length).toBe(2);
    expect(sections(r.text).length).toBe(1);
    expect(r.conflicts[0]!.lines).toEqual(r.conflicts[1]!.lines);
    sidesOk(r);
    // overlapping: comment conflict owned by property a, and a value conflict inside a
    const base = 'type: object\nproperties:\n  # note\n  a:\n    type: string\n    maxLength: 5\n  b:\n    type: string\n';
    const cur = base.replace('# note', '# note (c)').replace('maxLength: 5', 'maxLength: 6');
    const inc = base.replace('# note', '# note (i)').replace('maxLength: 5', 'maxLength: 7');
    const r2 = mergeFile(base, cur, inc, 'local-schema');
    expect(r2.conflicts.map((x) => x.rule).sort()).toEqual(['MG-001', 'MG-007']);
    expect(sections(r2.text).length).toBe(1);
    sidesOk(r2);
  });

  it('TC-E19-06 MG-003 add/add: whole added node; empty base section', () => {
    const b = { type: 'object', properties: { a: { type: 'string' } } };
    const r = mergeFile(S(b), S({ ...b, properties: { ...b.properties, nn: { type: 'object', properties: { x: { type: 'string' } } } } }), S({ ...b, properties: { ...b.properties, nn: { type: 'object', properties: { y: { type: 'string' } } } } }), 'local-schema');
    const s = sections(r.text)[0]!;
    expect(s.base).toEqual([]);
    expect(s.current[0]).toBe('  nn:');
    expect(s.current.length).toBe(5);
    sidesOk(r);
    // add/add of a whole file (empty ancestor)
    const r2 = mergeFile(undefined, S({ type: 'string' }), S({ type: 'integer' }), 'shared-type');
    expect(r2.conflicts.map((c) => c.rule)).toEqual(['MG-003']);
    expect(sections(r2.text)[0]!.base).toEqual([]);
    sidesOk(r2);
  });

  it('TC-E19-07 MG-013: block = container of the pair', () => {
    const b = { type: 'object', properties: { s: { type: 'object', required: ['x'], properties: { x: { type: 'string' }, y: { type: 'string' } } }, t: { type: 'string' } } };
    const c = clone(b); delete (c.properties.s.properties as Record<string, unknown>).y;
    const i = clone(b); i.properties.s.required = ['x', 'y'];
    const r = mergeFile(S(b), S(c), S(i), 'local-schema');
    expect(r.conflicts.map((x) => `${x.rule}@${x.identityPath}`)).toEqual(['MG-013@properties/s']);
    const s = sections(r.text)[0]!;
    expect(s.current[0]).toBe('  s:');
    expect(s.current.some((l) => l.includes('t:'))).toBe(false);
    sidesOk(r);
  });

  it('TC-E19-08 marker size 7 and 11: markers repeated accordingly', () => {
    const b = { type: 'string', maxLength: 1 };
    for (const L of [7, 11]) {
      const r = mergeFile(S(b), S({ ...b, maxLength: 2 }), S({ ...b, maxLength: 3 }), 'shared-type', { markerSize: L });
      const lines = r.text.split('\n');
      expect(lines).toContain(`${'<'.repeat(L)} current`);
      expect(lines).toContain(`${'|'.repeat(L)} base`);
      expect(lines).toContain('='.repeat(L));
      expect(lines).toContain(`${'>'.repeat(L)} incoming`);
      expect(sections(r.text, L).length).toBe(1);
    }
  });

  // --------------------------------------------------------------------------------------------------------------
  function rng(seed: number) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function genSchema(r: () => number, depth: number, name: string): Record<string, unknown> {
    const props: Record<string, unknown> = {};
    const n = 2 + Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      const pn = `${name}${k}`;
      const t = r();
      if (depth > 0 && t < 0.25) props[pn] = genSchema(r, depth - 1, pn);
      else if (t < 0.45) props[pn] = { type: 'string', maxLength: 10 + k, ...(r() < 0.5 ? { description: `Line A of ${pn}.\nLine B.\n\nLine D of ${pn}.` } : {}) };
      else if (t < 0.6) props[pn] = { type: 'integer', minimum: 0, maximum: 100 + k };
      else if (t < 0.75) props[pn] = { type: 'string', enum: ['e1', 'e2', 'e3', 'e4'] };
      else if (t < 0.9) props[pn] = { type: 'array', items: depth > 0 && r() < 0.5 ? genSchema(r, depth - 1, `${pn}i`) : { type: 'string', format: 'uuid' } };
      else props[pn] = { type: 'string', description: `Single ${pn}` };
    }
    return { type: 'object', required: [Object.keys(props)[0]!], properties: props };
  }
  type Obj = Record<string, unknown>;
  /** All schema objects with their parent properties map and key. */
  function schemas(v: Obj, out: { node: Obj; parent?: Obj; key?: string }[] = [], parent?: Obj, key?: string) {
    out.push({ node: v, ...(parent ? { parent, key } : {}) });
    const props = v.properties as Obj | undefined;
    if (props) for (const [k, x] of Object.entries(props)) schemas(x as Obj, out, props, k);
    if (v.items && typeof v.items === 'object') schemas(v.items as Obj, out);
    return out;
  }
  /** Apply one random conflicting edit pair at a random site; returns false when the site does not fit. */
  function conflictPair(r: () => number, c: Obj, i: Obj, k: number): boolean {
    const sc = schemas(c);
    const si = schemas(i);
    const idx = Math.floor(r() * sc.length);
    const a = sc[idx]!;
    const b = si[idx];
    if (!b || a.key !== b.key || JSON.stringify(a.node) !== JSON.stringify(b.node)) return false;
    const kind = Math.floor(r() * 7);
    const pa = a.node.properties as Obj | undefined;
    const pb = b.node.properties as Obj | undefined;
    switch (kind) {
      case 0: // MG-001 scalar
        if (typeof a.node.maxLength === 'number') { a.node.maxLength = 1000 + k; b.node.maxLength = 2000 + k; return true; }
        if (typeof a.node.maximum === 'number') { a.node.maximum = 1000 + k; b.node.maximum = 2000 + k; return true; }
        return false;
      case 1: // MG-007 same line of a block scalar
        if (typeof a.node.description === 'string' && (a.node.description as string).includes('\n')) {
          a.node.description = (a.node.description as string).replace('Line B.', `Line B current ${k}.`);
          b.node.description = (b.node.description as string).replace('Line B.', `Line B incoming ${k}.`);
          return true;
        }
        return false;
      case 2: // MG-003 same new key, different content
        if (pa && pb) { pa[`zz${k}`] = { type: 'string', maxLength: k }; pb[`zz${k}`] = { type: 'integer', minimum: k }; return true; }
        return false;
      case 3: // MG-002 removed vs edited
        if (a.parent && b.parent && a.key && !(Array.isArray(a.node.required))) {
          delete a.parent[a.key];
          b.node['x-edited'] = k;
          return true;
        }
        return false;
      case 4: // MG-006 conflicting reorder of an enum
        if (Array.isArray(a.node.enum) && (a.node.enum as unknown[]).length >= 4) {
          const e = a.node.enum as string[];
          a.node.enum = [e[1], e[0], e[2], e[3]];
          const f = b.node.enum as string[];
          b.node.enum = [f[0], f[1], f[3], f[2]];
          return true;
        }
        return false;
      case 5: // MG-013 property removed vs required added
        if (pa && pb) {
          const ks = Object.keys(pa).filter((x) => !(a.node.required as string[] | undefined)?.includes(x) && x in pb);
          if (!ks.length) return false;
          delete pa[ks[0]!];
          b.node.required = [...((b.node.required as string[]) ?? []), ks[0]!];
          return true;
        }
        return false;
      default: // MG-001 on description text replaced as a single line
        if (typeof a.node.description === 'string' && !(a.node.description as string).includes('\n')) { a.node.description = `c ${k}`; b.node.description = `i ${k}`; return true; }
        return false;
    }
  }

  it('TC-E19-09 for every generated case, taking current / base / incoming textually parses and equals the auto result with that side', () => {
    const r = rng(19);
    let conflicts = 0;
    let cases = 0;
    let enlarged = 0;
    let wholeFile = 0;
    let fastRendered = 0;
    const byRule: Record<string, number> = {};
    for (let n = 0; conflicts < 2000 && n < 5000; n++) {
      const base = genSchema(r, 2 + Math.floor(r() * 2), 'p');
      const c = clone(base);
      const i = clone(base);
      const want = 1 + Math.floor(r() * 4);
      let made = 0;
      for (let k = 0; k < 12 && made < want; k++) if (conflictPair(r, c, i, k)) made++;
      if (!made) continue;
      const res = mergeFile(S(base), S(c), S(i), 'local-schema', { markerSize: r() < 0.2 ? 11 : 7 });
      if (res.clean) continue;
      cases++;
      conflicts += res.conflicts.length;
      for (const x of res.conflicts) byRule[x.rule] = (byRule[x.rule] ?? 0) + 1;
      enlarged += res.render!.enlarged;
      if (res.render!.fast) fastRendered++;
      if (res.conflicts.some((x) => x.anchor === '\u0000file')) wholeFile++;
      for (const s of ['current', 'base', 'incoming'] as const) {
        const t = takeSide(res.text, s);
        const p = parseYaml(t);
        if (!p.ok || t !== res.variants![s]) throw new Error(`case ${n}: side ${s} does not reproduce the auto result\n${res.text}`);
      }
    }
    measure('E-19', 'generated.cases', cases);
    measure('E-19', 'generated.conflicts', conflicts);
    measure('E-19', 'generated.byRule', byRule);
    measure('E-19', 'generated.enlargementSteps', enlarged);
    measure('E-19', 'generated.wholeFileFallbacks', wholeFile);
    measure('E-19', 'generated.fastBlockRendering.cases', fastRendered);
    measure('E-19', 'generated.parseableSides.percent', 100);
    expect(conflicts).toBeGreaterThanOrEqual(2000);
  });

  it('TC-E19-10 map-key conflict, take both: duplicate key; record says so; both excluded from validTakes', () => {
    const b = { type: 'object', properties: { a: { type: 'string', maxLength: 5 } } };
    const c = clone(b); c.properties.a.maxLength = 6;
    const i = clone(b); i.properties.a.maxLength = 7;
    const r = mergeFile(S(b), S(c), S(i), 'local-schema');
    const conf = r.conflicts[0]!;
    expect(conf.bothGivesDuplicateKey).toBe(true);
    expect(conf.validTakes).not.toContain('both');
    const both = parseYaml(takeSide(r.text, 'both'));
    expect(both.diagnostics.map((d) => d.rule)).toContain('IN-002');
    // MG-003 with overlapping keys: both is not valid either
    const r2 = mergeFile(S(b), S({ ...b, properties: { ...b.properties, z: { type: 'string' } } }), S({ ...b, properties: { ...b.properties, z: { type: 'integer' } } }), 'local-schema');
    expect(r2.conflicts[0]!.validTakes).not.toContain('both');
    expect(r2.conflicts[0]!.bothGivesDuplicateKey).toBe(true);
  });

  it('TC-E19-11 rendered file: IN-004 detects markers; git diff --check reports them', () => {
    const b = { type: 'string', maxLength: 1 };
    const r = mergeFile(S(b), S({ ...b, maxLength: 2 }), S({ ...b, maxLength: 3 }), 'shared-type');
    const p = parseYaml(r.text);
    expect(p.diagnostics.map((d) => d.rule)).toEqual(['IN-004']);
    const sb = GitSandbox.create({ 'api/shared/types/T.yaml': S(b) });
    try {
      writeFileSync(join(sb.dir, 'api/shared/types/T.yaml'), r.text);
      const d = sb.git(['diff', '--check'], { allowFail: true });
      expect(d.code).not.toBe(0);
      expect(d.stdout).toContain('leftover conflict marker');
      const out = spawnSync('git', ['merge-file', '-p', '--diff3', join(sb.dir, 'api/shared/types/T.yaml'), join(sb.dir, 'api/shared/types/T.yaml'), join(sb.dir, 'api/shared/types/T.yaml')], { encoding: 'utf8' });
      expect(out.status).toBe(0);
    } finally { sb.cleanup(); }
  });
});

afterAll(() => {
  note('E-19', 'Renderer builds the three variants by re-running the policy-parametric engine (conflicts at current/base/incoming), maps canonical line ranges per identity path (entry = key or "- " line, extended upward over its comment lines; end = next sibling start - 1), merges overlapping/adjacent blocks, and verifies that taking each side textually reproduces that side\'s canonical text byte for byte; failing regions are enlarged to the parent entry (task fallback) up to the whole file.');
  note('E-19', 'Fast path (latency): when every region has one anchor and the file has no comments, only the blocks of the base and incoming variants are serialized (standalone `{key: value}` in the parent context or `[element]`, re-indented) and each composed side is verified by re-parsing against that side\'s auto-result value; otherwise the full three-text composition is used. generated.fastBlockRendering.cases counts how often the fast path produced byte-identical files.');
  note('E-19', 'A block for a node that the current side removed (MG-002 with current = delete) is the enclosing entry that still exists in current; this follows DD §6.14.7 step 2 literally (the smallest entry of R containing the node) and keeps each side parseable.');
  note('E-19', 'The engine keeps its own line map (src/merge/render.ts entryMap) instead of src/yaml/linemap.ts because block extents must include commentBefore lines and element identities must include the duplicate-disambiguation suffix used by the engine.');
});
