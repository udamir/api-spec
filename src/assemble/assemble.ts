import { posix } from 'node:path';
import { clone, codePointCompare, isPlainObject, parsePointer, pointerOf } from '../util/canon.ts';
import { rootContextForKind, walkWithContext } from '../oas/context.ts';
import { orderValue } from '../normalize/order.ts';
import { resolveTreeRef } from '../graph/graph.ts';
import { nodeAt, pairAt } from '../yaml/edit.ts';
import type { Range } from '../yaml/parse.ts';
import type { RepoPath } from '../store/store.ts';
import { parseRoute, type Tree, type TreeFile } from '../layout/tree.ts';
import { stripRootIndex } from '../layout/rootIndex.ts';

/** Where an assembled node came from (DD §5.2). */
export interface NodeOrigin {
  file: RepoPath;
  pointer: string;
  role: 'definition' | 'allOf-member' | 'ref-sibling' | 'materialized' | 'generated';
  range?: Range;
}

/** Stores origins only where they differ from the parent's; lookup walks up (HLD Appendix D). */
export class OriginIndex {
  readonly map = new Map<string, NodeOrigin[]>();
  set(pointer: string, origin: NodeOrigin | NodeOrigin[]): void {
    this.map.set(pointer, Array.isArray(origin) ? origin : [origin]);
  }
  lookupAll(pointer: string): NodeOrigin[] | undefined {
    const segs = parsePointer(pointer);
    for (let i = segs.length; i >= 0; i--) {
      const p = pointerOf(segs.slice(0, i));
      const o = this.map.get(p);
      if (o) {
        const rest = segs.slice(i);
        return o.map((x) => ({ ...x, pointer: x.pointer + pointerOf(rest) }));
      }
    }
    return undefined;
  }
  lookup(pointer: string): NodeOrigin | undefined {
    return this.lookupAll(pointer)?.[0];
  }
  entries(): [string, NodeOrigin[]][] {
    return [...this.map.entries()].sort((a, b) => codePointCompare(a[0], b[0]));
  }
  /** Independent copy (origins are immutable records, so the arrays are copied shallowly). */
  copy(): OriginIndex {
    const c = new OriginIndex();
    for (const [k, v] of this.map) c.map.set(k, [...v]);
    return c;
  }
}

export interface Assembled {
  doc: Record<string, unknown>;
  origins: OriginIndex;
  /** component schema name → file */
  componentFile: Map<string, RepoPath>;
  fileComponent: Map<RepoPath, string>;
  /** operation route key (METHOD path | webhook METHOD name) → operationId */
  operationAt: Map<string, string>;
}

export interface AssembleOptions {
  /** Keep example $refs (rewritten relative to the virtual root) for api-ref-bundler; default true. */
  keepExampleRefs?: boolean;
}

/** Build the virtual root (HLD §4.2 steps 2–3, DD §6.6). */
export function assemble(tree: Tree, opts: AssembleOptions = {}): Assembled {
  const origins = new OriginIndex();
  const componentFile = new Map<string, RepoPath>();
  const fileComponent = new Map<RepoPath, string>();
  const operationAt = new Map<string, string>();
  const rootFile = tree.rootFile;
  const rootPath = tree.repo('openapi.yaml');
  const rootVal = isPlainObject(rootFile?.value) ? clone(stripRootIndex(rootFile!.value)) as Record<string, unknown> : { openapi: '3.1.0', info: { title: tree.manifest.name, version: '0.0.0' } };
  origins.set('', { file: rootPath, pointer: '', role: 'definition' });
  const pathInfo = isPlainObject(rootVal['x-aspec-paths']) ? rootVal['x-aspec-paths'] as Record<string, unknown> : {};
  delete rootVal['x-aspec-paths'];
  const doc: Record<string, unknown> = rootVal;

  for (const f of tree.schemaFiles()) if (f.name) { componentFile.set(f.name, f.path); fileComponent.set(f.path, f.name); }

  const rewrite = (f: TreeFile, value: unknown): unknown => {
    const v = clone(value);
    walkWithContext(v, rootContextForKind(f.kind), (node, ctx) => {
      if (!isPlainObject(node)) return;
      if (typeof node.$ref === 'string') {
        const r = resolveTreeRef(tree, f.path, node.$ref);
        if (r.to && !r.error) {
          const comp = fileComponent.get(r.to);
          if (comp) node.$ref = `#/components/schemas/${comp}`;
          else if (opts.keepExampleRefs !== false) node.$ref = './' + posix.relative(posix.dirname(rootPath), r.to) + (r.fragment !== undefined ? '#' + r.fragment : '');
        }
      }
      if (ctx === 'Discriminator' && isPlainObject(node.mapping)) {
        for (const [k, m] of Object.entries(node.mapping)) {
          if (typeof m !== 'string') continue;
          const r = resolveTreeRef(tree, f.path, m);
          const comp = r.to ? fileComponent.get(r.to) : undefined;
          if (comp) (node.mapping as Record<string, unknown>)[k] = `#/components/schemas/${comp}`;
        }
      }
    });
    return v;
  };

  // operations
  const paths: Record<string, Record<string, unknown>> = {};
  const webhooks: Record<string, Record<string, unknown>> = {};
  const ops = [...tree.operations.values()].filter((o) => o.file && tree.file(o.file)?.value !== undefined).sort((a, b) => codePointCompare(a.operationId, b.operationId));
  for (const op of ops) {
    const f = tree.file(op.file!)!;
    const route = parseRoute(f.value);
    if (!route) continue;
    const v = rewrite(f, f.value) as Record<string, unknown>;
    delete v['x-aspec-route'];
    delete v['x-aspec-webhook'];
    delete v.operationId;
    const opVal = { operationId: op.operationId, ...v };
    const method = route.method.toLowerCase();
    if (route.kind === 'path') {
      (paths[route.path] ??= {})[method] = opVal;
      origins.set(pointerOf(['paths', route.path, method]), { file: f.path, pointer: '', role: 'definition' });
      origins.set(pointerOf(['paths', route.path, method, 'operationId']), { file: f.path, pointer: '', role: 'generated' });
      operationAt.set(`${route.method.toUpperCase()} ${route.path}`, op.operationId);
    } else {
      (webhooks[route.name] ??= {})[method] = opVal;
      origins.set(pointerOf(['webhooks', route.name, method]), { file: f.path, pointer: '', role: 'definition' });
      // E-07 fix: the webhook operationId is generated from the folder name too
      origins.set(pointerOf(['webhooks', route.name, method, 'operationId']), { file: f.path, pointer: '', role: 'generated' });
      operationAt.set(`webhook ${route.method.toUpperCase()} ${route.name}`, op.operationId);
    }
  }
  for (const [p, info] of Object.entries(pathInfo)) {
    if (!isPlainObject(info)) continue;
    const rewritten = rewrite(rootFile!, info) as Record<string, unknown>;
    paths[p] = { ...rewritten, ...(paths[p] ?? {}) };
    for (const k of Object.keys(info)) origins.set(pointerOf(['paths', p, k]), { file: rootPath, pointer: pointerOf(['x-aspec-paths', p, k]), role: 'definition' });
  }
  if (Object.keys(paths).length || !Object.keys(webhooks).length) doc.paths = paths;
  if (Object.keys(webhooks).length) doc.webhooks = webhooks;
  // E-07 fix: containers built by assembly have no source node of their own; mark them generated so a lookup never
  // points into a node that does not exist in openapi.yaml (their children carry their own origins)
  const gen = (segs: string[]) => origins.set(pointerOf(segs), { file: rootPath, pointer: '', role: 'generated' });
  gen(['paths']);
  for (const p of Object.keys(paths)) gen(['paths', p]);
  if (doc.webhooks) { gen(['webhooks']); for (const w of Object.keys(webhooks)) gen(['webhooks', w]); }

  // components
  const schemas: Record<string, unknown> = {};
  for (const [name, file] of [...componentFile].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const f = tree.file(file)!;
    if (f.value === undefined) continue;
    schemas[name] = rewrite(f, f.value);
    origins.set(pointerOf(['components', 'schemas', name]), { file, pointer: '', role: 'definition' });
  }
  const schemes: Record<string, unknown> = {};
  for (const [name, file] of [...tree.securitySchemes].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const f = tree.file(file)!;
    if (f.value === undefined) continue;
    schemes[name] = clone(f.value);
    origins.set(pointerOf(['components', 'securitySchemes', name]), { file, pointer: '', role: 'definition' });
  }
  if (Object.keys(schemas).length || Object.keys(schemes).length) {
    gen(['components']);
    if (Object.keys(schemas).length) gen(['components', 'schemas']);
    if (Object.keys(schemes).length) gen(['components', 'securitySchemes']);
    doc.components = { ...(Object.keys(schemas).length ? { schemas } : {}), ...(Object.keys(schemes).length ? { securitySchemes: schemes } : {}) };
  }
  const ordered = orderValue(doc, 'OpenAPI') as Record<string, unknown>;
  return { doc: ordered, origins, componentFile, fileComponent, operationAt };
}

/** Range of a JSON pointer inside a tree file (for mapping findings back to lines). */
export function rangeOfPointer(tree: Tree, file: RepoPath, pointer: string): Range | undefined {
  const f = tree.file(file);
  if (!f?.parsed) return undefined;
  let segs: string[];
  try { segs = parsePointer(pointer); } catch { return undefined; }
  for (let i = segs.length; i >= 0; i--) {
    const n = nodeAt(f.parsed.doc, segs.slice(0, i)) as { range?: [number, number, number] } | undefined;
    if (n?.range) {
      const r = f.parsed.rangeOf(n as never)!;
      // E-07 fix: a map entry's range starts at its key; the value node of a block collection starts at its first child
      const pair = i > 0 ? pairAt(f.parsed.doc, segs.slice(0, i)) : undefined;
      const k = f.parsed.rangeOf(pair?.pair.key as never);
      return k ? { ...r, startLine: k.startLine, startCol: k.startCol } : r;
    }
  }
  return undefined;
}
