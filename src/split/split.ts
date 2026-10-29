import { liftErrorResponses } from './errorResponses.ts';
import { isTreePath } from '../layout/paths.ts';
/**
 * `aspec split` planner (HLD §3.2, DD §6.13.1). Pure: reads the input through a `FileStore`, returns the canonical tree
 * files in memory with planned changes, findings and copy groups. Sync and review reuse it to build trees in memory.
 * Track A3.
 */
import { posix } from 'node:path';
import { clone, codePointCompare, escapePointer, isPlainObject } from '../util/canon.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import { withDefaults, type Manifest } from '../layout/manifest.ts';
import { pascal } from '../layout/naming.ts';
import { MemoryStore } from '../store/store.ts';
import { attachFolderFiles, classifyFor, loadTree, parseRoute, Tree, type TreeFile } from '../layout/tree.ts';
import { loadManifest } from '../layout/manifest.ts';
import { decodeName } from '../layout/encode.ts';
import type { FileStore } from '../store/store.ts';
import type { GateResult, PlannedChange } from '../compare/types.ts';
import { loadInput } from './input.ts';
import { upgradeDoc, type UpgradeResult } from './upgrade.ts';
import { assignOperationIds, deref, planOperations } from './operations.ts';
import { makeMappingsExplicit } from './discriminators.ts';
import { promotePointers } from './promote.ts';
import { place } from './placement.ts';
import { emitTree } from './emit.ts';
import { getPtr, pascalPart } from './walk.ts';
import { ANNOTATION_KEYWORDS } from '../oas/tables.ts';
import type { Obj, SplitInput, SplitOptions, SplitResult } from './types.ts';

export type { SplitInput, SplitOptions, SplitResult } from './types.ts';

const NON_SCHEMA_KINDS = ['parameters', 'requestBodies', 'responses', 'headers', 'examples', 'links', 'callbacks', 'pathItems'];

function slug(s: unknown): string | undefined {
  if (typeof s !== 'string') return undefined;
  const v = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return v && /^[a-z0-9]/.test(v) ? v : undefined;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function emptyResult(): SplitResult {
  return {
    files: new Map(), planned: [], findings: [], copyGroups: [], demotions: [], inputDoc: {}, placements: [], exceptionsAdded: [], discriminatorMappings: [],
    stats: { operations: 0, components: 0, fixpointIterations: 0, files: 0, bytes: 0, copiesPerComponent: {}, largestCopyGroup: 0, ms: { input: 0, upgrade: 0, plan: 0, emit: 0, total: 0 } },
    locate: () => undefined,
  };
}

export async function splitPlanner(input: SplitInput, opts: SplitOptions = {}): Promise<SplitResult> {
  const t0 = performance.now();
  const res = emptyResult();
  const stopWith = (rule: string, reason: string) => { res.stopped = { rule, reason }; res.stats.ms.total = performance.now() - t0; return res; };
  const base: Partial<Manifest> = opts.manifest ?? {};
  const split = withDefaults({ name: base.name ?? 'api', ...base }).split;
  const layoutFull = withDefaults({ name: base.name ?? 'api', ...base }).layout;
  const idRule = split.operationIdRule ?? (layoutFull.style === 'paths' ? 'resource' : 'path');
  const extractInline = opts.extractInline ?? base.split?.extractInline ?? 'objects';
  const root = (opts.root ?? base.layout?.root ?? 'api').replace(/^\.\/?$/, '').replace(/\/$/, '');

  // 1–2 load, snapshot, bundle, loss check
  const inp = await loadInput(input.store, input.entry, {
    ...(opts.upgrade !== undefined ? { upgrade: opts.upgrade } : {}),
    ...(opts.allowRemote !== undefined ? { allowRemote: opts.allowRemote } : {}),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    ...(opts.boundary !== undefined ? { boundary: opts.boundary } : {}),
    ...(opts.bundler ? { bundler: opts.bundler } : {}),
    ...(opts.prePromoteDefs !== undefined ? { prePromoteDefs: opts.prePromoteDefs } : {}),
    names: split.names,
  });
  res.stats.ms.input = performance.now() - t0;
  res.findings.push(...inp.findings);
  res.planned.push(...inp.planned);
  res.locate = inp.locate;
  if (inp.stopped) return stopWith(inp.stopped.rule, inp.stopped.reason);

  // 3 upgrade
  let doc = inp.doc;
  let up: UpgradeResult | undefined;
  if (inp.dialect === '3.0') {
    up = await upgradeDoc(doc);
    res.stats.ms.upgrade = up.ms;
    doc = up.doc;
    for (const c of up.conversions) {
      const b = inp.locate(c.before);
      res.planned.push({ type: 'upgrade', conversion: c.conversion, before: { file: b?.file ?? input.entry, pointer: b?.pointer ?? c.before }, after: { file: '<input>', pointer: c.after } });
    }
    const mp = up.mapPointer;
    res.locate = (p) => inp.locate(mp(p));
    for (const p of up.refSiblings) {
      const n = getPtr(inp.doc, p);
      const keys = isPlainObject(n) ? Object.keys(n).filter((k) => k !== '$ref' && k !== 'nullable' && k !== 'example' && !ANNOTATION_KEYWORDS.has(k) && !k.startsWith('x-')) : [];
      if (!keys.length) continue;
      const l = inp.locate(p);
      res.findings.push(makeFinding({ rule: 'RF-005', level: 'W', file: l?.file ?? input.entry, pointer: l?.pointer ?? p, ...(l?.line ? { range: { startLine: l.line, startCol: 1, endLine: l.line, endCol: 1 } } : {}), template: 'upgrade-ref-siblings', text: `OpenAPI 3.0 ignores ${keys.join(', ')} next to $ref; after --upgrade to 3.1 they apply to the referenced schema. Check that they are intended.`, actual: keys }));
    }
  }
  res.inputDoc = clone(doc);
  const t1 = performance.now();

  // 5 operation ids
  const ids = assignOperationIds(doc, split.operationIds, idRule);
  res.findings.push(...ids.findings);
  res.planned.push(...ids.planned);
  if (ids.stopped) return stopWith(ids.stopped.rule, ids.stopped.reason);
  const pascalFindings = new Set<string>();
  const opPascal = (opId: string): string => {
    if (split.names[opId]) return split.names[opId]!;
    try { return pascal(opId); } catch {
      if (!pascalFindings.has(opId)) {
        pascalFindings.add(opId);
        res.findings.push(makeFinding({ rule: 'GR-009', level: 'E', file: '<input>', template: 'non-ascii-operation-id', text: `operationId ${opId} contains non-ASCII letters, so no <Op> prefix can be derived.`, action: `Add a split.names entry "${opId}" with the PascalCase prefix to use.` }));
      }
      return pascalPart(opId) || 'Op';
    }
  };

  // 6 (first part) discriminators before any renaming
  const mapping = makeMappingsExplicit(doc);
  res.discriminatorMappings = mapping.map((m) => ({ owner: m.owner, added: m.added }));

  // 7 promotion of non-component pointer targets
  const prom = promotePointers(doc, ids, { extractOff: extractInline === 'off', names: split.names, opPascal });
  res.findings.push(...prom.findings);
  if (prom.stopped) return stopWith(prom.stopped.rule, prom.stopped.reason);

  // standard error responses: inline schemas become shared error models, examples shared (decisions 43, 54)
  const lift = liftErrorResponses(doc);
  for (const s of lift.synthetic) prom.synthetic.set(s.name, s);

  // 5 (second part) operation folders
  const opsPlan = planOperations(doc, ids);
  res.findings.push(...opsPlan.findings);
  const opStop = opsPlan.findings.find((f) => f.level === 'E');
  if (opStop) return stopWith(opStop.rule, opStop.message.text);
  res.stats.operations = opsPlan.operations.length;

  // unused non-schema components (SP-001 / --drop-unused)
  const used = new Set(opsPlan.used);
  for (const kind of ['paths', 'webhooks']) {
    const bag = doc[kind];
    if (isPlainObject(bag)) for (const [k, v] of Object.entries(bag)) deref(doc, v, `/${kind}/${escapePointer(k)}`, used);
  }
  for (const s of prom.synthetic.values()) { const m = /^\/components\/([^/]+)\/([^/]+)/.exec(s.pointer); if (m && m[1] !== 'schemas') used.add(`/components/${m[1]}/${m[2]}`); }
  const comps = isPlainObject(doc.components) ? doc.components as Obj : {};
  const unused: { kind: string; name: string }[] = [];
  for (const kind of NON_SCHEMA_KINDS) {
    const bag = comps[kind];
    if (!isPlainObject(bag)) continue;
    for (const name of Object.keys(bag).sort(codePointCompare)) if (!used.has(`/components/${kind}/${escapePointer(name)}`)) unused.push({ kind, name });
  }
  if (unused.length) {
    if (opts.dropUnused) {
      for (const u of unused) res.planned.push({ type: 'removal', component: u.name, componentKind: u.kind });
    } else {
      for (const u of unused) res.findings.push(makeFinding({ rule: 'SP-001', level: 'E', file: input.entry, pointer: `/components/${u.kind}/${escapePointer(u.name)}`, template: 'unplaceable-component', text: `Component ${u.kind}/${u.name} is not used by any operation and has no place in the tree.`, fixability: 'manual', action: 'Re-run with --drop-unused, or make an operation use it.', command: 'aspec split <input> --out <dir> --drop-unused' }));
      return stopWith('SP-001', `${unused.length} unused non-schema component(s)`);
    }
  }

  // 6 placement fixpoint
  const schemas = isPlainObject(comps.schemas) ? comps.schemas as Obj : {};
  const keepShared = opts.keepShared ?? [];
  for (const k of keepShared) if (!(k in schemas)) res.findings.push(makeFinding({ rule: 'IN-006', level: 'E', file: input.entry, template: 'keep-shared-unknown', text: `--keep-shared names ${k}, which is not a component schema of the input.`, actual: k }));
  if (res.findings.some((f) => f.rule === 'IN-006')) return stopWith('IN-006', 'unknown --keep-shared name');
  const plan = place({ schemas, operations: opsPlan.operations, synthetic: prom.synthetic, localTypes: split.localTypes, keepShared });
  res.placements = plan.records;
  res.demotions = plan.demotions;
  res.exceptionsAdded = plan.exceptionsAdded;
  res.stats.fixpointIterations = plan.iterations;
  res.stats.components = Object.keys(schemas).length;
  res.stats.ms.plan = performance.now() - t1;
  for (const r of plan.records) {
    if (r.blocking?.length) res.findings.push(makeFinding({ rule: r.reason?.includes('IS-003') ? 'IS-003' : 'IS-010', level: 'I', file: input.entry, pointer: `/components/schemas/${escapePointer(r.component)}`, template: 'split-not-shared', text: `${r.component} is copied, not shared: ${r.reason}; blocking keyword(s): ${r.blocking.join(', ')}.`, actual: r.blocking }));
  }
  for (const d of plan.demotions) res.findings.push(makeFinding({ rule: 'IS-009', level: 'I', file: input.entry, pointer: `/components/schemas/${escapePointer(d.component)}`, template: 'split-demotion', text: `${d.component} is not shared as an error model (${d.reason}${d.cause.member ? `: references ${d.cause.member}` : ''}${d.cause.operationId ? `: used by ${d.cause.operationId} as ${d.cause.useClass}${d.cause.via ? ` through ${d.cause.via}` : ''}` : ''}).`, actual: d }));

  // manifest
  const exceptions = plan.records.filter((r) => r.kind === 'exception').map((r) => r.component);
  const asOf = opts.asOf ?? new Date().toISOString().slice(0, 10);
  const manifestValue: Obj = {
    format: 1,
    name: base.name ?? slug(isPlainObject(doc.info) ? (doc.info as Obj).title : undefined) ?? 'api',
    dialect: '3.1',
    layout: { root, ...(base.layout?.templates ? { templates: base.layout.templates } : {}), ...(base.layout?.maxPathLength ? { maxPathLength: base.layout.maxPathLength } : {}), ...(base.layout?.clonePrefixLength ? { clonePrefixLength: base.layout.clonePrefixLength } : {}), ...(base.layout?.rootIndex !== undefined ? { rootIndex: base.layout.rootIndex } : {}), ...(layoutFull.style === 'paths' ? { style: 'paths', ...(layoutFull.pathsDir ? { pathsDir: layoutFull.pathsDir } : {}), ...(layoutFull.stripPathPrefix ? { stripPathPrefix: layoutFull.stripPathPrefix } : {}) } : {}) },
  };
  if (exceptions.length) manifestValue.sharing = { exceptions: exceptions.map((n) => ({ name: n, reason: 'migration', expires: addDays(asOf, split.exceptionExpiryDays) })) };
  if (base.split) manifestValue.split = clone(base.split);

  // 7–9 emission
  const t2 = performance.now();
  const securitySchemes: Obj = {};
  if (isPlainObject(comps.securitySchemes)) for (const [n, v] of Object.entries(comps.securitySchemes)) securitySchemes[n] = deref(doc, v, `/components/securitySchemes/${escapePointer(n)}`).value;
  const em = emitTree({
    root, rootDoc: doc, schemas, securitySchemes, ops: opsPlan.operations,
    callbackIds: new Map(ids.callbacks.map((c) => [c.pointer, c.operationId])),
    pathsExtra: opsPlan.pathsExtra, plan, synthetic: prom.synthetic, pointerTargets: prom.pointerTargets,
    extract: { mode: extractInline, gr003: base.lint?.thresholds?.['GR-003'] ?? 5, gr004: base.lint?.thresholds?.['GR-004'] ?? 3 },
    names: split.names, opPascal, manifest: manifestValue, layout: layoutFull,
    clonePrefixLength: base.layout?.clonePrefixLength ?? 60, ...(base.layout?.maxPathLength ? { maxPathLength: base.layout.maxPathLength } : {}),
  });
  res.stats.ms.emit = performance.now() - t2;
  res.findings.push(...em.findings);
  res.copyGroups = em.copyGroups;
  // fill the target file of input-level promotions ($defs of external files)
  const fileOf = new Map<string, string>();
  for (const p of em.planned) {
    if (p.type === 'copy') for (const c of p.copies) if (!fileOf.has(p.component)) fileOf.set(p.component, c.file);
    if (p.type === 'relocation') { const m = /^\/components\/schemas\/(.+)$/.exec(p.from.pointer); if (m) fileOf.set(m[1]!.replace(/~1/g, '/').replace(/~0/g, '~'), p.to.file); }
  }
  for (const p of res.planned) if (p.type === 'promotion' && p.file === '') p.file = fileOf.get(p.name) ?? '';
  res.planned.push(...em.planned);
  res.stats.copiesPerComponent = em.copiesPerComponent;
  res.stats.largestCopyGroup = em.largestCopyGroup;
  if (pascalFindings.size) return stopWith('GR-009', 'non-ASCII operationId needs a split.names entry');
  if (em.stopped) return stopWith(em.stopped.rule, em.stopped.reason);
  res.files = em.files;
  res.values = em.values;
  res.stats.files = em.files.size;
  res.stats.bytes = [...em.files.values()].reduce((a, t) => a + Buffer.byteLength(t, 'utf8'), 0);
  res.stats.ms.total = performance.now() - t0;
  return res;
}

/**
 * Build the planned tree directly from the planned values, without parsing every file (for very large trees; the
 * serializer round trip itself is E-01's subject). Layout classification is the same as `loadTree`'s.
 */
export function treeFromValues(result: SplitResult): Tree {
  const files = result.files;
  const values = result.values ?? new Map();
  const store: FileStore = {
    kind: 'memory',
    async list(prefix: string) { const p = prefix === '' ? '' : prefix.replace(/\/$/, '') + '/'; return [...files.keys()].filter((k) => k.startsWith(p)).sort(codePointCompare); },
    async read(path: string) { const t = files.get(path); return t === undefined ? undefined : Buffer.from(t, 'utf8'); },
  };
  const mText = files.get('aspec.yaml');
  const manifest = (mText ? loadManifest(mText).manifest : undefined) ?? withDefaults({ name: 'api' });
  const root = manifest.layout.root.replace(/\/$/, '');
  const tree = new Tree(store, root, manifest, 'aspec.yaml');
  const empty = new Uint8Array(0);
  for (const [p, text] of files) {
    if (p === 'aspec.yaml' || !isTreePath(tree.relOf(p), manifest.layout)) continue;
    const rel = tree.relOf(p);
    const cls = classifyFor(rel, manifest.layout);
    const f: TreeFile = { path: p, rel, kind: cls.kind, text, bytes: empty, sha256: '', value: values.get(p) };
    tree.files.set(p, f);
    if (cls.holder !== undefined) f.holder = cls.holder;
    if (cls.op !== undefined) {
      f.operationId = decodeName(cls.op);
      if (!tree.operations.has(f.operationId)) tree.operations.set(f.operationId, { operationId: f.operationId, folder: manifest.layout.style === 'paths' ? tree.repo(cls.folder!) : tree.repo(`operations/${cls.op}`), schemas: new Map(), examples: new Map() });
    }
    if (cls.name !== undefined) f.name = decodeName(cls.name);
    if (cls.kind === 'root') tree.rootFile = f;
    const cat = ({ 'local-schema': 'local', 'shared-enum': 'enum', 'shared-type': 'type', 'shared-error': 'error', 'shared-exception': 'exception', export: 'export' } as const)[cls.kind as 'export'];
    if (cat && f.name) {
      const ent = { name: f.name, file: p, category: cat, ...(f.operationId ? { owner: f.operationId } : {}) };
      tree.schemas.set(f.name, ent);
      tree.schemaByFile.set(p, ent);
      if (f.operationId) tree.operations.get(f.operationId)!.schemas.set(f.name, p);
    }
    if (cls.kind === 'security-scheme' && f.name) tree.securitySchemes.set(f.name, p);
    if (cls.kind === 'local-example' && f.operationId && f.name) tree.operations.get(f.operationId)!.examples.set(f.name, p);
    if (cls.kind === 'operation' && f.operationId) {
      const op = tree.operations.get(f.operationId)!;
      op.file = p;
      const route = parseRoute(f.value);
      if (route) op.route = route;
    }
  }
  if (manifest.layout.style === 'paths') attachFolderFiles(tree);
  return tree;
}

/** Load the planned tree from memory (for gates and checks). */
export async function loadPlannedTree(result: SplitResult) {
  return loadTree(new MemoryStore(Object.fromEntries(result.files)));
}

/**
 * Round-trip gate (DD §6.13.7) through Track A2's `runGate` (dynamic import). Returns undefined when the compare module
 * is not available in this working copy.
 */
export async function runSplitGate(result: SplitResult, o: { fast?: boolean } = {}): Promise<GateResult | undefined> {
  let gates: typeof import('../compare/gates.ts');
  let fromTree: typeof import('../compare/fromTree.ts');
  try {
    gates = await import('../compare/gates.ts');
    fromTree = await import('../compare/fromTree.ts');
  } catch {
    return undefined;
  }
  const tree = o.fast && result.values ? treeFromValues(result) : await loadPlannedTree(result);
  const ci = fromTree.compareInputFromTree(tree);
  materializeBindings(tree, ci.doc);
  return gates.runGate({ mode: 'planned', before: result.inputDoc, after: ci.doc, planned: result.planned as PlannedChange[], afterOrigins: ci.origins });
}

/**
 * Materialize `x-aspec-examples` bindings of component schemas into `examples` (bundle step 5), because the
 * gate's tree input keeps them as written.
 */
export function materializeBindings(tree: Awaited<ReturnType<typeof loadTree>>, doc: Obj): void {
  const schemas = isPlainObject(doc.components) && isPlainObject((doc.components as Obj).schemas) ? (doc.components as Obj).schemas as Obj : {};
  const fileOf = new Map<string, string>();
  for (const f of tree.schemaFiles()) if (f.name) fileOf.set(f.name, f.path);
  const walk = (v: unknown, file: string): void => {
    if (Array.isArray(v)) { v.forEach((x) => walk(x, file)); return; }
    if (!isPlainObject(v)) return;
    const b = v['x-aspec-examples'];
    if (Array.isArray(b)) {
      v.examples = b.map((r) => {
        const ex = tree.file(posix.normalize(posix.join(posix.dirname(file), String(r))))?.value;
        return isPlainObject(ex) ? ex.value : undefined;
      });
      delete v['x-aspec-examples'];
    }
    for (const x of Object.values(v)) walk(x, file);
  };
  for (const [n, s] of Object.entries(schemas)) { const f = fileOf.get(n); if (f) walk(s, f); }
}

export type { Finding };
