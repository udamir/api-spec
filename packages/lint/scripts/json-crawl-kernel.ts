// The json-crawl 1.3 variant of the walk kernel (TR-04's conformance test): json-crawl's `syncCrawl` with
// `resolveRules` (the compiler), one reused context and `follow` drives the engine's walker, so the same compiled
// program runs on json-crawl. A `$ref` to the document root (`#`) cannot be a json-crawl `follow` (it has no parent):
// such targets are not visited in this variant and are counted.

import type { Frame, TreeRunInput, Walker, WalkKernel } from "@aspec/lint-engine/tree"
import { programFor, TreeRun } from "@aspec/lint-engine/tree"

interface CrawlState {
  readonly parent: Frame | null
  readonly scope: number
  readonly keep: boolean
  readonly site: Frame | null
}

interface CrawlContext {
  readonly value: unknown
  readonly key: string | number | undefined
  readonly path: readonly (string | number)[]
  readonly parent?: unknown
  readonly state: CrawlState
  readonly rules?: unknown
}

type SyncCrawl = (data: unknown, hook: (ctx: CrawlContext) => unknown, params: object) => void

/** Root targets json-crawl could not follow, over the process. */
export let rootFollowsSkipped = 0

const DONE = { done: true }

const hookOf =
  (walker: Walker) =>
  (ctx: CrawlContext): unknown => {
    const rules = ctx.rules
    if (rules === undefined) return DONE
    const state = ctx.state
    walker.segs = [...ctx.path]
    walker.depth = ctx.path.length
    walker.value = ctx.value
    walker.key = ctx.key
    walker.container = ctx.parent
    walker.parent = state.parent
    walker.scope = state.scope
    walker.keep = state.keep
    const descends = walker.enter(rules as Parameters<Walker["enter"]>[0])
    if (state.site !== null) state.site.target = walker.entered
    const response: Record<string, unknown> = descends
      ? {
          rules: walker.childRules,
          state: { parent: walker.childParent, scope: walker.childScope, keep: false, site: null },
        }
      : { done: true }
    const follow = walker.follow
    if (follow !== null && follow.key === undefined) rootFollowsSkipped++
    else if (follow !== null) {
      const site = follow.site
      response["follow"] = {
        parent: follow.container,
        key: follow.key,
        path: [...follow.path],
        rules: follow.rules,
        state: { parent: site, scope: site.state, keep: true, site },
      }
    }
    return response
  }

/** Runs tree rules with json-crawl as the walk kernel. */
export const jsonCrawlWalk = async (
  input: TreeRunInput & { tree: NonNullable<TreeRunInput["tree"]> },
  url: string,
): Promise<void> => {
  const { syncCrawl } = (await import(url)) as { syncCrawl: SyncCrawl }
  const kernel: WalkKernel = (walker, compiler, root) =>
    syncCrawl(root, hookOf(walker), {
      state: { parent: null, scope: 0, keep: false, site: null },
      rules: compiler.root,
      resolveRules: (rules: Parameters<typeof compiler.resolve>[0], key: string | number) =>
        compiler.resolve(rules, key) ?? undefined,
      reuseContext: true,
    })
  new TreeRun(input, programFor(input.rules, input.tree)).run(kernel)
}
