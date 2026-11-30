import { describe, it, expect } from 'vitest';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { assembleAndInline, bundleTree } from '../../src/bundle/bundle.ts';
import { compose } from '../../src/compose/compose.ts';
import { merge } from 'allof-merge';
import { ALLOF_MERGE_MESSAGES, mapLibraryMessage } from '../../src/compose/errors.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { getAt, isPlainObject, parsePointer } from '../../src/util/canon.ts';
import { measure, note } from '../lib.ts';
import { rng } from '../E-01/gen.ts';
import { comp, composeTree, schemaFile, treeFiles, treeOf } from './fixtures.ts';

const E = 'E-09';
note(E, 'TC-E09-12 pending: rendering in Swagger UI, Redoc and Scalar needs a headless browser and the renderer packages, which are not installed and cannot be added (package.json is frozen); the check also includes a manual screenshot review. The automated part that is covered: no allOf remains in merged output (TC-E09-04, TC-E09-05) and discriminator mappings resolve (TC-E09-06).');
note(E, 'TC-E09-13 pending: no Java or TypeScript OpenAPI generator is available offline (backlog G-29/G-30 side-check).');
const hasAllOf = (v: unknown): boolean => Array.isArray(v) ? v.some(hasAllOf) : isPlainObject(v) ? ('allOf' in v || Object.values(v).some(hasAllOf)) : false;

describe('E-09 allof-merge qualification and source maps', () => {
  it('TC-E09-01 a plain allOf of two objects becomes one flat schema', async () => {
    const r = await composeTree(await treeOf({
      A: { allOf: [{ $ref: './B.yaml' }, { type: 'object', required: ['y'], properties: { y: { type: 'string' } } }] },
      B: { type: 'object', required: ['x'], properties: { x: { type: 'integer' } } },
    }, 'A'));
    expect(r.errors).toEqual([]);
    expect(comp(r.value, 'A')).toEqual({ type: 'object', required: ['x', 'y'], properties: { x: { type: 'integer' }, y: { type: 'string' } } });
  });

  it('TC-E09-02 $ref with sibling keywords is merged (mergeRefSibling)', async () => {
    const r = await composeTree(await treeOf({ A: { type: 'object', properties: { b: { $ref: './B.yaml', description: 'sibling', maxLength: 3 } } }, B: { type: 'string', minLength: 1, maxLength: 10 } }, 'A'));
    expect(r.errors).toEqual([]);
    expect((comp(r.value, 'A').properties as Record<string, unknown>).b).toEqual({ type: 'string', minLength: 1, maxLength: 3, description: 'sibling' });
  });

  it('TC-E09-03 oneOf with sibling keywords is merged into each branch (mergeCombinarySibling)', async () => {
    const r = await composeTree(await treeOf({ A: { type: 'object', required: ['k'], discriminator: { propertyName: 'k' }, oneOf: [{ properties: { k: { const: 'a' } } }, { properties: { k: { const: 'b' } } }] } }, 'A'));
    expect(r.errors).toEqual([]);
    const a = comp(r.value, 'A');
    expect(a.discriminator).toEqual({ propertyName: 'k' });
    expect(a.oneOf).toEqual([{ type: 'object', required: ['k'], properties: { k: { const: 'a' } } }, { type: 'object', required: ['k'], properties: { k: { const: 'b' } } }]);
    expect(Object.keys(a).sort()).toEqual(['discriminator', 'oneOf']);
  });

  it('TC-E09-04 nested allOf three levels deep becomes flat', async () => {
    const r = await composeTree(await treeOf({
      A: { allOf: [{ $ref: './B.yaml' }, { properties: { a: { type: 'string' } } }] },
      B: { allOf: [{ $ref: './C.yaml' }, { properties: { b: { type: 'string' } } }] },
      C: { allOf: [{ type: 'object' }, { allOf: [{ properties: { c: { type: 'string' } } }, { required: ['c'] }] }] },
    }, 'A'));
    expect(r.errors).toEqual([]);
    expect(comp(r.value, 'A')).toEqual({ type: 'object', properties: { c: { type: 'string' }, b: { type: 'string' }, a: { type: 'string' } }, required: ['c'] });
    expect(hasAllOf(r.value)).toBe(false);
  });

  it('TC-E09-05 recursion through allOf keeps a $ref at the cycle point', async () => {
    const r = await composeTree(await treeOf({
      Node: { allOf: [{ $ref: './NodeBase.yaml' }, { properties: { children: { type: 'array', items: { $ref: './Node.yaml' } }, parent: { $ref: './Node.yaml', description: 'up' } } }] },
      NodeBase: { type: 'object', properties: { id: { type: 'string' } } },
    }, 'Node'));
    const n = comp(r.value, 'Node');
    expect((n.properties as Record<string, Record<string, unknown>>).children!.items).toEqual({ $ref: '#/components/schemas/Node' });
    expect(hasAllOf(r.value)).toBe(false);
    expect(r.errors).toEqual([]);
    // a $ref sibling on a self-reference is merged one level deep, and the cycle point inside keeps the $ref
    const parent = (n.properties as Record<string, Record<string, unknown>>).parent!;
    expect(parent.description).toBe('up');
    expect(JSON.stringify(parent)).toContain('"$ref":"#/components/schemas/Node');
  });

  it('TC-E09-06 a discriminator hierarchy is flattened, mappings stay valid, BD-002 lists it', async () => {
    const schemas = {
      Pet: { type: 'object', required: ['petType'], properties: { petType: { type: 'string' } }, discriminator: { propertyName: 'petType', mapping: { cat: './Cat.yaml', dog: './Dog.yaml', bird: './Bird.yaml' } } },
      Cat: { allOf: [{ $ref: './Pet.yaml' }, { properties: { meow: { type: 'boolean' } } }] },
      Dog: { allOf: [{ $ref: './Pet.yaml' }, { properties: { bark: { type: 'boolean' } } }] },
      Bird: { allOf: [{ $ref: './Pet.yaml' }, { properties: { wings: { type: 'integer' } } }] },
      PetUnion: { oneOf: [{ $ref: './Cat.yaml' }, { $ref: './Dog.yaml' }, { $ref: './Bird.yaml' }], discriminator: { propertyName: 'petType', mapping: { cat: './Cat.yaml', dog: './Dog.yaml', bird: './Bird.yaml' } } },
    };
    const t = await treeOf(schemas, 'PetUnion');
    const r = await composeTree(t);
    expect(r.flattenedHierarchies).toEqual([{ parent: 'Pet', children: ['Bird', 'Cat', 'Dog'] }]);
    for (const c of ['Cat', 'Dog', 'Bird']) {
      const s = comp(r.value, c);
      expect(s.allOf).toBeUndefined();
      expect((s.properties as Record<string, unknown>).petType).toEqual({ type: 'string' });
    }
    const mapping = (comp(r.value, 'PetUnion').discriminator as { mapping: Record<string, string> }).mapping;
    for (const target of Object.values(mapping)) expect(getAt(r.value, parsePointer(target))).toBeDefined();
    const b = await bundleTree(t, { allof: 'merge' });
    expect(b.findings.filter((f) => f.rule === 'BD-002').map((f) => f.level)).toEqual(['W']);
    expect(b.blocked).toBe(false);
    const keep = await bundleTree(t, { allof: 'keep' });
    expect(keep.findings.filter((f) => f.rule === 'BD-002')).toEqual([]);
  });

  it('TC-E09-07 if/then/else in members and unevaluatedProperties are BD-003, never silent; allOf inside not is merged', async () => {
    // allof-merge 1.x merges an allOf inside `not` exactly (0.6.8 left it unmerged, which was BD-003)
    const notCase = await composeTree(await treeOf({ A: { not: { allOf: [{ type: 'string' }, { minLength: 3 }] } } }, 'A'));
    expect(notCase.errors).toEqual([]);
    expect(comp(notCase.value, 'A')).toEqual({ not: { type: 'string', minLength: 3 } });
    const cases: [string, Record<string, object>, string][] = [
      ['if/then/else in members', { A: { allOf: [{ if: { properties: { k: { const: 1 } } }, then: { required: ['a'] }, else: { required: ['c'] } }, { if: { properties: { k: { const: 2 } } }, then: { required: ['b'] } }] } }, 'if'],
      ['unevaluatedProperties', { A: { allOf: [{ properties: { a: { type: 'string' } } }, { unevaluatedProperties: false }] } }, 'unevaluatedProperties'],
      ['prefixItems with items', { A: { allOf: [{ prefixItems: [{ type: 'string' }] }, { items: { type: 'integer' } }] } }, 'prefixItems'],
      ['dependentSchemas', { A: { allOf: [{ dependentSchemas: { a: { required: ['b'] } } }, { type: 'object' }] } }, 'dependentSchemas'],
      ['differing format', { A: { allOf: [{ type: 'string', format: 'email' }, { format: 'uuid' }] } }, 'format'],
    ];
    for (const [name, schemas, keyword] of cases) {
      const t = await treeOf(schemas, 'A');
      const r = await composeTree(t);
      expect(r.errors.map((e) => e.kind), name).toContain('unsupported');
      expect(r.errors.some((e) => (e.detail as { keyword?: string }).keyword === keyword), name).toBe(true);
      const b = await bundleTree(t, { allof: 'merge' });
      expect(b.findings.some((f) => f.rule === 'BD-003'), name).toBe(true);
      expect(b.blocked, name).toBe(true);
    }
    // a manifest exception accepts a known BD-003 (HLD: "Manual, or a manifest exception with a reason")
    const files = treeFiles({ A: { allOf: [{ properties: { a: { type: 'string' } } }, { unevaluatedProperties: false }] } }, 'A');
    files['aspec.yaml'] = serializeValue({ format: 1, name: 'test-api', dialect: '3.1', lint: { exceptions: [{ rule: 'BD-003', file: schemaFile('A'), reason: 'reviewed' }] } }, 'Opaque');
    const ok = await bundleTree(await loadTree(new MemoryStore(files)), { allof: 'merge' });
    expect(ok.findings.filter((f) => f.rule === 'BD-003')).toEqual([]);
  });

  it('TC-E09-08 type string vs integer is BD-001 with both member origins', async () => {
    const t = await treeOf({ A: { allOf: [{ $ref: './S.yaml' }, { $ref: './I.yaml' }] }, S: { type: 'string' }, I: { type: 'integer' } }, 'A');
    const r = await composeTree(t);
    const e = r.errors.find((x) => x.kind === 'conflict')!;
    expect(e.pointer).toBe('/components/schemas/A');
    expect(e.members.map((m) => `${m.file}#${m.pointer}`)).toEqual([`${schemaFile('S')}#/type`, `${schemaFile('I')}#/type`]);
    expect(e.members.every((m) => m.role === 'allOf-member')).toBe(true);
    const b = await bundleTree(t, { allof: 'merge' });
    const f = b.findings.find((x) => x.rule === 'BD-001')!;
    expect(f.location.file).toBe(schemaFile('S'));
    expect(f.related!.map((x) => x.file)).toEqual([schemaFile('I')]);
    // number with integer is satisfiable: allof-merge 1.x merges it to integer (0.6.8 failed, which the adapter mapped to BD-003)
    const ni = await composeTree(await treeOf({ A: { allOf: [{ type: 'number' }, { type: 'integer' }] } }, 'A'));
    expect(ni.errors).toEqual([]);
    expect(comp(ni.value, 'A')).toEqual({ type: 'integer' });
    note(E, 'allof-merge 1.1.0 treats `integer` as a subset of `number`, so `number` with `integer` merges to `integer` without an error; 0.6.8 intersected type names, reported "Could not merge values" and dropped the component (mapped to BD-003).');
  });

  it('TC-E09-09 disjoint enum and minimum 10 vs maximum 5 are BD-001', async () => {
    const en = await composeTree(await treeOf({ A: { allOf: [{ enum: ['a', 'b'] }, { enum: ['c'] }] } }, 'A'));
    expect(en.errors.map((e) => [e.kind, (e.detail as { keyword: string }).keyword])).toEqual([['conflict', 'enum']]);
    const bo = await composeTree(await treeOf({ A: { allOf: [{ type: 'integer', minimum: 10 }, { maximum: 5 }] } }, 'A'));
    expect(bo.errors.map((e) => [e.kind, (e.detail as { keyword: string }).keyword])).toEqual([['conflict', 'minimum/maximum']]);
    expect(bo.errors[0]!.members.map((m) => m.pointer)).toEqual(['/allOf/0/minimum', '/allOf/1/maximum']);
    const ex = await composeTree(await treeOf({ A: { allOf: [{ exclusiveMinimum: 5 }, { maximum: 5 }] } }, 'A'));
    expect(ex.errors.map((e) => e.kind)).toEqual(['conflict']);
    const len = await composeTree(await treeOf({ A: { type: 'object', properties: { p: { allOf: [{ minLength: 4 }, { maxLength: 2 }] } } } }, 'A'));
    expect(len.errors.map((e) => e.pointer)).toEqual(['/components/schemas/A/properties/p']);
    // a contradiction inside a oneOf branch is swallowed by the library (the branch is dropped); the adapter reports it
    const br = await composeTree(await treeOf({ A: { type: 'string', oneOf: [{ type: 'integer' }, { minLength: 1 }] } }, 'A'));
    expect(br.errors.map((e) => [e.kind, e.pointer])).toEqual([['conflict', '/components/schemas/A/oneOf/0']]);
    expect((comp(br.value, 'A').oneOf as unknown[]).length).toBe(1);
    note(E, 'allof-merge 0.6.8 merges minimum/maximum (and the length, item and property bounds) with max/min without checking the interval, so `minimum: 10` with `maximum: 5` passes silently; a contradiction below a oneOf/anyOf is not reported at all: the branch is removed (onMergeError fires only when fewer than two branches remain). The adapter detects both before and after merging.');
  });

  it('TC-E09-10 source map on merged nodes has allOf-member and ref-sibling roles with the right origins', async () => {
    const t = await treeOf({
      A: { allOf: [{ $ref: './B.yaml' }, { type: 'object', required: ['y'], properties: { y: { type: 'string', description: 'inline y' } } }], description: 'A itself' },
      B: { type: 'object', required: ['x'], properties: { x: { $ref: './C.yaml', description: 'x sibling', maxLength: 5 } } },
      C: { type: 'string', minLength: 1 },
    }, 'A');
    const b = await bundleTree(t, { allof: 'merge' });
    expect(b.findings).toEqual([]);
    const sm = b.sourceMap('test-api.yaml');
    const at = (p: string) => sm.mappings[p]?.[0];
    const look = (p: string) => { const o = b.origins.lookup(p)!; return `${o.file.split('/').pop()}#${o.pointer}:${o.role}`; };
    expect(look('/components/schemas/A/description')).toBe('A.yaml#/description:definition');
    expect(look('/components/schemas/A/properties/x')).toBe('B.yaml#/properties/x:allOf-member');
    expect(look('/components/schemas/A/properties/y')).toBe('A.yaml#/allOf/1/properties/y:allOf-member');
    expect(look('/components/schemas/A/properties/y/description')).toBe('A.yaml#/allOf/1/properties/y/description:allOf-member');
    expect(look('/components/schemas/A/properties/x/description')).toBe('B.yaml#/properties/x/description:ref-sibling');
    expect(look('/components/schemas/A/properties/x/minLength')).toBe('C.yaml#/minLength:allOf-member');
    expect(look('/components/schemas/B/properties/x/maxLength')).toBe('B.yaml#/properties/x/maxLength:ref-sibling');
    expect(look('/components/schemas/B/properties/x/type')).toBe('C.yaml#/type:allOf-member');
    const required = b.origins.lookupAll('/components/schemas/A/required')!;
    expect(required.map((o) => o.file.split('/').pop())).toEqual(['B.yaml', 'A.yaml']);
    const roles = new Set(Object.values(sm.mappings).flatMap((os) => os.map((o) => o.role)));
    expect(roles.has('allOf-member')).toBe(true);
    expect(roles.has('ref-sibling')).toBe(true);
    expect(at('/components/schemas/A/properties/x/description')!.range).toMatchObject({ startLine: 7 });
    measure(E, 'sourcemap.entries', Object.keys(sm.mappings).length);
  });

  it('TC-E09-11 origin oracle: 200 random merged keywords, at least 95 % attributed to the right member', async () => {
    // Synthetic corpus with origins known by construction: every member carries unique values (descriptions,
    // titles, bounds, property names), so the member that must own each merged keyword is determined by its value.
    const r = rng(911);
    const schemas: Record<string, object> = {};
    const owner = new Map<string, string>(); // unique value -> file#pointer
    const N = 40;
    for (let i = 0; i < N; i++) {
      const nMembers = 2 + Math.floor(r() * 3);
      const allOf: object[] = [];
      for (let j = 0; j < nMembers; j++) {
        const inline = r() < 0.4;
        const name = `M${i}x${j}`;
        const file = inline ? schemaFile(`S${i}`) : schemaFile(name);
        const base = inline ? `/allOf/${j}` : '';
        const props: Record<string, object> = {};
        for (let k = 0; k < 2; k++) {
          const pn = `p${i}_${j}_${k}`;
          props[pn] = { type: 'string', maxLength: 100 + i * 10 + j, description: `d:${pn}` };
          owner.set(`prop:${pn}`, `${file}#${base}/properties/${pn}`);
        }
        const m: Record<string, unknown> = { type: 'object', description: `desc:${name}`, properties: props, maxProperties: 50 - j - i % 3 };
        if (r() < 0.5) m.title = `title:${name}`;
        owner.set(`desc:${name}`, `${file}#${base}/description`);
        owner.set(`title:${name}`, `${file}#${base}/title`);
        if (inline) allOf.push(m);
        else { schemas[name] = m; allOf.push({ $ref: `./${name}.yaml` }); }
      }
      schemas[`S${i}`] = { allOf, required: [`p${i}_0_0`] };
    }
    schemas.Root = { type: 'object', properties: Object.fromEntries(Array.from({ length: N }, (_, i) => [`s${i}`, { $ref: `./S${i}.yaml` }])) };
    const t = await loadTree(new MemoryStore(treeFiles(schemas, 'Root')));
    expect(t.findings).toEqual([]);
    const b = await bundleTree(t, { allof: 'merge' });
    expect(b.findings).toEqual([]);
    // candidate keywords: description, title and properties/<p> (+ /description, /maxLength) of every merged S<i>
    const cands: { ptr: string; key: string; expectPtr?: string }[] = [];
    for (let i = 0; i < N; i++) {
      const s = comp(b.doc!, `S${i}`);
      const base = `/components/schemas/S${i}`;
      cands.push({ ptr: `${base}/description`, key: String(s.description) });
      if (s.title) cands.push({ ptr: `${base}/title`, key: String(s.title) });
      for (const pn of Object.keys(s.properties as object)) {
        cands.push({ ptr: `${base}/properties/${pn}`, key: `prop:${pn}` });
        cands.push({ ptr: `${base}/properties/${pn}/description`, key: `prop:${pn}`, expectPtr: '/description' });
        cands.push({ ptr: `${base}/properties/${pn}/maxLength`, key: `prop:${pn}`, expectPtr: '/maxLength' });
      }
    }
    let match = 0;
    const misses: string[] = [];
    for (let n = 0; n < 200; n++) {
      const c = cands[Math.floor(r() * cands.length)]!;
      const expected = owner.get(c.key)! + (c.expectPtr ?? '');
      const o = b.origins.lookup(c.ptr)!;
      const got = `${o.file}#${o.pointer}`;
      if (got === expected && o.role === 'allOf-member') match++;
      else misses.push(`${c.ptr}: ${got} (${o.role}) != ${expected}`);
    }
    measure(E, 'origins.oracleMatch', `${match}/200`);
    measure(E, 'origins.precision', match / 200);
    expect(match / 200, misses.slice(0, 5).join('\n')).toBeGreaterThanOrEqual(0.95);
    note(E, 'TC-E09-11 uses a synthetic oracle instead of a manual review: members carry unique descriptions, titles, bounds and property names, so the member that owns each merged keyword is known by construction. The manual 200-keyword review on the external corpus remains to be done.');
    // measurement: merge time and memory on a larger generated composition
    const big: Record<string, object> = {};
    for (let i = 0; i < 1500; i++) big[`B${i}`] = { allOf: [{ $ref: i % 10 === 9 ? './Leaf.yaml' : `./B${i + 1}.yaml` }, { properties: { [`f${i}`]: { type: 'string', maxLength: i + 1 } }, required: [`f${i}`] }] };
    big.Leaf = { type: 'object', properties: { leaf: { type: 'string' } } };
    big.BRoot = { type: 'object', properties: Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`b${i}`, { $ref: `./B${i * 10}.yaml` }])) };
    const bigTree = await loadTree(new MemoryStore(treeFiles(big, 'BRoot')));
    const staged = await assembleAndInline(bigTree);
    global.gc?.();
    const heap0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const cr = compose(staged.doc, staged.origins);
    const ms = performance.now() - t0;
    const t1 = performance.now();
    merge(staged.doc, { mergeRefSibling: true, mergeCombinarySibling: true });
    measure(E, 'merge.largest.libraryOnlyMs', Math.round(performance.now() - t1));
    measure(E, 'merge.largest.schemas', 1501);
    measure(E, 'merge.largest.ms', Math.round(ms));
    measure(E, 'merge.largest.heapDeltaMiB', Number(((process.memoryUsage().heapUsed - heap0) / 1048576).toFixed(1)));
    measure(E, 'merge.largest.errors', cr.errors.length);
  });

  it('TC-E09-11b library error table maps every message of the pinned version', () => {
    expect(mapLibraryMessage('Could not merge values, they are probably incompatible')).toBe('conflict');
    expect(mapLibraryMessage('Cannot resolve $ref')).toBe('unsupported');
    expect(mapLibraryMessage('Merge rule not found for key: foo')).toBe('unsupported');
    expect(mapLibraryMessage('something new in a later version')).toBe('unsupported');
    expect(ALLOF_MERGE_MESSAGES).toHaveLength(4);
  });

  it.skip('TC-E09-12 render merged bundles in Swagger UI, Redoc and Scalar (pending: no headless browser or renderer packages installed offline; manual screenshot review)', () => {});

  it.skip('TC-E09-13 generator side-check on the keep output (pending: no Java or TypeScript OpenAPI generator available offline)', () => {});
});
