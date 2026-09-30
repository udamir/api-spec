import { isExamplesFileKind } from '../layout/kinds.ts';
import { codePointCompare, getAt, isPlainObject, parsePointer, pointerOf } from '../util/canon.ts';
import { classifyStatus, rootContextForKind, walkWithContext } from '../oas/context.ts';
import { BoundaryError, resolveRelative, type RepoPath } from '../store/store.ts';
import type { Tree } from '../layout/tree.ts';
import { stripRootIndex } from '../layout/rootIndex.ts';

/** Typed reference graph (DD §5.5, §6.5). */
export type EdgeKind = 'schema-ref' | 'discriminator-mapping' | 'example-ref' | 'example-binding' | 'security-requirement' | 'link-operation' | 'other-ref';

export type UseClass = 'request' | 'parameter' | 'success' | 'error' | 'callback-request' | 'callback-success' | 'callback-error';

export interface UseContext {
  operationId?: string;
  direction: 'request' | 'response' | 'parameter' | 'header' | 'callback' | 'none';
  status?: string;
  statusClass?: 'success' | 'error';
  mediaType?: string;
  inCallback?: boolean;
}

export interface Edge {
  kind: EdgeKind;
  from: RepoPath;
  pointer: string;
  path: (string | number)[];
  raw: string;
  to?: RepoPath;
  /** name target for security requirements and link operationIds */
  name?: string;
  context: UseContext;
  error?: 'fragment' | 'boundary' | 'missing' | 'absolute';
  /** JSON Pointer into the target (only for references into an operation examples file, HLD 1.10) */
  fragment?: string;
}

export class RefGraph {
  edges: Edge[] = [];
  out = new Map<RepoPath, Edge[]>();
  inbound = new Map<RepoPath, Edge[]>();
  add(e: Edge): void {
    this.edges.push(e);
    this.out.set(e.from, [...(this.out.get(e.from) ?? []), e]);
    if (e.to) this.inbound.set(e.to, [...(this.inbound.get(e.to) ?? []), e]);
  }
  targets(file: RepoPath, kinds?: Set<EdgeKind>): RepoPath[] {
    return (this.out.get(file) ?? []).filter((e) => e.to && (!kinds || kinds.has(e.kind))).map((e) => e.to!);
  }
  closure(from: RepoPath[], kinds?: Set<EdgeKind>): Set<RepoPath> {
    const seen = new Set<RepoPath>();
    const stack = [...from];
    while (stack.length) {
      const f = stack.pop()!;
      if (seen.has(f)) continue;
      seen.add(f);
      for (const t of this.targets(f, kinds)) if (!seen.has(t)) stack.push(t);
    }
    return seen;
  }
}

/** Resolve a reference string of a tree file; the tree allows only whole-file relative references (TR-006). */
export function resolveTreeRef(tree: Tree, from: RepoPath, raw: string): { to?: RepoPath; error?: Edge['error']; fragment?: string } {
  if (raw.includes('#')) {
    // the one allowed fragment form: a pointer into an operation examples file (paths layout, HLD 1.10)
    const i = raw.indexOf('#');
    const file = raw.slice(0, i);
    const frag = raw.slice(i + 1);
    if (!file || !frag.startsWith('/')) return { error: 'fragment' };
    const r = resolveTreeRef(tree, from, file);
    const f = r.to ? tree.file(r.to) : undefined;
    if (!f || !isExamplesFileKind(f.kind)) return { error: 'fragment' };
    let target: unknown;
    try { target = getAt(f.value, parsePointer(frag)); } catch { target = undefined; }
    return target === undefined ? { to: r.to, error: 'missing', fragment: frag } : { to: r.to, fragment: frag };
  }
  if (raw.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return { error: 'absolute' };
  try {
    const to = resolveRelative(from, raw, tree.root);
    return tree.file(to) ? { to } : { to, error: 'missing' };
  } catch (e) {
    if (e instanceof BoundaryError) return { error: 'boundary' };
    throw e;
  }
}

export function buildGraph(tree: Tree): RefGraph {
  const g = new RefGraph();
  const files = [...tree.files.values()].filter((f) => f.value !== undefined).sort((a, b) => codePointCompare(a.path, b.path));
  for (const f of files) {
    const rootCtx = rootContextForKind(f.kind);
    if (rootCtx === 'Opaque') continue;
    const opStatuses = f.kind === 'operation' && isPlainObject(f.value) && isPlainObject(f.value.responses) ? classifyStatus(Object.keys(f.value.responses)) : undefined;
    // the root index (decision 55) is derived from the route extensions; its $refs are not references of the tree
    walkWithContext(f.kind === 'root' ? stripRootIndex(f.value) : f.value, rootCtx, (node, ctx, path) => {
      const context = useContextOf(f.operationId, path, opStatuses, f.value);
      if (isPlainObject(node)) {
        if (typeof node.$ref === 'string') {
          const kind: EdgeKind = ctx === 'Schema' ? 'schema-ref' : isExampleRefPath(path) ? 'example-ref' : 'other-ref';
          let r = resolveTreeRef(tree, f.path, node.$ref);
          // a fragment is allowed only for an Example Object reference into an operation examples file (HLD 1.10)
          if (r.fragment !== undefined && kind !== 'example-ref') r = { error: 'fragment' };
          g.add({ kind, from: f.path, pointer: pointerOf([...path, '$ref']), path: [...path, '$ref'], raw: node.$ref, ...(r.to ? { to: r.error === 'missing' ? undefined : r.to } : {}), ...(r.error ? { error: r.error } : {}), ...(r.fragment !== undefined ? { fragment: r.fragment } : {}), context } as Edge);
        }
        if (ctx === 'Discriminator' && isPlainObject(node.mapping)) {
          for (const [k, v] of Object.entries(node.mapping)) {
            if (typeof v !== 'string') continue;
            const r = resolveTreeRef(tree, f.path, v);
            g.add({ kind: 'discriminator-mapping', from: f.path, pointer: pointerOf([...path, 'mapping', k]), path: [...path, 'mapping', k], raw: v, ...(r.error === 'missing' || !r.to ? {} : { to: r.to }), ...(r.error ? { error: r.error } : {}), context });
          }
        }
        if (ctx === 'Schema' && Array.isArray(node['x-aspec-examples'])) {
          (node['x-aspec-examples'] as unknown[]).forEach((v, i) => {
            if (typeof v !== 'string') return;
            const r = resolveTreeRef(tree, f.path, v);
            g.add({ kind: 'example-binding', from: f.path, pointer: pointerOf([...path, 'x-aspec-examples', i]), path: [...path, 'x-aspec-examples', i], raw: v, ...(r.error === 'missing' || !r.to ? {} : { to: r.to }), ...(r.error ? { error: r.error } : {}), context });
          });
        }
        if (ctx === 'Link' && typeof node.operationId === 'string') {
          const op = tree.operations.get(node.operationId);
          g.add({ kind: 'link-operation', from: f.path, pointer: pointerOf([...path, 'operationId']), path: [...path, 'operationId'], raw: node.operationId, name: node.operationId, ...(op?.file ? { to: op.file } : {}), context });
        }
        if (ctx === 'SecurityRequirement') {
          for (const name of Object.keys(node)) {
            const to = tree.securitySchemes.get(name);
            g.add({ kind: 'security-requirement', from: f.path, pointer: pointerOf([...path, name]), path: [...path, name], raw: name, name, ...(to ? { to } : {}), context });
          }
        }
      }
      return undefined;
    });
  }
  return g;
}

function isExampleRefPath(path: (string | number)[]): boolean {
  return path.length >= 2 && path[path.length - 2] === 'examples';
}

/** Use context of a node position inside an operation file (DD §6.5.3). */
export function useContextOf(operationId: string | undefined, path: (string | number)[], statuses: Map<string, 'success' | 'error'> | undefined, opValue: unknown): UseContext {
  if (!operationId || !statuses && !path.includes('parameters') && !path.includes('requestBody')) return { direction: 'none', ...(operationId ? { operationId } : {}) };
  const inCallback = path[0] === 'callbacks';
  let segs = path;
  let st = statuses;
  if (inCallback) {
    // callbacks/<name>/<expr>/<method>/...
    segs = path.slice(4);
    const cbOp = (opValue as Record<string, Record<string, Record<string, Record<string, unknown>>>>)?.callbacks?.[String(path[1])]?.[String(path[2])]?.[String(path[3])];
    st = isPlainObject(cbOp) && isPlainObject(cbOp.responses) ? classifyStatus(Object.keys(cbOp.responses)) : undefined;
  }
  const base = { operationId, ...(inCallback ? { inCallback } : {}) };
  if (segs[0] === 'requestBody') return { ...base, direction: 'request', ...(segs[2] ? { mediaType: String(segs[2]) } : {}) };
  if (segs[0] === 'parameters') return { ...base, direction: 'parameter' };
  if (segs[0] === 'responses' && segs[1] !== undefined) {
    const status = String(segs[1]);
    const sc = st?.get(status);
    return { ...base, direction: segs[2] === 'headers' ? 'header' : 'response', status, ...(sc ? { statusClass: sc } : {}), ...(segs[2] === 'content' && segs[3] ? { mediaType: String(segs[3]) } : {}) };
  }
  return { ...base, direction: 'none' };
}

export function useClassOf(c: UseContext): UseClass | undefined {
  const pre = c.inCallback ? 'callback-' : '';
  if (c.direction === 'request') return (pre + 'request') as UseClass;
  if (c.direction === 'parameter') return c.inCallback ? 'callback-request' : 'parameter';
  if (c.direction === 'response' || c.direction === 'header') return (pre + (c.statusClass ?? 'success')) as UseClass;
  return undefined;
}

/** Strongly connected components (Tarjan), deterministic order. */
export function sccs(nodes: RepoPath[], succ: (n: RepoPath) => RepoPath[]): RepoPath[][] {
  let index = 0;
  const idx = new Map<RepoPath, number>();
  const low = new Map<RepoPath, number>();
  const on = new Set<RepoPath>();
  const stack: RepoPath[] = [];
  const out: RepoPath[][] = [];
  const strong = (v: RepoPath) => {
    // iterative Tarjan
    const work: { v: RepoPath; i: number; ss: RepoPath[] }[] = [{ v, i: 0, ss: succ(v) }];
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    while (work.length) {
      const top = work[work.length - 1]!;
      if (top.i < top.ss.length) {
        const w = top.ss[top.i++]!;
        if (!idx.has(w)) {
          idx.set(w, index); low.set(w, index); index++; stack.push(w); on.add(w);
          work.push({ v: w, i: 0, ss: succ(w) });
        } else if (on.has(w)) low.set(top.v, Math.min(low.get(top.v)!, idx.get(w)!));
      } else {
        work.pop();
        if (work.length) { const p = work[work.length - 1]!; low.set(p.v, Math.min(low.get(p.v)!, low.get(top.v)!)); }
        if (low.get(top.v) === idx.get(top.v)) {
          const comp: RepoPath[] = [];
          let w: RepoPath;
          do { w = stack.pop()!; on.delete(w); comp.push(w); } while (w !== top.v);
          out.push(comp.sort(codePointCompare));
        }
      }
    }
  };
  for (const n of [...nodes].sort(codePointCompare)) if (!idx.has(n)) strong(n);
  return out;
}

/** Use-context reachability: for every schema file, the set of (operationId, UseClass) through which it is reached. */
export function reach(tree: Tree, g: RefGraph): Map<RepoPath, Set<string>> {
  const res = new Map<RepoPath, Set<string>>();
  const add = (file: RepoPath, key: string) => {
    let s = res.get(file);
    if (!s) res.set(file, (s = new Set()));
    if (s.has(key)) return false;
    s.add(key);
    return true;
  };
  const schemaKinds = new Set<EdgeKind>(['schema-ref', 'discriminator-mapping']);
  const queue: [RepoPath, string][] = [];
  for (const e of g.edges) {
    if (!e.to || !schemaKinds.has(e.kind)) continue;
    const from = tree.file(e.from);
    if (from?.kind !== 'operation') continue;
    const uc = useClassOf(e.context);
    if (!uc) continue;
    const key = `${e.context.operationId}:${uc}`;
    if (add(e.to, key)) queue.push([e.to, key]);
  }
  while (queue.length) {
    const [f, key] = queue.pop()!;
    for (const t of g.targets(f, schemaKinds)) if (add(t, key)) queue.push([t, key]);
  }
  return res;
}
