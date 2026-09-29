import { describe, it, expect } from 'vitest';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MemoryStore, FsStore, sourceDigest } from '../../src/store/store.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { bundleTree, assembleAndInline, verifyBundle, writeOutputSet, verifyOutputSet, lookupSourceMap } from '../../src/bundle/bundle.ts';
import { orderValue } from '../../src/normalize/order.ts';
import { rangeOfPointer } from '../../src/assemble/assemble.ts';
import { resolveTreeRef } from '../../src/graph/graph.ts';
import { deepEqual, getAt, isPlainObject, parsePointer, pointerOf } from '../../src/util/canon.ts';
import { measure, note, tempDir, rmDir, POC_ROOT, REPO_ROOT } from '../lib.ts';
import { rng } from '../E-01/gen.ts';
import { e07TreeFiles } from './fixture.ts';
import { rawBundle } from './rawBundle.ts';

const E = 'E-07';
const load = (files = e07TreeFiles()) => loadTree(new MemoryStore(files));
const sch = (doc: unknown, name: string) => getAt(doc, ['components', 'schemas', name]) as Record<string, unknown>;
const schemaNames = (doc: Record<string, unknown>) => Object.keys(((doc.components as Record<string, unknown>).schemas) as object);

/** Every pointer of a value (maps and arrays). */
function allPointers(v: unknown, path: (string | number)[] = [], out: (string | number)[][] = []): (string | number)[][] {
  out.push(path);
  if (Array.isArray(v)) v.forEach((x, i) => allPointers(x, [...path, i], out));
  else if (isPlainObject(v)) for (const [k, x] of Object.entries(v)) allPointers(x, [...path, k], out);
  return out;
}

/** Output value equals the source value, with tree references compared by the component they name. */
function eqModRefs(tree: Tree, file: string, out: unknown, src: unknown, key?: string, inMapping = false): boolean {
  if (typeof out === 'string' && typeof src === 'string' && (key === '$ref' || inMapping) && out.startsWith('#/components/schemas/')) {
    const r = resolveTreeRef(tree, file, src);
    return !!r.to && tree.schemaByFile.get(r.to)?.name === out.slice('#/components/schemas/'.length);
  }
  if (Array.isArray(out)) return Array.isArray(src) && out.length === src.length && out.every((x, i) => eqModRefs(tree, file, x, src[i]));
  if (isPlainObject(out)) {
    if (!isPlainObject(src)) return false;
    const ks = Object.keys(out).filter((k) => k !== 'operationId' && k !== 'examples');
    return ks.every((k) => k in src && eqModRefs(tree, file, out[k], src[k], k, key === 'mapping'));
  }
  return deepEqual(out, src);
}

describe('E-07 assembly, bundle pipeline and output set', () => {
  it('TC-E07-01 operations are grouped by path; webhook and path-info-only entries are emitted', async () => {
    const t = await load();
    expect(t.findings).toEqual([]);
    const r = await bundleTree(t, { allof: 'keep' });
    expect(r.blocked).toBe(false);
    const paths = r.doc!.paths as Record<string, Record<string, unknown>>;
    expect(Object.keys(paths['/api/v1/orders']!)).toEqual(['summary', 'get', 'post']);
    expect((paths['/api/v1/orders']!.get as Record<string, unknown>).operationId).toBe('v1ListOrders');
    expect(paths['/api/v1/health']).toEqual({ summary: 'Health probe', description: 'Path Item without operations.' });
    expect(Object.keys((r.doc!.webhooks as Record<string, Record<string, unknown>>).orderCreated!)).toEqual(['post']);
    expect(Object.keys(paths)).toEqual(['/api/v1/health', '/api/v1/orders', '/api/v1/orders/{orderId}']);
  });

  it('TC-E07-02 shuffled folder iteration order gives identical output', async () => {
    const files = e07TreeFiles();
    const base = await bundleTree(await load(files), { allof: 'merge' });
    const r = rng(2);
    for (let i = 0; i < 10; i++) {
      const entries = Object.entries(files).sort(() => r() - 0.5);
      const store = new MemoryStore();
      for (const [k, v] of entries) store.set(k, v);
      // a store that lists in a shuffled order
      const shuffled = { kind: 'memory' as const, list: async (p: string) => (await store.list(p)).sort(() => r() - 0.5), read: (p: string) => store.read(p) };
      const b = await bundleTree(await loadTree(shuffled), { allof: 'merge' });
      expect(b.text).toBe(base.text);
      expect(JSON.stringify(b.sourceMap('x'))).toBe(JSON.stringify(base.sourceMap('x')));
    }
  });

  it('TC-E07-03 references from operations, local schemas, shared, exceptions and exports are rewritten to components', async () => {
    const r = await bundleTree(await load(), { allof: 'keep' });
    const refs: string[] = [];
    for (const p of allPointers(r.doc)) { const v = getAt(r.doc, p); if (p[p.length - 1] === '$ref') refs.push(v as string); }
    expect(refs.length).toBeGreaterThan(30);
    expect(refs.every((x) => /^#\/components\/schemas\/[A-Za-z0-9._-]+$/.test(x))).toBe(true);
    const names = schemaNames(r.doc!);
    for (const n of ['Money', 'LegacyAuditRecord', 'TenantId', 'OrderStatus', 'Error', 'V1CreateOrderRequest']) expect(names).toContain(n);
    const reqProps = (sch(r.doc, 'V1CreateOrderRequest').properties as Record<string, unknown>);
    expect(reqProps.total).toEqual({ $ref: '#/components/schemas/Money' });
    expect((sch(r.doc, 'LegacyAuditRecord').properties as Record<string, unknown>).tenant).toEqual({ $ref: '#/components/schemas/TenantId' });
    expect(Object.keys((r.doc!.components as Record<string, object>).securitySchemes!)).toEqual(['OAuth2']);
  });

  it('TC-E07-04 discriminator mappings with relative files are rewritten to components', async () => {
    const r = await bundleTree(await load(), { allof: 'keep' });
    const pay = sch(r.doc, 'V1CreateOrderPayment');
    expect(pay.discriminator).toEqual({ propertyName: 'kind', mapping: { bank: '#/components/schemas/V1CreateOrderPaymentBank', card: '#/components/schemas/V1CreateOrderPaymentCard' } });
  });

  it('TC-E07-05 x-apispectree-examples with 2 bindings become schema examples in binding order', async () => {
    const r = await bundleTree(await load(), { allof: 'keep' });
    const cust = sch(r.doc, 'V1CreateOrderCustomer');
    expect(cust.examples).toEqual([{ name: 'Alan Turing', email: 'alan@example.com' }, { name: 'Grace Hopper' }]);
    expect(cust['x-apispectree-examples']).toBeUndefined();
    const sm = r.sourceMap('orders-api.yaml');
    expect(sm.mappings['/components/schemas/V1CreateOrderCustomer/examples/0']![0]).toMatchObject({ file: 'api/operations/v1CreateOrder/examples/schema.V1CreateOrderCustomer.second.yaml', pointer: '/value', role: 'materialized' });
    expect(sm.mappings['/components/schemas/V1CreateOrderCustomer/examples/1']![0]).toMatchObject({ file: 'api/operations/v1CreateOrder/examples/schema.V1CreateOrderCustomer.first.yaml', role: 'materialized' });
    // an Example Object reference in an operation is inlined from the example file
    const ex = getAt(r.doc, ['paths', '/api/v1/orders', 'post', 'responses', '201', 'content', 'application/json', 'examples', 'default']) as Record<string, unknown>;
    expect(ex.summary).toBe('A created order');
    expect(lookupSourceMap(sm, '/paths/~1api~1v1~1orders/post/responses/201/content/application~1json/examples/default/value/id')).toMatchObject({ file: 'api/operations/v1CreateOrder/examples/response-201.application-json.default.yaml', pointer: '/value/id' });
  });

  it('TC-E07-06 no x-apispectree-* extension and no link comment reaches the output', async () => {
    const t = await load();
    for (const allof of ['keep', 'merge'] as const) {
      for (const format of ['yaml', 'json'] as const) {
        const r = await bundleTree(t, { allof, format });
        expect(r.text).not.toMatch(/x-apispectree-/);
        expect(r.text).not.toMatch(/apispectree:/);
        expect(r.text).not.toMatch(/^#/m);
      }
    }
    // the tree does carry them
    expect(Object.values(e07TreeFiles()).join('\n')).toMatch(/# apispectree:copy/);
  });

  it('TC-E07-07 the assembled document equals api-ref-bundler output (before the allOf merge) after canonical ordering', async () => {
    const t = await load();
    const assembled = await assembleAndInline(t);
    const raw = await rawBundle(t);
    const a = orderValue(assembled.doc, 'OpenAPI');
    const b = orderValue(raw, 'OpenAPI');
    expect(b).toEqual(a);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    note(E, 'TC-E07-07: api-ref-bundler 0.5.1 bundles the tree to the same document as apicli assembly only with custom OpenAPI 3.1 rules: its built-in OpenApi3 rules hoist Example Objects into components/examples (the tree never shares examples) and cover only not/allOf/oneOf/anyOf/items/properties/additionalProperties for schemas, so external refs under prefixItems, $defs, if/then/else, dependentSchemas, contains, propertyNames or unevaluated* would be inlined instead of hoisted. It never rewrites discriminator.mapping values (they are not $ref); assembly does.');
  });

  it('TC-E07-08 OriginIndex lookup for 1,000 random output pointers gives the right file, pointer and range', async () => {
    const t = await load();
    const r = await bundleTree(t, { allof: 'keep' });
    const ptrs = allPointers(r.doc).filter((p) => p.length > 0);
    const rnd = rng(8);
    let checked = 0; let generated = 0;
    for (let i = 0; i < 1000; i++) {
      const p = ptrs[Math.floor(rnd() * ptrs.length)]!;
      const ptr = pointerOf(p);
      const o = r.origins.lookup(ptr)!;
      expect(o, ptr).toBeDefined();
      if (o.role === 'generated') {
        generated++;
        const ok = p[p.length - 1] === 'operationId' || (p.length <= 2 && ['paths', 'webhooks', 'components'].includes(String(p[0]))) || (p[0] === 'components' && p.length === 2);
        expect(ok, ptr).toBe(true);
        continue;
      }
      if (o.role === 'materialized' && o.pointer.endsWith('/x-apispectree-examples')) { checked++; continue; }
      const f = t.file(o.file)!;
      expect(f, `${ptr} -> ${o.file}`).toBeDefined();
      const src = getAt(f.value, parsePointer(o.pointer));
      const out = getAt(r.doc, p);
      expect(eqModRefs(t, o.file, out, src, String(p[p.length - 1]), p[p.length - 2] === 'mapping'), `${ptr} -> ${o.file}#${o.pointer}`).toBe(true);
      const range = rangeOfPointer(t, o.file, o.pointer)!;
      expect(range, `${o.file}#${o.pointer}`).toBeDefined();
      const segs = parsePointer(o.pointer);
      const last = segs[segs.length - 1];
      if (last !== undefined && !/^\d+$/.test(last)) {
        const line = f.text.split('\n')[range.startLine - 1]!;
        expect(line.includes(`${last}:`) || line.includes(`"${last}":`) || line.trim().startsWith('-'), `${o.file}#${o.pointer} line ${range.startLine}: ${line}`).toBe(true);
      }
      checked++;
    }
    measure(E, 'origins.checked', checked);
    measure(E, 'origins.generated', generated);
    measure(E, 'origins.entries', r.origins.map.size);
  });

  it('TC-E07-09 --verify bundles twice and gets identical bytes', async () => {
    const t = await load();
    for (const allof of ['keep', 'merge'] as const) {
      const v = await verifyBundle(t, { allof });
      expect(v.identical).toBe(true);
      expect(v.findings).toEqual([]);
    }
  });

  it('TC-E07-10 an interrupted output-set write is always detected through bundle.json hashes', async () => {
    const d = tempDir();
    try {
      const t1 = await load();
      const f2 = e07TreeFiles();
      f2['api/openapi.yaml'] = f2['api/openapi.yaml']!.replace('title: Orders API', 'title: Orders API v2');
      const t2 = await load(f2);
      const outs = async (t: Tree) => {
        const render = await bundleTree(t, { allof: 'merge' });
        const gen = await bundleTree(t, { allof: 'keep' });
        return [{ name: 'render', file: 'orders-api.yaml', text: render.text, sourceMap: render.sourceMap('orders-api.yaml') }, { name: 'generator', file: 'orders-api.generator.yaml', text: gen.text }];
      };
      const o1 = await outs(t1);
      const o2 = await outs(t2);
      const r = rng(10);
      let partial = 0; let detected = 0; let complete = 0;
      for (let run = 0; run < 100; run++) {
        const dist = join(d, `run${run}`, 'dist');
        await writeOutputSet(t1, dist, o1, { sourceDigest: 'x' });
        expect(verifyOutputSet(dist).ok).toBe(true);
        const crashAt = Math.floor(r() * 5); // 4 files: 2 outputs, 1 map, bundle.json
        let crashed = false;
        try {
          await writeOutputSet(t2, dist, o2, { sourceDigest: 'y', beforeRename: (i) => { if (i === crashAt) throw new Error('killed'); } });
        } catch { crashed = true; }
        const names = readdirSync(dist).sort();
        const mixed = crashed && crashAt > 0; // some files renamed, bundle.json (last) not
        const v = verifyOutputSet(dist);
        if (mixed) { partial++; if (!v.ok) detected++; } else complete++;
        if (!mixed) expect(v.ok, `run ${run} crashAt ${crashAt}`).toBe(true);
        expect(names).toContain('bundle.json');
      }
      expect(detected).toBe(partial);
      expect(partial).toBeGreaterThan(50);
      // leftover temporary directories stay next to dist, never inside it
      expect(readdirSync(join(d, 'run0', 'dist')).some((n) => n.startsWith('.apispectree-tmp'))).toBe(false);
      // real process kills between renames
      const killed = await realKills(d, 8);
      measure(E, 'outputSet.simulatedRuns', 100);
      measure(E, 'outputSet.partialDetected', `${detected}/${partial}`);
      measure(E, 'outputSet.realKills', killed);
      note(E, 'TC-E07-10: 100 simulated crashes (exception before rename k) plus real SIGKILLs of a writer process between renames. Gap: bundle.json lists output hashes but not source-map hashes (DD B.6), so a torn source map alone is not detectable; proposal: list sourceMaps as {file, sha256}.');
      void complete;
    } finally { rmDir(d); }
  });

  it('TC-E07-11 source digest over raw bytes is identical for a memory store and a checkout with core.autocrlf=false', async () => {
    const files = e07TreeFiles();
    const mem = await sourceDigest(new MemoryStore(files), 'api', 'apispectree.yaml');
    const d = tempDir();
    try {
      const repo = gitRepo(d, files);
      const clone = join(d, 'clone');
      git(d, ['-c', 'core.autocrlf=false', 'clone', '-q', repo, clone]);
      const fsDigest = await sourceDigest(new FsStore(clone), 'api', 'apispectree.yaml');
      expect(fsDigest).toBe(mem);
      const golden = join(POC_ROOT, 'E-07', 'golden', 'e07-tree.sourceDigest');
      if (!existsSync(golden)) { mkdirSync(dirname(golden), { recursive: true }); writeFileSync(golden, mem + '\n'); note(E, 'Golden source digest bootstrapped at poc/E-07/golden/e07-tree.sourceDigest.'); }
      expect(mem).toBe(readFileSync(golden, 'utf8').trim());
      measure(E, `sourceDigest.${process.platform}`, mem);
    } finally { rmDir(d); }
    note(E, 'TC-E07-11 on Linux runs inside the E-30 container script against the same golden digest; Windows is pending (no runner).');
  });

  it('TC-E07-12 a core.autocrlf=true checkout is reported by an IN rule, not silently hashed', async () => {
    const files = e07TreeFiles();
    const d = tempDir();
    try {
      const repo = gitRepo(d, files);
      const clone = join(d, 'clone');
      git(d, ['-c', 'core.autocrlf=true', 'clone', '-q', repo, clone]);
      const text = readFileSync(join(clone, 'api/openapi.yaml'), 'utf8');
      expect(text).toContain('\r\n');
      const tree = await loadTree(new FsStore(clone));
      const r = await bundleTree(tree, { allof: 'keep' });
      expect(r.blocked).toBe(true);
      const crlf = r.findings.filter((f) => f.rule === 'IN-001' && f.message.template === 'line-endings');
      expect(crlf.length).toBe([...tree.files.values()].filter((f) => f.path.endsWith('.yaml')).length);
      expect(r.text).toBe('');
      const mem = await sourceDigest(new MemoryStore(files), 'api', 'apispectree.yaml');
      expect(await sourceDigest(new FsStore(clone), 'api', 'apispectree.yaml')).not.toBe(mem);
      note(E, 'TC-E07-12: there is no dedicated IN rule for line endings in the HLD; the bundle check reports CR/CRLF (and a BOM) as IN-001 (input encoding) so the changed raw-byte digest never passes silently. Proposal: name the rule in the reference IN table and add `* text=auto eol=lf` to the tree template .gitattributes.');
    } finally { rmDir(d); }
  });

  it('TC-E07-13 --skip-check and stampSource markers are present and survive stripExtensions ["x-*"]', async () => {
    const files = e07TreeFiles();
    // a blocking finding (TR-012 operationId mismatch) that --skip-check bypasses
    files['api/operations/v1GetOrder/operation.yaml'] = files['api/operations/v1GetOrder/operation.yaml']!.replace('summary: Get an order', 'operationId: other\nsummary: Get an order');
    const t = await load(files);
    const blocked = await bundleTree(t, { allof: 'keep' });
    expect(blocked.blocked).toBe(true);
    const r = await bundleTree(t, { allof: 'merge', skipCheck: true, stampSource: true, stripExtensions: ['x-*'] });
    const info = r.doc!.info as Record<string, unknown>;
    expect(info['x-apispectree-unchecked']).toBe(true);
    expect(info['x-apispectree-source']).toBe(`sha256:${r.sourceDigest}`);
    expect(r.text).not.toContain('x-internal-note');
    expect(r.text).toContain('x-apispectree-unchecked: true');
    const plain = await bundleTree(await load(), { allof: 'keep' });
    expect(plain.text).toContain('x-internal-note');
    expect(plain.text).not.toContain('x-apispectree-unchecked');
  });
});

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'poc', GIT_AUTHOR_EMAIL: 'poc@example.com', GIT_COMMITTER_NAME: 'poc', GIT_COMMITTER_EMAIL: 'poc@example.com', GIT_CONFIG_NOSYSTEM: '1', HOME: cwd } });
}

function gitRepo(d: string, files: Record<string, string>): string {
  const repo = join(d, 'repo');
  for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), c); }
  git(repo, ['init', '-q']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'tree']);
  return repo;
}

/** Spawn the writer, kill it with SIGKILL after it reports a rename, and check the consumer view. */
async function realKills(d: string, runs: number): Promise<string> {
  let partial = 0; let detected = 0;
  for (let run = 0; run < runs; run++) {
    const dist = join(d, `kill${run}`, 'dist');
    execFileSync(process.execPath, ['--experimental-transform-types', '--no-warnings', join(REPO_ROOT, 'poc/E-07/writer.ts'), dist, 'v1', '0'], { cwd: REPO_ROOT });
    const killAfter = 1 + (run % 3); // after rename 1, 2 or 3 reported
    await new Promise<void>((resolve) => {
      const child = spawn(process.execPath, ['--experimental-transform-types', '--no-warnings', join(REPO_ROOT, 'poc/E-07/writer.ts'), dist, 'v2', '300'], { cwd: REPO_ROOT });
      let seen = 0;
      child.stdout.on('data', (b: Buffer) => {
        seen += (b.toString().match(/rename/g) ?? []).length;
        if (seen > killAfter) child.kill('SIGKILL');
      });
      child.on('exit', () => resolve());
    });
    const v = verifyOutputSet(dist);
    const leftover = readdirSync(dirname(dist)).filter((n) => n.startsWith('.apispectree-tmp'));
    if (leftover.length) { partial++; if (!v.ok) detected++; }
    rmSync(join(d, `kill${run}`), { recursive: true, force: true });
  }
  expect(detected).toBe(partial);
  return `${detected}/${partial} partial sets detected over ${runs} kills`;
}
