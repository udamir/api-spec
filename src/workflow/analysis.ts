/**
 * Change context for the CC rules (EMD §13.7). `aspec check` runs the CC rules only when a change context is attached
 * to the tree (`--target`, or the merge base with the default branch); without one, only the rules that need no
 * baseline run (CC-005, CC-008, CC-009, CC-010 record checks, CC-014). Trees without entities never get CC findings
 * from the local rules either, so v1.8 trees are unaffected.
 */
import type { Tree } from '../layout/tree.ts';
import type { Prim } from '../change/state.ts';
import { changeConfig, type ChangeConfig } from './config.ts';
import type { TicketResult } from './ticket.ts';
import { computeChangeSet, type ChangeSet } from './changeset.ts';
import { classifyEndpoints, type EndpointClass } from './endpoints.ts';
import { elementsOf, type TreeElements } from './elements.ts';

export interface ChangeContext {
  /** merge base B of the branch and the target */
  base: Tree;
  /** target tip T (default: the base) */
  target?: Tree;
  ticket: TicketResult;
  config?: Partial<ChangeConfig>;
  /** a delta to verify for exactness (CC-013); default: the delta computed from B to HEAD */
  delta?: Prim[];
  baseSha?: string;
  targetSha?: string;
}

export interface ChangeAnalysis {
  head: Tree;
  base: Tree;
  target: Tree;
  cfg: ChangeConfig;
  ctx: ChangeContext;
  /** what the branch changed: B → HEAD */
  branch: ChangeSet;
  /** what the target changed since the merge base: B → T (empty when T is B) */
  targetMoves?: ChangeSet;
  /** per-endpoint classification of the branch's changes (B → HEAD) */
  classes: Map<string, EndpointClass>;
  el: { base: TreeElements; target: TreeElements; head: TreeElements };
}

const contexts = new WeakMap<Tree, ChangeContext>();
const analyses = new WeakMap<Tree, Promise<ChangeAnalysis>>();

export function attachChange(tree: Tree, ctx: ChangeContext): Tree {
  contexts.set(tree, ctx);
  analyses.delete(tree);
  return tree;
}

export function changeContextOf(tree: Tree): ChangeContext | undefined {
  return contexts.get(tree);
}

export function analyzeChange(head: Tree): Promise<ChangeAnalysis> | undefined {
  const ctx = contexts.get(head);
  if (!ctx) return undefined;
  let p = analyses.get(head);
  if (!p) {
    p = (async () => {
      const cfg = changeConfig(ctx.config);
      const target = ctx.target ?? ctx.base;
      const branch = await computeChangeSet(ctx.base, head, { stampEndpoints: cfg.stampEndpoints });
      const targetMoves = target !== ctx.base ? await computeChangeSet(ctx.base, target, { stampEndpoints: cfg.stampEndpoints }) : undefined;
      const classes = await classifyEndpoints(ctx.base, head);
      return {
        head, base: ctx.base, target, cfg, ctx, branch, ...(targetMoves ? { targetMoves } : {}), classes,
        el: { base: elementsOf(ctx.base), target: elementsOf(target), head: elementsOf(head) },
      };
    })();
    analyses.set(head, p);
  }
  return p;
}
