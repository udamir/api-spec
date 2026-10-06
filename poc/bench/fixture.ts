/**
 * H6 bench fixtures: the entity tree the bench tasks run on and its copy-based twin (the same API split by the v1.8
 * importer). The entity tree is `test/harness/entityTree.ts` with three changes that make every E-45 task meaningful:
 * - `CoreSymbol/views/create.yaml` does not tighten `priceDigits` (task T01 adds it);
 * - `Lp.id` is a writable field with the widest constraint (`minimum: 0`): the update request carries it, the read view
 *   tightens it to 1, the create view excludes it;
 * - a new view `Lp/views/update.yaml` and endpoint `PUT /api/v1/lps/{lp_id}` whose request keeps `id` at `minimum: 0`,
 *   the kind of inferred difference E-52 decides (task T07 fixes it).
 * The copy twin is the render bundle of that tree split in the `paths` layout: each operation gets its own copies of
 * the payload schemas (copy groups), as v1.8 would import the same contract (H4 in miniature, until track M's
 * cBridge twin exists).
 */
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { stateFromTree, stateToFiles, type TreeState } from '../../src/change/state.ts';
import { bundleTree } from '../../src/bundle/bundle.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { splitPlanner } from '../../src/split/split.ts';
import { clone } from '../../src/util/canon.ts';

export interface BenchFixture {
  /** repository files (`aspec.yaml` plus the tree under `api/`) */
  files: Record<string, string>;
  manifest: string;
  state: TreeState;
  tree: Tree;
}

type Obj = Record<string, unknown>;
const at = (s: TreeState, rel: string): Obj => {
  const f = s.files.get(rel);
  if (!f) throw new Error(`bench fixture: no ${rel}`);
  return f.value as Obj;
};

let entityCache: Promise<BenchFixture> | undefined;
let copyCache: Promise<BenchFixture> | undefined;

/** The bench entity tree (cached; callers clone the state before editing). */
export function benchEntityFixture(): Promise<BenchFixture> {
  entityCache ??= (async () => {
    const base = entityTreeFiles();
    const manifest = base['aspec.yaml']!;
    const tree0 = await loadTree(new MemoryStore(base));
    const s = stateFromTree(tree0);
    // T01 precondition: the create view does not tighten priceDigits
    const create = at(s, 'model/CoreSymbol/views/create.yaml');
    delete ((create.allOf as Obj[])[1]!.properties as Obj).priceDigits;
    // T07: Lp.id is writable and widest (minimum 0); read tightens, create excludes, update keeps the difference
    const lp = at(s, 'model/Lp/Lp.yaml');
    (lp.properties as Obj).id = { type: 'integer', minimum: 0, description: 'LP id; update requests carry it in the body' };
    const read = at(s, 'model/Lp/views/read.yaml');
    (read.allOf as Obj[])[1] = { ...(read.allOf as Obj[])[1], properties: { id: { minimum: 1 } } };
    const lpCreate = at(s, 'model/Lp/views/create.yaml');
    (lpCreate.allOf as Obj[])[1] = { ...(lpCreate.allOf as Obj[])[1], properties: { id: false } };
    s.files.set('model/Lp/views/update.yaml', { kind: 'entity-view', value: { allOf: [{ $ref: '../Lp.yaml' }, { required: ['id', 'name'] }] } });
    const err = (code: string, description: string) => ({ [code]: { description, content: { 'application/json': { schema: { $ref: '../../../shared/errors/CpError.yaml' } } } } });
    s.files.set('paths/v1/lps/putApiV1Lp.yaml', {
      kind: 'operation',
      value: {
        'x-aspec-route': 'PUT /api/v1/lps/{lp_id}', summary: 'Update an LP', tags: ['lps'],
        parameters: [{ name: 'lp_id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '../../../model/Lp/views/update.yaml' } } } },
        responses: { '200': { description: 'Updated', content: { 'application/json': { schema: { $ref: '../../../model/Lp/views/read.yaml' } } } }, ...err('400', 'Bad request'), ...err('404', 'Not found') },
      },
    });
    const files = stateToFiles(s, manifest);
    const tree = await loadTree(new MemoryStore(files));
    return { files, manifest, state: stateFromTree(tree), tree };
  })();
  return entityCache;
}

/** The copy-based twin: the bench entity tree's render bundle split by the v1.8 importer (paths layout). */
export function benchCopyFixture(): Promise<BenchFixture> {
  copyCache ??= (async () => {
    const e = await benchEntityFixture();
    const b = await bundleTree(e.tree, { allof: 'merge', skipCheck: true });
    if (!b.doc) throw new Error('bench copy twin: bundle blocked');
    const doc = clone(b.doc) as Obj;
    pruneUnusedSchemas(doc);
    const r = await splitPlanner({ store: new MemoryStore({ 'in/openapi.yaml': serializeValue(doc, 'OpenAPI') }), entry: 'in/openapi.yaml' }, {
      asOf: '2026-10-01', dropUnused: true,
      manifest: { name: 'control-plane-api', layout: { root: 'api', style: 'paths', pathsDir: 'paths', stripPathPrefix: '/api', rootIndex: false } as never },
    });
    if (r.stopped) throw new Error(`bench copy twin: split stopped (${r.stopped.rule}: ${r.stopped.reason})`);
    const files = Object.fromEntries(r.files);
    const tree = await loadTree(new MemoryStore(files));
    return { files, manifest: files['aspec.yaml']!, state: stateFromTree(tree), tree };
  })();
  return copyCache;
}

/** Drop component schemas no operation reaches (the entity components the merged views no longer reference). */
export function pruneUnusedSchemas(doc: Obj): void {
  const schemas = ((doc.components as Obj | undefined)?.schemas ?? {}) as Obj;
  const used = new Set<string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    const o = v as Obj;
    if (typeof o.$ref === 'string' && o.$ref.startsWith('#/components/schemas/')) {
      const n = o.$ref.slice('#/components/schemas/'.length);
      if (!used.has(n)) { used.add(n); walk(schemas[n]); }
    }
    for (const x of Object.values(o)) walk(x);
  };
  walk(doc.paths);
  walk(doc.webhooks);
  for (const n of Object.keys(schemas)) if (!used.has(n)) delete schemas[n];
}
