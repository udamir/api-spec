/**
 * Changed-file scope (AD §11.2): with `--changed-since` or `--staged` the whole tree is checked and the graph built in
 * full, and the report keeps the findings located in a changed file (primary or related location) or in a file that
 * references a changed file, directly or transitively. A finding without a file is always kept.
 */
import { closures, type RefGraph } from '../graph/index.ts';
import type { Tree } from '../layout/index.ts';
import type { Finding } from '../report/index.ts';

export interface ScopeInput {
  readonly tree: Tree;
  readonly graph: RefGraph;
  /** Repository paths changed since the base (added, modified, deleted or renamed on either side) */
  readonly changed: ReadonlySet<string>;
}

/** The findings inside the changed-file scope. */
export function inScope(findings: readonly Finding[], input: ScopeInput): readonly Finding[] {
  const reaches = closures(input.tree, input.graph);
  const touches = (file: string): boolean =>
    input.changed.has(file) || [...(reaches.get(file) ?? [])].some((target) => input.changed.has(target));
  return findings.filter((finding) => {
    const files = [finding.location, ...(finding.related ?? [])].flatMap((location) => location.file ?? []);
    return finding.location.file === undefined || files.some(touches);
  });
}
