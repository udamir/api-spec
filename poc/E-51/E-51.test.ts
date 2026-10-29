import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { fastEmit } from '../../src/yaml/fastemit.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { deepEqual } from '../../src/util/canon.ts';
import { bundleOf, entityTree, put } from '../E-36/fixture.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { foldersFiles, foldersTree, withRootIndex } from './layouts.ts';
import { hashes } from './probe.ts';
import { measure, note, REPO_ROOT } from '../lib.ts';

type Obj = Record<string, unknown>;
const shuffle = <T,>(xs: T[], seed: number) => { const a = [...xs]; let s = seed; for (let i = a.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) & 0x7fffffff; const j = s % (i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };
/** Shuffle keyword order everywhere except the order of property names (authored order is kept by design). */
const permute = (v: unknown, seed: number, keep = false): unknown => Array.isArray(v) ? v.map((x) => permute(x, seed)) : v && typeof v === 'object' ? Object.fromEntries((keep ? Object.entries(v as Obj) : shuffle(Object.entries(v as Obj), seed)).map(([k, x]) => [k, permute(x, seed + 1, k === 'properties')])) : v;

describe('E-51 determinism, canonical form and layouts', () => {
  it('TC-E51-01 canonical key order for entity files, view files, x-aspec-entity and x-aspec-rev', async () => {
    const files = entityTreeFiles();
    let checked = 0;
    for (const [p, text] of Object.entries(files)) {
      if (!p.startsWith('api/model/')) continue;
      const kind = p.endsWith('examples.yaml') ? 'entity-examples' : p.includes('/views/') ? 'entity-view' : 'entity';
      const v = toValue(parseYaml(text));
      for (const seed of [1, 7, 42]) {
        const again = serializeValue(permute(v, seed), rootContextForKind(kind), {});
        if (kind === 'entity-examples') continue; // records are opaque: authored order is kept (checked below)
        expect(again).toBe(text);
        checked++;
      }
    }
    measure('E-51', 'canonicalOrder.filesChecked', checked);
    // properties keep authored order (decision: field order is meaning for readers and generators), required is a set
    const ent = serializeValue({ type: 'object', properties: { b: { type: 'string' }, a: { type: 'string' } } }, rootContextForKind('entity'), {});
    expect(ent.indexOf('  b:')).toBeLessThan(ent.indexOf('  a:'));
    const view = serializeValue({ allOf: [{ $ref: '../E.yaml' }, { required: ['z', 'a'] }] }, rootContextForKind('entity-view'), {});
    expect(view).toContain('- a\n      - z');
    // x-aspec-rev: an opaque extension; keys keep the writer's order
    const rev = (r: Obj) => serializeValue({ type: 'object', 'x-aspec-rev': r }, rootContextForKind('entity'), {});
    const a = rev({ revision: 7, changes: { '5': 'LB-88', '7': 'LB-123' }, uses: { Schedule: 2, CoreSymbol: 7 } });
    const b = rev({ uses: { CoreSymbol: 7, Schedule: 2 }, changes: { '7': 'LB-123', '5': 'LB-88' }, revision: 7 });
    const sameBytes = a === b;
    measure('E-51', 'xAspecRev.permutationStable', sameBytes);
    expect(sameBytes).toBe(false);
    note('E-51', 'TC-E51-01: entity and view files are canonical under key permutation (Schema context: keyword order, required sorted, properties and allOf in authored order). x-aspec-entity and x-aspec-rev are opaque to the serializer: their inner keys keep the writer\'s order, so byte stability rests on the single writer (src/workflow/rev.ts blockValue: revision, changes by number, uses by code point). A hand edit or a text merge can leave another order that the serializer will not normalize. Proposal: an XAspecRev context in src/oas (order revision, changes, uses; changes ordered numerically, uses by code point) so fix and the serializer canonicalize it; examples.yaml records keep authored order by design (record names are opaque).');
  });

  it('TC-E51-02 the serializer handles boolean schemas and is idempotent (property test)', () => {
    const leaf = fc.oneof(fc.constant(false), fc.constant(true), fc.record({ type: fc.constantFrom('string', 'integer'), maximum: fc.integer({ min: 0, max: 9 }) }, { requiredKeys: ['type'] }));
    const props = fc.dictionary(fc.constantFrom('id', 'name', 'b', 'a', 'items', 'type', 'x-y', '10', '9'), leaf, { maxKeys: 6 });
    const view = fc.record({ required: fc.uniqueArray(fc.constantFrom('id', 'name', 'a', 'b'), { maxLength: 3 }), properties: props, unevaluatedProperties: fc.constantFrom(false, undefined as unknown as boolean), items: fc.constantFrom(false, true, undefined as unknown as boolean) }, { requiredKeys: ['properties'] });
    let runs = 0; let fast = 0;
    fc.assert(fc.property(view, (o) => {
      const v = { allOf: [{ $ref: '../E.yaml' }, JSON.parse(JSON.stringify(o))] };
      const t1 = serializeValue(v, rootContextForKind('entity-view'), {});
      const back = toValue(parseYaml(t1));
      const t2 = serializeValue(back, rootContextForKind('entity-view'), {});
      const f = fastEmit(v, rootContextForKind('entity-view'), {});
      if (f !== undefined) { fast++; expect(f).toBe(t1); }
      runs++;
      // round trip keeps every boolean schema and every value (key order aside)
      const norm = (x: unknown): unknown => Array.isArray(x) ? x.map(norm) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x as Obj).sort(([p], [q]) => (p < q ? -1 : 1)).map(([k, y]) => [k, norm(y)])) : x;
      const sortReq = (x: Obj) => { const m = (x.allOf as Obj[])[1]!; if (Array.isArray(m.required)) m.required = [...(m.required as string[])].sort(); return x; };
      return t1 === t2 && deepEqual(norm(sortReq(JSON.parse(JSON.stringify(back)))), norm(sortReq(JSON.parse(JSON.stringify(v)))));
    }), { numRuns: 300, seed: 51 });
    measure('E-51', 'booleanSchemas.runs', runs);
    measure('E-51', 'booleanSchemas.fastEmitUsed', fast);
  });

  it('TC-E51-03 model/ in the folders and paths layouts; the root index is unaffected', async () => {
    const paths = await entityTree();
    const folders = await foldersTree();
    const indexed = await withRootIndex();
    expect(folders.findings).toEqual([]);
    expect(indexed.findings).toEqual([]);
    expect([...folders.operations.keys()].sort()).toEqual([...paths.operations.keys()].sort());
    for (const allof of ['keep', 'merge'] as const) {
      const a = await bundleOf(paths, { allof });
      expect((await bundleOf(folders, { allof })).text).toBe(a.text);
      expect((await bundleOf(indexed, { allof })).text).toBe(a.text);
    }
    // the root index lists operations only: model/ files never appear in it
    const root = indexed.rootFile!.value as Obj;
    expect(JSON.stringify(root.paths)).not.toContain('model/');
    expect(Object.keys(foldersFiles()).filter((f) => f.startsWith('api/model/')).length).toBe(Object.keys(entityTreeFiles()).filter((f) => f.startsWith('api/model/')).length);
    note('E-51', 'TC-E51-03: the same entity model under the folders layout, the paths layout and the paths layout with a root index gives byte-identical generator and render bundles; model/ sits beside either layout unchanged and the root index (decision 55) lists only operation files.');
  });

  it('TC-E51-04 entity and view names through the name encoding rules, Windows reserved names and the path budget', async () => {
    const rules = async (edit: (f: Record<string, string>) => void) => (await loadTree(new MemoryStore((() => { const f = entityTreeFiles(); edit(f); return f; })()))).findings.map((x) => `${x.rule}:${x.location.file ?? ''}`);
    // a reserved Windows name as an entity
    const con = await rules((f) => put(f, 'model/Con/Con.yaml', { 'x-aspec-entity': { name: 'Con' }, type: 'object', properties: { id: { type: 'integer' } } }));
    expect(con).toContain('TR-003:api/model/Con/Con.yaml');
    // a reserved Windows name as a view file: the component (LpAux) is canonical, so nothing is reported today
    const aux = await rules((f) => put(f, 'model/Lp/views/aux.yaml', { allOf: [{ $ref: '../Lp.yaml' }] }));
    measure('E-51', 'reservedViewFileReported', aux.some((x) => x.includes('views/aux.yaml')));
    // a non-canonical character in an entity name
    const bad = await rules((f) => put(f, 'model/Core Symbol/Core Symbol.yaml', { type: 'object' }));
    expect(bad.some((x) => x.startsWith('TR-003'))).toBe(true);
    // the path budget
    const long = 'L'.repeat(110);
    const budget = await rules((f) => put(f, `model/${long}/views/${'v'.repeat(80)}.yaml`, { allOf: [{ $ref: `../${long}.yaml` }] }));
    expect(budget.some((x) => x.startsWith('TR-015'))).toBe(true);
    note('E-51', 'TC-E51-04: entity files go through the component-name rule (model/Con/Con.yaml gives TR-003, as does a space), and the path budget (TR-015) applies to model/ paths. Gap: the reserved-name rule checks the composed component name, not each path segment, so model/Lp/views/aux.yaml (component LpAux, file AUX on Windows) and an entity folder named like a reserved device under a non-reserved file are not reported. Proposed: apply the reserved-name and encoding check to every segment under model/ (TR-003). Behaviour on a real Windows checkout is pending.');
  });

  it('TC-E51-05 outputs byte-identical across runs, processes, time zones and locales (macOS); Linux and Windows pending', async () => {
    const inProcess = await hashes();
    const tsx = join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
    const run = (env: Record<string, string>) => JSON.parse(execFileSync(tsx, [join(REPO_ROOT, 'poc', 'E-51', 'probe.ts')], { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1 << 26 })) as { hashes: Record<string, string>; env: Obj };
    const a = run({ TZ: 'UTC', LANG: 'C', LC_ALL: 'C' });
    const b = run({ TZ: 'Asia/Kolkata', LANG: 'tr_TR.UTF-8', LC_ALL: 'tr_TR.UTF-8' });
    expect(a.hashes).toEqual(inProcess);
    expect(b.hashes).toEqual(inProcess);
    measure('E-51', 'hashes', inProcess);
    measure('E-51', 'probeEnvs', [a.env, b.env]);
    // all three layouts give the same bundle bytes
    expect(inProcess['folders.generator']).toBe(inProcess['paths.generator']);
    expect(inProcess['pathsIndex.render']).toBe(inProcess['paths.render']);
    note('E-51', 'TC-E51-05: bundles (both outputs and source maps), the TS and Java packages and the model docs hash identically in-process and in two separate processes with TZ=UTC/LANG=C and TZ=Asia/Kolkata/LANG=tr_TR.UTF-8 (Turkish dotted-i casing is the classic locale trap). Linux is pending here (the Docker daemon is not running; E-30 has the container harness) and Windows is pending (no runner).');
  });
  it.skip('TC-E51-05b outputs byte-identical on Linux and Windows (pending: no Docker daemon, no Windows runner)', () => {});
});
