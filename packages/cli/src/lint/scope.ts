/**
 * Changed-file scope (AD §11.2): with `--changed-since` or `--staged` the whole tree is checked and the graph built in
 * full, and the report keeps the findings located in a changed file (primary or related location) or in a file that
 * references a changed file, directly or transitively. A finding without a file is always kept. A deleted file is not
 * in the graph: a file whose reference names a changed path that is missing (a dangling reference) counts as changed,
 * so it and the files reaching it stay in scope.
 */
import { closures, type RefGraph } from '../graph/index.ts';
import type { Tree } from '../layout/index.ts';
import type { Finding } from '../report/index.ts';
import { resolveReference } from '../revision/index.ts';

export interface ScopeInput {
  readonly tree: Tree;
  readonly graph: RefGraph;
  /** Repository paths changed since the base (added, modified, deleted or renamed on either side) */
  readonly changed: ReadonlySet<string>;
}

/** The findings inside the changed-file scope. */
export function inScope(findings: readonly Finding[], input: ScopeInput): readonly Finding[] {
  const reaches = closures(input.tree, input.graph);
  const changed = new Set([...input.changed, ...danglingToChanged(input)]);
  const touches = (file: string): boolean =>
    changed.has(file) || [...(reaches.get(file) ?? [])].some((target) => changed.has(target));
  return findings.filter((finding) => {
    const files = [finding.location, ...(finding.related ?? [])].flatMap((location) => location.file ?? []);
    return finding.location.file === undefined || files.some(touches);
  });
}

/** Files with a reference to a changed path that is not in the tree (a deleted file). */
function danglingToChanged(input: ScopeInput): string[] {
  return input.graph.edges.flatMap((edge) => {
    if (edge.problem !== 'missing-file') return [];
    const resolved = resolveReference(edge.from, edge.ref);
    return resolved.ok && input.changed.has(resolved.file) ? [edge.from] : [];
  });
}
