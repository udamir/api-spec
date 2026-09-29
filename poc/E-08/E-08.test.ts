import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { bundle as refBundle } from 'api-ref-bundler';
import { MemoryStore, type FileStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { loadInput } from '../../src/split/input.ts';
import { bundleTreeExamples } from '../../src/split/refBundler.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { availableCorpus, readCorpus } from '../../test/corpus/corpus.ts';
import { isPlainObject } from '../../src/util/canon.ts';
import { measure, note, POC_ROOT } from '../lib.ts';
import { expectRoundTrip, fixtureStore, plannedOf, split, tf } from '../E-05/splitHelpers.ts';
import type { BundleFn } from '../../src/split/types.ts';

const E = 'E-08';
const fx = (n: string) => join(POC_ROOT, 'E-08', 'fixtures', n);
const load = (n: string, o: Parameters<typeof loadInput>[2] = {}) => loadInput(fixtureStore(fx(n)), 'in/openapi.yaml', o);

/** A store that records every path it is asked for. */
class RecordingStore implements FileStore {
  readonly kind = 'memory' as const;
  reads: string[] = [];
  constructor(readonly inner: MemoryStore) {}
  list(p: string) { return this.inner.list(p); }
  read(p: string) { this.reads.push(p); return this.inner.read(p); }
}

describe('E-08 api-ref-bundler qualification and multi-file input', () => {
  it('TC-E08-01 multi-file 3.1 input with type arrays, $ref siblings, prefixItems, const, dependentRequired: loss check passes, keywords present', async () => {
    const inp = await load('tc01-keywords');
    expect(inp.stopped).toBeUndefined();
    expect(inp.multiFile).toBe(true);
    expect(inp.lossCheck?.ok).toBe(true);
    const s = (inp.doc.components as { schemas: Record<string, Record<string, unknown>> }).schemas;
    expect(s.item!.dependentRequired).toEqual({ a: ['b'] });
    expect(s.item!.properties).toMatchObject({ name: { type: ['string', 'null'], minLength: 1 }, kind: { const: 'widget' }, meta: { $ref: '#/components/schemas/meta', description: 'Metadata of the item', maxProperties: 3 } });
    expect(s.tuple).toEqual({ type: 'array', prefixItems: [{ type: 'string' }, { type: 'integer' }], items: false });
    const r = await split(fx('tc01-keywords'));
    expect(tf(r, 'operations/createItem/schemas/item.yaml').value).toMatchObject({ dependentRequired: { a: ['b'] }, properties: { meta: { $ref: './meta.yaml', maxProperties: 3 } } });
    await expectRoundTrip(r, E);
  });

  it('TC-E08-01 corpus measurement: GitHub REST split into one file per schema bundles without loss', async () => {
    const e = availableCorpus().find((x) => x.id === 'github-rest-3.1');
    if (!e) { note(E, 'TC-E08-01 measurement skipped: GitHub corpus not in the cache'); return; }
    const doc = (await import('yaml')).parse(readCorpus(e), { maxAliasCount: -1 }) as Record<string, unknown>;
    const schemas = (doc.components as { schemas: Record<string, unknown> }).schemas;
    const names = new Set(Object.keys(schemas));
    const rewrite = (v: unknown, fromSchemas: boolean): unknown => {
      if (Array.isArray(v)) return v.map((x) => rewrite(x, fromSchemas));
      if (!isPlainObject(v)) return v;
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        const m = k === '$ref' && typeof x === 'string' ? /^#\/components\/schemas\/([^/]+)$/.exec(x) : null;
        o[k] = m && names.has(m[1]!) ? (fromSchemas ? `./${m[1]}.yaml` : `./schemas/${m[1]}.yaml`) : rewrite(x, fromSchemas);
      }
      return o;
    };
    const files: Record<string, string> = {};
    for (const [n, v] of Object.entries(schemas)) files[`in/schemas/${n}.yaml`] = stringify(rewrite(v, true), { aliasDuplicateObjects: false });
    const root = rewrite({ ...doc, components: { ...(doc.components as object), schemas: Object.fromEntries([...names].map((n) => [n, { $ref: `./schemas/${n}.yaml` }])) } }, false);
    files['in/openapi.yaml'] = stringify(root, { aliasDuplicateObjects: false });
    const t0 = performance.now();
    const inp = await loadInput(new MemoryStore(files), 'in/openapi.yaml', { rangeLimit: 0 });
    const total = performance.now() - t0;
    expect(inp.stopped).toBeUndefined();
    expect(inp.lossCheck?.ok).toBe(true);
    measure(E, 'largestMultiFileInput', { contract: 'github-rest-3.1 (one file per component schema)', files: Object.keys(files).length, bundleMs: Math.round(inp.bundleMs), lossCheckMs: Math.round(inp.lossCheck!.ms), totalInputMs: Math.round(total) });
  }, 600_000);

  it('TC-E08-02 external schema file with $defs at depth 1, without pre-promotion: the loss check fails and names the $defs pointer', async () => {
    const inp = await load('tc02-defs', { prePromoteDefs: false });
    expect(inp.stopped?.rule).toBe('NM-008');
    expect(inp.lossCheck?.ok).toBe(false);
    const d = inp.lossCheck!.difference!;
    expect(d.reason).toContain('#/components/schemas/pet/$defs/Tag');
    expect(d.a).toEqual({ file: 'in/pet.yaml', pointer: '/properties/tag' });
    const f = inp.findings.find((x) => x.rule === 'NM-008')!;
    expect(f.location).toMatchObject({ file: 'in/pet.yaml', pointer: '/properties/tag' });
    note(E, 'api-ref-bundler 0.5.1 defect reproduced: hoisting an external schema file drops its `$defs` block while rebasing `#/$defs/X` to `#/components/schemas/<file>/$defs/X`, which then dangles. The loss check catches it (TC-E08-02).');
  });

  it('TC-E08-03 the same with pre-promotion passes; promotions listed as planned', async () => {
    const inp = await load('tc02-defs');
    expect(inp.stopped).toBeUndefined();
    expect(inp.lossCheck?.ok).toBe(true);
    expect(inp.planned).toEqual([{ type: 'promotion', source: { file: 'in/pet.yaml', pointer: '/$defs/Tag' }, name: 'PetTag', file: '' }]);
    const r = await split(fx('tc02-defs'));
    expect(plannedOf(r, 'promotion')).toContainEqual({ type: 'promotion', source: { file: 'in/pet.yaml', pointer: '/$defs/Tag' }, name: 'PetTag', file: 'api/operations/listPets/schemas/PetTag.yaml' });
    expect(tf(r, 'operations/listPets/schemas/pet.yaml').value).toEqual({ type: 'object', properties: { name: { type: 'string' }, tag: { $ref: './PetTag.yaml' } } });
    await expectRoundTrip(r, E);
  });

  it('TC-E08-04 $defs referenced from another file (other.yaml#/$defs/X) is rewritten to the synthetic file and passes', async () => {
    const inp = await load('tc04-defs-other-file');
    expect(inp.lossCheck?.ok).toBe(true);
    expect(inp.planned.map((p) => (p as { name: string }).name).sort()).toEqual(['CommonLine', 'CommonMoney']);
    const s = (inp.doc.components as { schemas: Record<string, unknown> }).schemas;
    expect(s.order).toEqual({ type: 'object', properties: { money: { $ref: '#/components/schemas/CommonMoney' }, lines: { type: 'array', items: { $ref: '#/components/schemas/CommonLine' } } } });
    expect(s.CommonLine).toMatchObject({ properties: { price: { $ref: '#/components/schemas/CommonMoney' } } });
    const r = await split(fx('tc04-defs-other-file'));
    await expectRoundTrip(r, E);
  });

  it('TC-E08-05 # self-reference inside an external file is rebased correctly and passes', async () => {
    const inp = await load('tc05-self-ref');
    expect(inp.lossCheck?.ok).toBe(true);
    const s = (inp.doc.components as { schemas: Record<string, Record<string, unknown>> }).schemas;
    expect(s.category!.properties).toMatchObject({ parent: { $ref: '#/components/schemas/category' }, siblings: { items: { $ref: '#/components/schemas/category/properties/parent' } } });
    const r = await split(fx('tc05-self-ref'));
    expect(tf(r, 'operations/listCategories/schemas/category.yaml').value).toMatchObject({ properties: { parent: { $ref: './category.yaml' } } });
    await expectRoundTrip(r, E);
  });

  it('TC-E08-06 Reference Object summary/description next to $ref are kept', async () => {
    const inp = await load('tc06-ref-siblings');
    expect(inp.lossCheck?.ok).toBe(true);
    const op = (((inp.doc.paths as Record<string, Record<string, Record<string, unknown>>>)['/pets']!).get!);
    expect((op.parameters as unknown[])[0]).toEqual({ $ref: '#/components/parameters/Limit', description: 'Page size for this list' });
    const r = await split(fx('tc06-ref-siblings'));
    const tree = tf(r, 'operations/listPets/operation.yaml').value as { parameters: { description: string }[]; responses: Record<string, { description: string }> };
    expect(tree.parameters[0]!.description).toBe('Page size for this list');
    expect(tree.responses['200']!.description).toBe('The pets of the caller');
    expect(tf(r, 'operations/listPets/examples/response-404.application-json.sample.yaml').value).toEqual({ summary: 'Nothing found here', value: { message: 'missing' } });
    await expectRoundTrip(r, E);
  });

  it('TC-E08-07 injected loss (patched bundler drops minLength) is caught by the loss check at the right pointer', async () => {
    const lossy: BundleFn = async (base, resolver, options) => {
      const d = (await (refBundle as unknown as BundleFn)(base, resolver, options)) as { components: { schemas: Record<string, { properties?: Record<string, Record<string, unknown>> }> } };
      delete d.components.schemas.item!.properties!.name!.minLength;
      return d;
    };
    const inp = await load('tc01-keywords', { bundler: lossy });
    expect(inp.stopped?.rule).toBe('NM-008');
    const d = inp.lossCheck!.difference!;
    expect(d.path).toBe('/paths/~1items/post/requestBody/content/application~1json/schema/properties/name/minLength');
    expect(d.a).toEqual({ file: 'in/schemas/item.yaml', pointer: '/properties/name/minLength' });
    expect(d.reason).toContain('only in A');
  });

  it('TC-E08-08 two external files whose hoisted names collide: GR-009 stop with a split.names hint', async () => {
    const r = await split(fx('tc08-collision'));
    expect(r.stopped?.rule).toBe('GR-009');
    const f = r.findings.find((x) => x.rule === 'GR-009')!;
    expect(f.location.file).toBe('in/b/pet.yaml');
    expect(f.remediation.action).toContain('split.names');
    const ok = await split(fx('tc08-collision'), { manifest: { split: { names: { 'in/b/pet.yaml': 'PetB' } } as never } });
    expect(ok.stopped).toBeUndefined();
    expect(Object.keys((ok.inputDoc.components as { schemas: object }).schemas).sort()).toEqual(['PetB', 'pet']);
    await expectRoundTrip(ok, E);
  });

  it('TC-E08-09 missing external file and out-of-boundary reference: RF findings with the reference chain, nothing read outside the boundary', async () => {
    const inner = fixtureStore(fx('tc09-missing'));
    inner.set('secret.yaml', 'type: string\n');
    const store = new RecordingStore(inner);
    const inp = await loadInput(store, 'in/openapi.yaml');
    expect(inp.stopped).toBeDefined();
    expect(store.reads).not.toContain('secret.yaml');
    expect(store.reads.every((p) => p.startsWith('in/'))).toBe(true);
    const rf1 = inp.findings.find((f) => f.rule === 'RF-001')!;
    expect(rf1.location).toMatchObject({ file: 'in/openapi.yaml', pointer: '/paths/~1a/get/responses/400/content/application~1json/schema' });
    const rf2 = inp.findings.find((f) => f.rule === 'RF-002')!;
    expect(rf2.location).toMatchObject({ file: 'in/schemas/wrapper.yaml', pointer: '/properties/inner' });
    expect(rf2.related?.map((x) => x.file)).toEqual(['in/schemas/wrapper.yaml', 'in/openapi.yaml']);
  });

  it('TC-E08-10 provenance is recorded for every hoisted component', async () => {
    const inp = await load('tc04-defs-other-file');
    const hoisted = [...inp.provenance].filter(([p]) => /^\/components\/schemas\/[^/]+$/.test(p));
    expect(Object.fromEntries(hoisted)).toEqual({
      '/components/schemas/order': { file: 'in/order.yaml', pointer: '' },
      '/components/schemas/CommonMoney': { file: 'in/common.yaml', pointer: '/$defs/Money' },
      '/components/schemas/CommonLine': { file: 'in/common.yaml', pointer: '/$defs/Line' },
    });
    expect(inp.locate('/components/schemas/CommonMoney/properties/currency/minLength')).toMatchObject({ file: 'in/common.yaml', pointer: '/$defs/Money/properties/currency/minLength', line: 2 });
  });

  it('TC-E08-11 remote URL: refused without --allow-remote; with it fetched once into the snapshot (local HTTP server)', async () => {
    let requests = 0;
    const server = createServer((req, res) => {
      requests++;
      if (req.url === '/pet.yaml') { res.writeHead(200, { 'content-type': 'application/yaml' }); res.end('type: object\nproperties:\n  name: { type: string, minLength: 2 }\n'); }
      else { res.writeHead(404); res.end(); }
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    try {
      const port = (server.address() as { port: number }).port;
      const url = `http://127.0.0.1:${port}/pet.yaml`;
      const root = { openapi: '3.1.0', info: { title: 'remote', version: '1' }, paths: {
        '/a': { get: { operationId: 'getA', responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: url } } } } } } },
        '/b': { get: { operationId: 'getB', responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: url } } } } } } },
      } };
      const store = new MemoryStore({ 'in/openapi.yaml': stringify(root) });
      const refused = await loadInput(store, 'in/openapi.yaml');
      expect(refused.stopped?.rule).toBe('RF-001');
      expect(requests).toBe(0);
      const inp = await loadInput(store, 'in/openapi.yaml', { allowRemote: true });
      expect(inp.stopped).toBeUndefined();
      expect(requests).toBe(1);
      expect(inp.remoteFetches).toEqual([url]);
      expect(inp.lossCheck?.ok).toBe(true);
      expect((inp.doc.components as { schemas: Record<string, unknown> }).schemas.pet).toEqual({ type: 'object', properties: { name: { type: 'string', minLength: 2 } } });
    } finally {
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  });

  it('TC-E08-12 bundle example inlining in a tree: values inlined; RF-002 on a missing example file', async () => {
    const tree = await loadTree(new MemoryStore(sampleTreeFiles()));
    const out = await bundleTreeExamples(tree);
    expect(out.findings).toEqual([]);
    const ex = (((out.doc.paths as Record<string, Record<string, Record<string, unknown>>>)['/api/v1/orders']!.post!.responses as Record<string, { content: Record<string, { examples: Record<string, unknown> }> }>)['201']!).content['application/json']!.examples.default;
    expect(ex).toEqual({ summary: 'A created order', value: { id: '6f1c2a54-7c1e-4f7e-9a51-3b1d2c3e4f50', status: 'pending', customer: { name: 'Ada Lovelace' } } });
    const files = sampleTreeFiles();
    delete files['api/operations/v1CreateOrder/examples/response-201.application-json.default.yaml'];
    const broken = await loadTree(new MemoryStore(files));
    const out2 = await bundleTreeExamples(broken);
    const f = out2.findings.find((x) => x.rule === 'RF-002')!;
    expect(f.level).toBe('E');
    expect(String(f.actual)).toContain('response-201.application-json.default.yaml');
    note(E, 'Qualification verdict for api-ref-bundler 0.5.1 on OpenAPI 3.1: usable for split input with two workarounds and one guard. Workarounds: (1) `$defs` pre-promotion into synthetic files (the bundler drops `$defs` of hoisted files, TC-E08-02/03/04); (2) GR-009 detection from provenance because the bundler silently suffixes colliding hoisted names (`pet1`, TC-E08-08). Guard: the loss check (direct dereference of the raw files compared with the bundle) runs on every multi-file input and catches injected losses at the right pointer (TC-E08-07). Verified keeping: type arrays, `$ref` siblings in schemas and Reference Objects, `prefixItems`, `items: false`, `const`, `dependentRequired`, `#` and `#/properties/...` rebasing, remote URLs through the snapshot resolver. The bundler resolves `$ref`s inside extensions (x-*) too, so a missing file there is mapped to RF-007 (warning) instead of RF-002.');
  });
});
