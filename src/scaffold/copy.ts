/**
 * Copy a local schema and its operation-local closure into another operation (HLD §2.1, §2.7; DD §6.16 `--copy-from`,
 * IS-001 conditional fix). Copies are renamed with the target `<Op>` prefix, references between copies are rewritten,
 * each copy links to its group's origin (the source's origin when the source is a copy, otherwise the source) and the
 * origin gets the paired `copy` line.
 */
import { codePointCompare } from '../util/canon.ts';
import { encodeName } from '../layout/encode.ts';
import { pascal } from '../layout/naming.ts';
import { relativeLink } from '../layout/linkGraph.ts';
import { parseYaml } from '../yaml/parse.ts';
import { serializeDoc } from '../yaml/serialize.ts';
import { replaceRef } from '../yaml/edit.ts';
import { relativeRef } from '../graph/relocate.ts';
import { escapePointer } from '../util/canon.ts';
import type { RefGraph } from '../graph/graph.ts';
import type { LinkGraph } from '../layout/linkGraph.ts';
import type { Tree } from '../layout/tree.ts';
import type { RepoPath } from '../store/store.ts';
import type { PlannedChange } from '../compare/types.ts';
import type { FileEdit } from '../lint/registry.ts';

export interface CopyPlan {
  ok: boolean;
  reason?: string;
  edits: FileEdit[];
  planned: PlannedChange[];
  newNames: string[];
  /** source file → new file */
  renamed: Map<RepoPath, RepoPath>;
}

export function operationFolder(tree: Tree, operationId: string): RepoPath {
  return tree.operations.get(operationId)?.folder ?? tree.repo(`operations/${encodeName(operationId, 'operationId')}`);
}

/** Header patch path for adding a link line (apicli extension of RFC 6902 paths, see txn/astPatch.ts). */
export const LINKS_PATH = '/@links';
export function linkAddOp(kind: string, target: string) { return { op: 'add' as const, path: `${LINKS_PATH}/-`, value: { kind, target } }; }
export function linkRemoveOp(kind: string, target: string) { return { op: 'remove' as const, path: `${LINKS_PATH}/${escapePointer(`${kind} ${target}`)}` }; }

export function newCopyName(sourceName: string, sourceOp: string | undefined, targetOp: string): string {
  const tp = pascal(targetOp);
  if (sourceOp) {
    const sp = pascal(sourceOp);
    if (sourceName.startsWith(sp)) return tp + sourceName.slice(sp.length);
  }
  return tp + sourceName;
}

export function copyClosurePlan(tree: Tree, graph: RefGraph, links: LinkGraph, source: RepoPath, targetOp: string, extraTaken: Set<string> = new Set()): CopyPlan {
  const fail = (reason: string): CopyPlan => ({ ok: false, reason, edits: [], planned: [], newNames: [], renamed: new Map() });
  const src = tree.file(source);
  if (!src || !src.name || src.value === undefined) return fail('source is not a schema file');
  const srcOp = src.operationId;
  // closure within the source's operation (local schemas only; shared references stay shared)
  const closure: RepoPath[] = [];
  const stack = [source];
  const seen = new Set<RepoPath>();
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const tf = tree.file(f);
    if (!tf) continue;
    if (f !== source && (tf.kind !== 'local-schema' || tf.operationId !== srcOp)) continue;
    closure.push(f);
    for (const e of graph.out.get(f) ?? []) if (e.to && (e.kind === 'schema-ref' || e.kind === 'discriminator-mapping')) stack.push(e.to);
  }
  closure.sort(codePointCompare);
  const folder = operationFolder(tree, targetOp);
  const renamed = new Map<RepoPath, RepoPath>();
  const newNames: string[] = [];
  for (const f of closure) {
    const n = newCopyName(tree.file(f)!.name!, srcOp, targetOp);
    if (tree.schemas.has(n) || extraTaken.has(n)) return fail(`name ${n} is already used`);
    extraTaken.add(n);
    newNames.push(n);
    renamed.set(f, `${folder}/schemas/${encodeName(n, 'component')}.yaml`);
  }
  const edits: FileEdit[] = [];
  const planned: PlannedChange[] = [];
  const originAdds = new Map<RepoPath, { kind: string; target: string }[]>();
  for (const f of closure) {
    const tf = tree.file(f)!;
    const nf = renamed.get(f)!;
    const p = parseYaml(tf.text);
    for (const e of graph.out.get(f) ?? []) {
      if (!e.to || e.error || (e.kind !== 'schema-ref' && e.kind !== 'discriminator-mapping')) continue;
      const nr = relativeRef(nf, renamed.get(e.to) ?? e.to);
      if (nr !== e.raw) replaceRef(p.doc, e.path, nr);
    }
    const origin = links.groupOf.get(f) ?? f;
    const content = serializeDoc(p.doc, 'Schema', { comments: p.header.comments, links: [{ kind: 'copy-of', target: relativeLink(nf, origin) }] });
    edits.push({ kind: 'write', file: nf, content });
    originAdds.set(origin, [...(originAdds.get(origin) ?? []), { kind: 'copy', target: relativeLink(origin, nf) }]);
    const originName = tree.file(origin)?.name ?? tf.name!;
    planned.push({ type: 'copy', component: originName, copies: [{ operationId: targetOp, name: newCopyName(tf.name!, srcOp, targetOp), file: nf }] });
  }
  for (const [origin, adds] of [...originAdds].sort((a, b) => codePointCompare(a[0], b[0]))) {
    edits.push({ kind: 'patch', file: origin, ops: adds.map((a) => linkAddOp(a.kind, a.target)) });
  }
  return { ok: true, edits, planned, newNames, renamed };
}
