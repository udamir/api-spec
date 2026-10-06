import { clone, codePointCompare, sha256, isPlainObject } from '../util/canon.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import { messageText } from '../report/messages.ts';

/** Fixed message text (DD §6.11.3): API content goes to actual/expected/context only. */
const msg = (rule: string, template: string) => messageText(rule, template, {});
import { parseYaml, toValue, type ParsedYaml } from '../yaml/parse.ts';
import type { HeaderBlock } from '../yaml/header.ts';
import { readAll } from '../store/store.ts';
import type { ParseCacheLike } from './parseCache.ts';
import type { ParseOutcome } from './parsePool.ts';
import { HTTP_METHODS } from '../oas/tables.ts';
import { checkBudget, decodeName, foldKey, isCanonical } from './encode.ts';
import { classifyPaths, isTreePath } from './paths.ts';
export { isExamplesFileKind } from './kinds.ts';
import { loadManifest, withDefaults, type Manifest } from './manifest.ts';
import type { FileStore, RepoPath } from '../store/store.ts';

export type TreeFileKind =
  | 'manifest' | 'root' | 'operation' | 'local-schema' | 'local-example'
  | 'shared-enum' | 'shared-type' | 'shared-error' | 'shared-exception' | 'security-scheme'
  | 'export' | 'sync-record' | 'template-file' | 'unknown'
  /** paths layout: all examples of one operation, `<folder>/examples/<operationId>.yaml` (HLD 1.10) */
  | 'operation-examples'
  /** standard examples of a shared error response, `shared/examples/<Model>.yaml` (decision 54) */
  | 'shared-examples'
  /** entity model (EMD §3.1): `model/[v<n>/]<Entity>/<Entity>.yaml` */
  | 'entity'
  /** a view of an entity: `model/[v<n>/]<Entity>/views/[v<n>/]<view>.yaml` */
  | 'entity-view'
  /** a field group of an entity: `model/[v<n>/]<Entity>/fields/<group>.yaml` (EMD §3.3) */
  | 'entity-fragment'
  /** named example records of an entity: `model/[v<n>/]<Entity>/examples.yaml` (EMD §13.8) */
  | 'entity-examples';

export const SCHEMA_KINDS = new Set<TreeFileKind>(['local-schema', 'shared-enum', 'shared-type', 'shared-error', 'shared-exception', 'export', 'entity', 'entity-view', 'entity-fragment']);

/** Entity-model file kinds (EMD §3.1). */
export const MODEL_KINDS = new Set<TreeFileKind>(['entity', 'entity-view', 'entity-fragment', 'entity-examples']);

export interface TreeFile {
  path: RepoPath;
  rel: string;
  kind: TreeFileKind;
  text: string;
  bytes: Uint8Array;
  sha256: string;
  /**
   * The YAML AST (for ranges and in-place edits). On files from `loadTree` it is re-parsed from `text` on first access
   * and cached until `tree.releaseAsts()`; `loadTree` itself drops it after extracting `value` and `header` (E-27).
   */
  parsed?: ParsedYaml;
  /** header block (link lines, comments) of a parsed file; kept without the AST */
  header?: HeaderBlock;
  value?: unknown;
  /** decoded operationId for operation-owned files */
  operationId?: string;
  /** decoded component name for schema and scheme files */
  name?: string;
  /**
   * Isolation unit that owns an operation file or a local schema/example file: the operationId in the `folders` layout,
   * the tree-relative resource folder in the `paths` layout (HLD 1.10). References across holders are IS-001.
   */
  holder?: string;
}

export type Route = { kind: 'path'; method: string; path: string } | { kind: 'webhook'; method: string; name: string };

export interface OperationEntity {
  operationId: string;
  folder: RepoPath;
  file?: RepoPath;
  route?: Route;
  schemas: Map<string, RepoPath>;
  examples: Map<string, RepoPath>;
}

export interface SchemaEntity { name: string; file: RepoPath; category: 'local' | 'enum' | 'type' | 'error' | 'exception' | 'export' | 'entity' | 'view' | 'fragment'; owner?: string }

export class Tree {
  files = new Map<RepoPath, TreeFile>();
  operations = new Map<string, OperationEntity>();
  schemas = new Map<string, SchemaEntity>();
  schemaByFile = new Map<RepoPath, SchemaEntity>();
  securitySchemes = new Map<string, RepoPath>();
  findings: Finding[] = [];
  rootFile?: TreeFile;
  constructor(readonly store: FileStore, readonly root: string, readonly manifest: Manifest, readonly manifestPath: RepoPath) {}
  /** Tree-relative path → repo path. */
  repo(rel: string): RepoPath { return this.root ? `${this.root}/${rel}` : rel; }
  relOf(p: RepoPath): string { return this.root && p.startsWith(this.root + '/') ? p.slice(this.root.length + 1) : p; }
  file(p: RepoPath): TreeFile | undefined { return this.files.get(p); }
  schemaFiles(): TreeFile[] { return [...this.files.values()].filter((f) => SCHEMA_KINDS.has(f.kind)); }
  operationFiles(): TreeFile[] { return [...this.files.values()].filter((f) => f.kind === 'operation'); }
  /** Drop every cached YAML AST; `file.parsed` re-parses on the next access. */
  releaseAsts(): void { for (const f of this.files.values()) if (f instanceof LoadedTreeFile) f.release(); }
}

/** A file read by `loadTree`: `parsed` is a lazily re-parsed, releasable view of `text`. */
export class LoadedTreeFile implements TreeFile {
  header?: HeaderBlock;
  value?: unknown;
  operationId?: string;
  name?: string;
  holder?: string;
  #ast: ParsedYaml | undefined;
  /** whether the file is YAML the tree parses (templates, sync records and unknown files are not) */
  #parseable = false;
  constructor(readonly path: RepoPath, readonly rel: string, public kind: TreeFileKind, public text: string, public bytes: Uint8Array, public sha256: string) {}
  get parsed(): ParsedYaml | undefined {
    if (this.#ast === undefined && this.#parseable) this.#ast = parseYaml(this.text);
    return this.#ast;
  }
  set parsed(v: ParsedYaml | undefined) { this.#ast = v; if (v) this.#parseable = true; }
  /** mark as parseable without keeping an AST */
  markParseable(): void { this.#parseable = true; }
  release(): void { this.#ast = undefined; }
}

export function classify(rel: string, templatesDir: string): { kind: TreeFileKind; op?: string; name?: string } {
  let m: RegExpExecArray | null;
  if (rel === 'openapi.yaml') return { kind: 'root' };
  if (rel.startsWith(templatesDir + '/')) return { kind: 'template-file' };
  if ((m = /^operations\/([^/]+)\/operation\.yaml$/.exec(rel))) return { kind: 'operation', op: m[1] };
  if ((m = /^operations\/([^/]+)\/schemas\/([^/]+)\.yaml$/.exec(rel))) return { kind: 'local-schema', op: m[1], name: m[2] };
  if ((m = /^operations\/([^/]+)\/examples\/([^/]+)\.yaml$/.exec(rel))) return { kind: 'local-example', op: m[1], name: m[2] };
  if ((m = /^shared\/enums\/([^/]+)\.yaml$/.exec(rel))) return { kind: 'shared-enum', name: m[1] };
  if ((m = /^shared\/types\/([^/]+)\.yaml$/.exec(rel))) return { kind: 'shared-type', name: m[1] };
  if ((m = /^shared\/errors\/([^/]+)\.yaml$/.exec(rel))) return { kind: 'shared-error', name: m[1] };
  if ((m = /^shared\/schemas\/([^/]+)\.yaml$/.exec(rel))) return { kind: 'shared-exception', name: m[1] };
  if ((m = /^shared\/securitySchemes\/([^/]+)\.yaml$/.exec(rel))) return { kind: 'security-scheme', name: m[1] };
  if ((m = /^shared\/examples\/([^/]+)\.yaml$/.exec(rel))) return { kind: 'shared-examples', name: m[1] };
  if ((m = /^exports\/([^/]+)\.yaml$/.exec(rel))) return { kind: 'export', name: m[1] };
  if ((m = /^upstream\/([^/]+)\.sync\.json$/.exec(rel))) return { kind: 'sync-record', name: m[1] };
  if (rel.startsWith('model/')) return classifyModel(rel);
  const om = /^operations\/([^/]+)\//.exec(rel);
  return { kind: 'unknown', ...(om ? { op: om[1] } : {}) };
}

/**
 * Entity-model paths (EMD §3.1, §3.5): `model/[v<n>/]<Entity>/<Entity>.yaml` (entity, component `<Entity>[V<n>]`),
 * `…/views/[v<n>/]<view>.yaml` (view, component `<Entity>[V<n>][V<m>]<View>`), `…/fields/<group>.yaml`
 * (fragment, `<Entity>[V<n>]Fields<Group>`), `…/examples.yaml` (entity-examples, name `<Entity>[V<n>]`).
 */
export function classifyModel(rel: string): { kind: TreeFileKind; name?: string; entity?: string } {
  const m = /^model\/(?:(v\d+)\/)?([^/]+)\/(.+)$/.exec(rel);
  if (!m) return { kind: 'unknown' };
  const entity = m[2]! + (m[1] ? m[1].toUpperCase() : '');
  const rest = m[3]!;
  let r: RegExpExecArray | null;
  if (rest === `${m[2]}.yaml`) return { kind: 'entity', name: entity, entity };
  if (rest === 'examples.yaml') return { kind: 'entity-examples', name: entity, entity };
  if ((r = /^views\/(?:(v\d+)\/)?([^/]+)\.yaml$/.exec(rest))) return { kind: 'entity-view', name: entity + (r[1] ? r[1].toUpperCase() : '') + upperFirst(r[2]!), entity };
  if ((r = /^fields\/([^/]+)\.yaml$/.exec(rest))) return { kind: 'entity-fragment', name: `${entity}Fields${upperFirst(r[1]!)}`, entity };
  return { kind: 'unknown' };
}

function upperFirst(s: string): string {
  return s.split(/[-_ ]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
}

export interface FileClass { kind: TreeFileKind; op?: string; name?: string; holder?: string; folder?: string }

/** Classify a tree-relative path for the manifest's layout style (HLD §2.1; paths style HLD 1.10). */
export function classifyFor(rel: string, layout: Manifest['layout']): FileClass {
  const c = classify(rel, layout.templates);
  if (layout.style !== 'paths') return c.op !== undefined ? { ...c, holder: decodeName(c.op) } : c;
  // shared/, exports/, upstream/, templates and openapi.yaml keep their meaning; everything else is a path folder
  if (c.kind !== 'unknown' && c.kind !== 'operation' && c.kind !== 'local-schema' && c.kind !== 'local-example') return c;
  const pc = classifyPaths(rel, layout.pathsDir);
  if (!pc || pc.kind === 'unknown' || !pc.name) return { kind: 'unknown' };
  if (pc.kind === 'operation') return { kind: 'operation', op: pc.name, holder: pc.folder, folder: pc.folder };
  if (pc.kind === 'local-example') return { kind: 'operation-examples', name: pc.name, holder: pc.folder, folder: pc.folder };
  return { kind: pc.kind, name: pc.name, holder: pc.folder, folder: pc.folder };
}

const CATEGORY: Partial<Record<TreeFileKind, SchemaEntity['category']>> = {
  'local-schema': 'local', 'shared-enum': 'enum', 'shared-type': 'type', 'shared-error': 'error', 'shared-exception': 'exception', export: 'export',
  entity: 'entity', 'entity-view': 'view', 'entity-fragment': 'fragment',
};

export function parseRoute(v: unknown): Route | undefined {
  if (!isPlainObject(v)) return undefined;
  const r = v['x-aspec-route'];
  const w = v['x-aspec-webhook'];
  if (typeof r === 'string' && w === undefined) {
    const i = r.indexOf(' ');
    if (i < 0) return undefined;
    return { kind: 'path', method: r.slice(0, i), path: r.slice(i + 1) };
  }
  if (typeof w === 'string' && r === undefined) {
    const i = w.indexOf(' ');
    if (i < 0) return undefined;
    return { kind: 'webhook', method: w.slice(0, i), name: w.slice(i + 1) };
  }
  return undefined;
}

/** Route key with template parameter names erased (TR-010 equivalence). */
export function routeKey(r: Route): string {
  return r.kind === 'path' ? `${r.method.toUpperCase()} ${r.path.replace(/\{[^}]*\}/g, '{}')}` : `webhook ${r.method.toUpperCase()} ${r.name}`;
}

export interface LoadOptions {
  manifestPath?: RepoPath;
  manifest?: Manifest;
  parse?: boolean;
  /** parse results keyed by file sha256, reused across runs (E-27); omitted = parse every file */
  parseCache?: ParseCacheLike;
  /** keep every file's YAML AST after the load (default: dropped; `file.parsed` re-parses on demand) */
  keepAsts?: boolean;
  /** parse cache misses on this many worker threads (`parsePool.ts`); 0/undefined = main thread only */
  workers?: number;
  /** minimum number of files to parse before the pool is used (default POOL_THRESHOLD) */
  poolThreshold?: number;
}

/** Below this many files to parse, starting workers costs more than it saves (E-27 TC-11). */
export const POOL_THRESHOLD = 2000;

/** A value that survives a JSON round trip unchanged (what the parse cache can store). */
function jsonSafe(v: unknown, depth = 0): boolean {
  if (depth > 256) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0);
  if (Array.isArray(v)) return v.every((x) => jsonSafe(x, depth + 1));
  if (isPlainObject(v)) return !Object.prototype.hasOwnProperty.call(v, '__proto__') && Object.values(v).every((x) => jsonSafe(x, depth + 1));
  return false;
}

/** Load a tree: inventory walk, name rules, parse, entity model, TR rules (DD §6.4.4). */
export async function loadTree(store: FileStore, opts: LoadOptions = {}): Promise<Tree> {
  const manifestPath = opts.manifestPath ?? 'aspec.yaml';
  let manifest = opts.manifest;
  const findings: Finding[] = [];
  if (!manifest) {
    const bytes = await store.read(manifestPath);
    if (!bytes) {
      manifest = withDefaults({ name: 'api' });
    } else {
      const r = loadManifest(Buffer.from(bytes).toString('utf8'));
      for (const e of r.errors) findings.push(makeFinding({ rule: 'IN-006', level: 'E', file: manifestPath, pointer: e.path, template: 'manifest-invalid', text: msg('IN-006', 'manifest-invalid'), actual: e.message }));
      manifest = r.manifest ?? withDefaults({ name: 'api' });
    }
  }
  const root = manifest.layout.root.replace(/\/$/, '');
  const tree = new Tree(store, root, manifest, manifestPath);
  tree.findings.push(...findings);
  // with the root at the manifest folder, only API files and the paths folder are tree files (isTreePath)
  const paths = (await store.list(root)).filter((p) => p !== manifestPath && isTreePath(tree.relOf(p), manifest.layout));
  const budget = { clonePrefixLength: manifest.layout.clonePrefixLength, ...(manifest.layout.maxPathLength ? { maxPathLength: manifest.layout.maxPathLength } : {}) };
  const fold = new Map<string, RepoPath[]>();
  const addFold = (cls: string, key: string, p: RepoPath) => { const k = `${cls}\0${foldKey(key)}`; fold.set(k, [...(fold.get(k) ?? []), p]); };
  const opFolders = new Map<string, RepoPath>();
  // reads with bounded concurrency (E-27: sequential awaited reads were half of the load time)
  const contents = await readAll(store, paths);
  const cache = opts.parseCache;
  const seen = new Set<string>();
  // decode, hash and classify; with a worker pool, parse the files the cache does not have in bulk first
  const texts = contents.map((b) => Buffer.from(b ?? new Uint8Array(0)).toString('utf8'));
  const shas = contents.map((b) => sha256(b ?? new Uint8Array(0)));
  const classes = paths.map((p) => classifyFor(tree.relOf(p), manifest.layout));
  const pathsStyle = manifest.layout.style === 'paths';
  const parseable = (k: TreeFileKind) => k !== 'unknown' && k !== 'template-file' && k !== 'sync-record' && opts.parse !== false;
  let pooled: (ParseOutcome | undefined)[] | undefined;
  if (opts.workers && opts.workers > 0) {
    const jobs = paths.map((_, i) => i).filter((i) => parseable(classes[i]!.kind) && !cache?.has(shas[i]!));
    if (jobs.length >= (opts.poolThreshold ?? POOL_THRESHOLD)) {
      try {
        const { parseAll } = await import('./parsePool.ts');
        const res = await parseAll(jobs.map((i) => texts[i]!), opts.workers);
        pooled = new Array(paths.length);
        jobs.forEach((i, j) => { pooled![i] = res[j]; });
      } catch { pooled = undefined; /* no worker support here (e.g. no loader): parse on the main thread */ }
    }
  }

  for (let i = 0; i < paths.length; i++) {
    const p = paths[i]!;
    const rel = tree.relOf(p);
    const cls = classes[i]!;
    const bytes = contents[i] ?? new Uint8Array(0);
    contents[i] = undefined;
    const text = texts[i]!;
    texts[i] = '';
    const f = new LoadedTreeFile(p, rel, cls.kind, text, bytes, shas[i]!);
    tree.files.set(p, f);
    for (const v of checkBudget(p, budget)) {
      tree.findings.push(makeFinding({ rule: 'TR-015', level: 'E', file: p, template: 'name-length', text: msg('TR-015', 'name-length'), actual: v.length, expected: v.limit }));
    }
    if (cls.kind === 'unknown') {
      tree.findings.push(makeFinding({ rule: 'TR-001', level: 'W', file: p, template: 'unknown-entry', text: msg('TR-001', 'unknown-entry') }));
      if (/\.ya?ml$/.test(rel) && !rel.endsWith('.yaml')) tree.findings.push(makeFinding({ rule: 'TR-003', level: 'N', file: p, template: 'extension', text: msg('TR-003', 'extension'), fixability: 'safe', action: 'Rename the file to .yaml.' }));
      continue;
    }
    if (cls.op !== undefined) {
      if (!isCanonical(cls.op, 'operationId')) tree.findings.push(makeFinding({ rule: 'TR-003', level: 'N', file: p, template: 'name-encoding', text: msg('TR-003', 'name-encoding'), actual: cls.op, fixability: 'safe' }));
      f.operationId = decodeName(cls.op);
      const folder = pathsStyle ? tree.repo(cls.folder!) : tree.repo(`operations/${cls.op}`);
      if (!opFolders.has(cls.op)) { opFolders.set(cls.op, folder); addFold('op', cls.op, folder); }
      if (!tree.operations.has(f.operationId)) tree.operations.set(f.operationId, { operationId: f.operationId, folder, schemas: new Map(), examples: new Map() });
    }
    if (cls.holder !== undefined) f.holder = cls.holder;
    if (cls.name !== undefined && cls.kind !== 'sync-record') {
      const kindName = cls.kind === 'local-example' ? 'examplePart' : 'component';
      if (kindName === 'component' && !isCanonical(cls.name, 'component')) tree.findings.push(makeFinding({ rule: 'TR-003', level: 'N', file: p, template: 'name-encoding', text: msg('TR-003', 'name-encoding'), actual: cls.name, fixability: 'safe' }));
      f.name = decodeName(cls.name);
    }
    if (cls.kind === 'template-file' || cls.kind === 'sync-record') continue;
    if (opts.parse === false) continue;
    f.markParseable();
    const hit = cache?.get(f.sha256);
    if (hit) {
      // byte-identical files (e.g. copy-group members) must not share one value object
      f.value = seen.has(f.sha256) ? clone(hit.value) : hit.value;
      seen.add(f.sha256);
      f.header = hit.header;
    } else {
      const pre = pooled?.[i];
      const parsed = pre ? undefined : parseYaml(text);
      const outcome: ParseOutcome = pre ?? { ok: parsed!.ok, header: parsed!.header, diagnostics: parsed!.diagnostics, ...(parsed!.ok ? { value: toValue(parsed!) } : {}) };
      if (pooled) pooled[i] = undefined;
      f.header = outcome.header;
      for (const d of outcome.diagnostics) {
        tree.findings.push(makeFinding({ rule: d.rule, level: 'E', file: p, ...(d.range ? { range: d.range } : {}), template: d.message, text: msg(d.rule, d.message), actual: d.message }));
      }
      if (outcome.ok) f.value = outcome.value;
      if (opts.keepAsts && parsed) f.parsed = parsed;
      const diagnostics = outcome.diagnostics;
      const parsedOk = outcome.ok;
      if (cache && parsedOk && !diagnostics.length && jsonSafe(f.value)) cache.put(f.sha256, { value: f.value, header: f.header });
    }
    if (cls.kind === 'root') tree.rootFile = f;
    const cat = CATEGORY[cls.kind];
    if (cat && f.name) {
      addFold('schema', f.name, p);
      const ent: SchemaEntity = { name: f.name, file: p, category: cat, ...(f.operationId ? { owner: f.operationId } : {}) };
      const prev = tree.schemas.get(f.name);
      if (prev) {
        tree.findings.push(makeFinding({ rule: 'TR-013', level: 'E', file: p, template: 'model-name-unique', text: msg('TR-013', 'model-name-unique'), actual: f.name, related: [{ file: prev.file, role: 'first-definition' }], command: `aspec move ${p} --name <NewName> --write` }));
      } else tree.schemas.set(f.name, ent);
      tree.schemaByFile.set(p, ent);
      if (f.operationId) tree.operations.get(f.operationId)!.schemas.set(f.name, p);
    }
    if (cls.kind === 'security-scheme' && f.name) { addFold('scheme', f.name, p); tree.securitySchemes.set(f.name, p); }
    if (cls.kind === 'local-example' && f.operationId) { addFold(`example:${f.operationId}`, cls.name!, p); tree.operations.get(f.operationId)!.examples.set(f.name!, p); }
    if (pathsStyle && cls.kind === 'operation-examples' && f.holder !== undefined) addFold(`example:${f.holder}`, cls.name!, p);
    if (cls.kind === 'operation' && f.operationId) {
      const op = tree.operations.get(f.operationId)!;
      op.file = p;
      checkOperationFile(tree, f, op);
    }
  }
  for (const [k, ps] of fold) if (ps.length > 1) {
    const [cls] = k.split('\0');
    for (const p of ps.slice(1)) tree.findings.push(makeFinding({ rule: 'TR-004', level: 'E', file: p, template: 'case-collision', text: msg('TR-004', 'case-collision'), actual: cls!, related: [{ file: ps[0]!, role: 'collides-with' }] }));
  }
  if (pathsStyle) attachFolderFiles(tree);
  for (const op of tree.operations.values()) {
    if (!op.file) tree.findings.push(makeFinding({ rule: 'TR-008', level: 'W', file: op.folder, template: 'empty-operation', text: msg('TR-008', 'empty-operation'), fixability: 'manual' }));
  }
  // TR-010 route collisions
  const routes = new Map<string, OperationEntity>();
  for (const op of [...tree.operations.values()].sort((a, b) => codePointCompare(a.operationId, b.operationId))) {
    if (!op.route) continue;
    const k = routeKey(op.route);
    const prev = routes.get(k);
    if (prev) tree.findings.push(makeFinding({ rule: 'TR-010', level: 'E', file: op.file!, pointer: '/x-aspec-route', template: 'route-collision', text: msg('TR-010', 'route-collision'), actual: k, expected: { operationId: prev.operationId }, related: [{ file: prev.file!, role: 'first-definition' }] }));
    else routes.set(k, op);
  }
  cache?.flush();
  return tree;
}

/** Paths layout: every operation of a folder sees the folder's shared `schemas/` and `examples/` files. */
export function attachFolderFiles(tree: Tree): void {
  const byHolder = new Map<string, OperationEntity[]>();
  for (const op of tree.operations.values()) {
    const h = op.file ? tree.file(op.file)?.holder : undefined;
    if (h !== undefined) byHolder.set(h, [...(byHolder.get(h) ?? []), op]);
  }
  for (const f of tree.files.values()) {
    if ((f.kind !== 'local-schema' && f.kind !== 'operation-examples') || f.holder === undefined || !f.name) continue;
    if (f.kind === 'operation-examples') { tree.operations.get(f.name)?.examples.set(f.name, f.path); continue; }
    for (const op of byHolder.get(f.holder) ?? []) op.schemas.set(f.name, f.path);
  }
}

function checkOperationFile(tree: Tree, f: TreeFile, op: OperationEntity): void {
  const v = f.value;
  if (!isPlainObject(v) || (!('responses' in v) && ('type' in v || 'properties' in v))) {
    tree.findings.push(makeFinding({ rule: 'TR-002', level: 'E', file: f.path, template: 'kind-mismatch', text: msg('TR-002', 'kind-mismatch') }));
    return;
  }
  const route = parseRoute(v);
  const hasR = 'x-aspec-route' in v;
  const hasW = 'x-aspec-webhook' in v;
  const methodOk = route && (HTTP_METHODS as readonly string[]).includes(route.method.toLowerCase()) && route.method === route.method.toUpperCase();
  const pathOk = route && (route.kind === 'webhook' || route.path.startsWith('/'));
  if (!route || hasR === hasW || !methodOk || !pathOk) {
    tree.findings.push(makeFinding({ rule: 'TR-005', level: 'E', file: f.path, pointer: hasR ? '/x-aspec-route' : '/x-aspec-webhook', template: 'route-form', text: msg('TR-005', 'route-form'), actual: v['x-aspec-route'] ?? v['x-aspec-webhook'] ?? null }));
  } else op.route = route;
  if (typeof v.operationId === 'string') {
    if (v.operationId === op.operationId) {
      tree.findings.push(makeFinding({ rule: 'TR-012', level: 'N', file: f.path, pointer: '/operationId', template: 'operation-id-field-redundant', text: msg('TR-012', 'operation-id-field-redundant'), fixability: 'safe', action: 'Remove operationId; the folder name is the operationId.', patch: [{ op: 'remove', path: '/operationId' }], fileSha256: f.sha256, command: 'aspec fix --write --only TR-012' }));
    } else {
      tree.findings.push(makeFinding({ rule: 'TR-012', level: 'E', file: f.path, pointer: '/operationId', template: 'operation-id-field-mismatch', text: msg('TR-012', 'operation-id-field-mismatch'), actual: v.operationId, expected: op.operationId }));
    }
  }
}
