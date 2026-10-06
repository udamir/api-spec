/**
 * Stamped API elements of a tree (EMD §13.1): an entity (entity file plus its views, fragments and examples; stamped
 * in the entity file), a shared file (`shared/enums|types|errors`, stamped in itself) and an operation (operation file
 * plus its own examples and, in the `folders` layout, its local files; stamped in the operation file). Other files
 * (folder-level `_schemas/` of the `paths` layout, the root) are not elements: their changes reach endpoints only.
 */
import { canonicalJson, codePointCompare } from '../util/canon.ts';
import { classifyModel, type Tree, type TreeFile } from '../layout/tree.ts';
import { rootIndexEnabled } from '../layout/rootIndex.ts';
import { buildGraph, type RefGraph } from '../graph/graph.ts';
import type { RepoPath } from '../store/store.ts';
import { maskValue, readRev, type RevBlock } from './rev.ts';

export type ElementKind = 'entity' | 'shared' | 'operation';

export interface ElementInfo {
  /** `entity:CoreSymbol`, `shared:shared/enums/X.yaml`, `operation:getApiV1CoreSymbol` */
  id: string;
  kind: ElementKind;
  name: string;
  /** file that carries the stamp (undefined for an entity whose entity file is missing) */
  stampFile?: RepoPath;
  files: RepoPath[];
  /** canonical JSON of the masked values of every member file, in path order */
  digest: string;
  block?: RevBlock;
  operationId?: string;
}

export interface TreeElements {
  elements: Map<string, ElementInfo>;
  /** repo path → element id */
  elementOf: Map<RepoPath, string>;
  /** files that belong to no element (root, folder-level local schemas), repo path → masked digest */
  others: Map<RepoPath, string>;
}

const memo = new WeakMap<Tree, TreeElements>();
const graphs = new WeakMap<Tree, RefGraph>();

export function graphOf(tree: Tree): RefGraph {
  let g = graphs.get(tree);
  if (!g) graphs.set(tree, (g = buildGraph(tree)));
  return g;
}

/** Element id of a tree file, or undefined for non-element files. */
export function elementIdOf(tree: Tree, f: TreeFile): string | undefined {
  switch (f.kind) {
    case 'entity': case 'entity-view': case 'entity-fragment': case 'entity-examples': {
      const e = classifyModel(f.rel).entity;
      return e ? `entity:${e}` : undefined;
    }
    case 'shared-enum': case 'shared-type': case 'shared-error': return `shared:${f.rel}`;
    case 'operation': return f.operationId ? `operation:${f.operationId}` : undefined;
    case 'operation-examples': return f.name ? `operation:${f.name}` : undefined;
    case 'local-schema': case 'local-example':
      // folders layout: the holder is the operation; paths layout: a resource folder shared by several operations
      return tree.manifest.layout.style !== 'paths' && f.holder ? `operation:${f.holder}` : undefined;
    default: return undefined;
  }
}

export function elementsOf(tree: Tree): TreeElements {
  const m = memo.get(tree);
  if (m) return m;
  const rootIndex = rootIndexEnabled(tree.manifest.layout);
  const members = new Map<string, TreeFile[]>();
  const others = new Map<RepoPath, string>();
  const elementOf = new Map<RepoPath, string>();
  for (const f of [...tree.files.values()].sort((a, b) => codePointCompare(a.path, b.path))) {
    if (f.kind === 'manifest' || f.kind === 'template-file' || f.kind === 'sync-record' || f.kind === 'unknown') continue;
    const id = elementIdOf(tree, f);
    if (!id) { others.set(f.path, canonicalJson(maskValue(f.kind, f.value, rootIndex) ?? null)); continue; }
    elementOf.set(f.path, id);
    let l = members.get(id);
    if (!l) members.set(id, (l = []));
    l.push(f);
  }
  const elements = new Map<string, ElementInfo>();
  for (const [id, fs] of [...members].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const kind = id.slice(0, id.indexOf(':')) as ElementKind;
    const name = id.slice(id.indexOf(':') + 1);
    const stamp = fs.find((f) => (kind === 'entity' ? f.kind === 'entity' : kind === 'operation' ? f.kind === 'operation' : true));
    const digest = canonicalJson(fs.map((f) => [f.path, maskValue(f.kind, f.value, rootIndex) ?? null]));
    const block = stamp ? readRev(stamp.value) : undefined;
    elements.set(id, {
      id, kind, name, files: fs.map((f) => f.path), digest,
      ...(stamp ? { stampFile: stamp.path } : {}), ...(block ? { block } : {}), ...(kind === 'operation' ? { operationId: name } : {}),
    });
  }
  const out = { elements, elementOf, others };
  memo.set(tree, out);
  return out;
}

/** Entities an operation resolves through (every entity file, view or fragment reachable from the operation file). */
export function entitiesReached(tree: Tree, opFile: RepoPath): string[] {
  const g = graphOf(tree);
  const out = new Set<string>();
  for (const p of g.closure([opFile])) {
    const f = tree.file(p);
    if (!f || (f.kind !== 'entity' && f.kind !== 'entity-view' && f.kind !== 'entity-fragment')) continue;
    const e = classifyModel(f.rel).entity;
    if (e) out.add(e);
  }
  return [...out].sort(codePointCompare);
}

/** Expected `uses` of an operation: the revision of every reached entity that has one. */
export function expectedUses(tree: Tree, opFile: RepoPath, revisionOf: (entity: string) => number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of entitiesReached(tree, opFile)) { const r = revisionOf(e); if (r > 0) out[e] = r; }
  return out;
}

/** True when the tree uses the entity model (any entity file) or carries revision stamps. */
export function isEntityTree(tree: Tree): boolean {
  for (const f of tree.files.values()) if (f.kind === 'entity' || f.kind === 'entity-view') return true;
  return false;
}
