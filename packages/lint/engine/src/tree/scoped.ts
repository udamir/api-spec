// Scoped collectors (design chapter 16 §16.4.5): a rule with `scope` keeps one state per owner node (a node of that
// kind or label: a workflow, an operation), created by the rule's `create` on first use; a visit sees the state of
// the nearest owner at or above the visited node (one state for the nodes outside every owner), and `finalize` runs
// once per state after the walk, in the order the states were created.

import type { Options, ParentView } from "@api-spec/lint-core"
import type { View } from "./view.ts"

/** What a scoped state is created with. */
export interface ScopedRule {
  readonly scope: string
  create?(options: Options): unknown
}

export class Scoped {
  readonly #rule: ScopedRule
  readonly #options: Options
  readonly #states = new Map<ParentView | null, unknown>()
  /** The owner `finalize` runs for (set while it runs), else undefined. */
  #finalizing: { owner: ParentView | null } | undefined = undefined

  constructor(rule: ScopedRule, options: Options) {
    this.#rule = rule
    this.#options = options
  }

  /** The owner of the visited node: itself when it is of the scope's kind, else the nearest such node above. */
  #owner(view: View, walking: boolean): ParentView | null {
    if (this.#finalizing !== undefined) return this.#finalizing.owner
    if (!walking) return null
    const frame = view.frame
    if (frame !== null && frame.is(this.#rule.scope)) return frame
    return view.parent(this.#rule.scope) ?? null
  }

  get(view: View, walking: boolean): unknown {
    const owner = this.#owner(view, walking)
    if (this.#states.has(owner)) return this.#states.get(owner)
    const state = this.#rule.create?.(this.#options)
    this.#states.set(owner, state)
    return state
  }

  set(view: View, walking: boolean, state: unknown): void {
    this.#states.set(this.#owner(view, walking), state)
  }

  /** Runs `finalize` once per state, in the order the states were created. */
  finalizeEach(finalize: () => void): void {
    try {
      for (const owner of this.#states.keys()) {
        this.#finalizing = { owner }
        finalize()
      }
    } finally {
      this.#finalizing = undefined
    }
  }
}
