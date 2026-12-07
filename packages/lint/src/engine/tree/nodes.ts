// The model's index of a document from a walk (stage T1): `NativeRuleContext.nodes(kind)` of the v1 rules that run on
// the tree engine through the adapter. One walk of the document's kind tree with a probe of every kind collects the
// frames, the model's nodes (one per (value, kind, scope), `ModelNode`s), in walk order, which is the model's crawl order
// (`check-walk`), and indexes them by format kind and label as the model does. Built on the first request, complete at
// any time of the run, and far cheaper than building the model (no node store, no second crawl).

import { defineRule, type ModelNode, type TreeRule } from "../../core/index.ts"
import type { EngineTree } from "../../kinds/index.ts"
import type { Frame } from "./frame.ts"
import { treeRule } from "./rules.ts"
import { View } from "./view.ts"

/** What the walk runs on: the run's data, tree and label options. */
export interface IndexInput {
  readonly root: unknown
  readonly tree: EngineTree | undefined
  readonly tagServices: boolean
  readonly summaryFallback: boolean
}

/** Runs a list of tree rules on the input's tree and returns the first rule's state (`run.ts`). */
export type ProbeRun = (rules: readonly TreeRule[], input: IndexInput & { readonly tree: EngineTree }) => unknown

const probes = new WeakMap<EngineTree, readonly TreeRule[]>()

/** The probe of every kind of a tree: it collects the frame of each visit (once per tree object). */
const probeOf = (tree: EngineTree): readonly TreeRule[] => {
  let rules = probes.get(tree)
  if (rules === undefined) {
    const probe = defineRule<Frame[]>({
      id: "kind-index",
      severity: "hint",
      kinds: [...tree.kinds.keys()],
      once: false,
      create: () => [],
      visit: (node, ctx) => {
        // a kind visitor runs at kind nodes only: the view always has the frame
        /* v8 ignore next */
        if (node instanceof View && node.frame !== null) ctx.state.push(node.frame)
      },
    })
    rules = [treeRule(probe)]
    probes.set(tree, rules)
  }
  return rules
}

const NO_NODES: readonly ModelNode[] = []

const add = (index: Map<string, ModelNode[]>, name: string, frame: Frame): void => {
  const list = index.get(name)
  if (list === undefined) index.set(name, [frame])
  else list.push(frame)
}

const isFrames = (state: unknown): state is readonly Frame[] => Array.isArray(state)

/** The nodes of a document by kind or label, from one walk (`run` walks it; built on the first call). */
export const kindIndex = (input: IndexInput, run: ProbeRun): ((kind: string) => readonly ModelNode[]) => {
  let index: Map<string, ModelNode[]> | undefined
  return (kind) => {
    if (index === undefined) {
      index = new Map<string, ModelNode[]>()
      const tree = input.tree
      const state = tree === undefined ? undefined : run(probeOf(tree), { ...input, tree })
      for (const frame of isFrames(state) ? state : []) {
        add(index, frame.kind, frame)
        for (const label of frame.labels) add(index, label, frame)
      }
    }
    return index.get(kind) ?? NO_NODES
  }
}
