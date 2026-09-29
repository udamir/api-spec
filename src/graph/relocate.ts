/**
 * Relocation map and reference rebasing (DD §6.5.4). Added by Track C (new file; foundation files unchanged).
 *
 * Given old path → new path for moved files (and optional operation / security-scheme renames), compute the new bytes
 * of every file whose references, discriminator mappings, link operationIds, security requirement keys or
 * related-schema link lines change, plus the moved files themselves. Edits go through the comment-preserving AST
 * and the canonical serializer; files that only move keep their bytes.
 */
import { codePointCompare } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { parseYaml } from '../yaml/parse.ts';
import { serializeDoc } from '../yaml/serialize.ts';
import { renameKey, replaceRef, setAt } from '../yaml/edit.ts';
import { relativeLink, resolveLink } from '../layout/linkGraph.ts';
import type { Tree } from '../layout/tree.ts';
import type { RepoPath } from '../store/store.ts';
import type { RefGraph } from './graph.ts';

export interface RelocationOptions {
  /** operationId renames (links.*.operationId) */
  operations?: Map<string, string>;
  /** security scheme renames (security requirement keys) */
  schemes?: Map<string, string>;
}

export interface RelocationResult {
  /** new path → new content */
  writes: Map<RepoPath, string>;
  /** old paths removed */
  deletes: RepoPath[];
  /** files whose content changed (not only moved) */
  rewritten: RepoPath[];
}

export const relativeRef = relativeLink;

export function relocate(tree: Tree, graph: RefGraph, map: Map<RepoPath, RepoPath>, opts: RelocationOptions = {}): RelocationResult {
  const writes = new Map<RepoPath, string>();
  const deletes: RepoPath[] = [];
  const rewritten: RepoPath[] = [];
  const dest = (p: RepoPath) => map.get(p) ?? p;
  for (const f of [...tree.files.values()].sort((a, b) => codePointCompare(a.path, b.path))) {
    const moved = map.has(f.path);
    const newPath = dest(f.path);
    type Edit = (doc: ReturnType<typeof parseYaml>['doc']) => void;
    const edits: Edit[] = [];
    for (const e of graph.out.get(f.path) ?? []) {
      if (e.kind === 'link-operation') {
        const nn = e.name ? opts.operations?.get(e.name) : undefined;
        if (nn) edits.push((d) => setAt(d, e.path, nn));
        continue;
      }
      if (e.kind === 'security-requirement') {
        const nn = e.name ? opts.schemes?.get(e.name) : undefined;
        if (nn) edits.push((d) => renameKey(d, e.path.slice(0, -1), e.name!, nn));
        continue;
      }
      if (!e.to || e.error) continue;
      if (!moved && !map.has(e.to)) continue;
      const nr = relativeRef(newPath, dest(e.to));
      if (nr !== e.raw) edits.push((d) => replaceRef(d, e.path, nr));
    }
    let header = f.header ?? f.parsed?.header;
    let headerChanged = false;
    if (header && header.links.length) {
      const links = header.links.map((l) => {
        const t = resolveLink(f.path, l.target);
        if (!moved && !map.has(t)) return { kind: l.kind, target: l.target };
        const nt = relativeLink(newPath, dest(t));
        if (nt !== l.target) headerChanged = true;
        return { kind: l.kind, target: nt };
      });
      if (headerChanged) header = { ...header, links: links.map((l, i) => ({ ...header!.links[i]!, ...l })) };
    }
    if (!edits.length && !headerChanged) {
      if (moved) { writes.set(newPath, f.text); deletes.push(f.path); }
      continue;
    }
    const p = parseYaml(f.text);
    for (const ed of edits) ed(p.doc);
    const h = header ?? p.header;
    const content = serializeDoc(p.doc, rootContextForKind(f.kind), { comments: h.comments, links: h.links.map((l) => ({ kind: l.kind, target: l.target })), malformed: h.malformed });
    writes.set(newPath, content);
    rewritten.push(newPath);
    if (moved) deletes.push(f.path);
  }
  return { writes, deletes, rewritten };
}
