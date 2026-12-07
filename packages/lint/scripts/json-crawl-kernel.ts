// The json-crawl variant of the walk kernel (TR-04's conformance test and the walk floor's `json-crawl` engine): the
// published json-crawl 1.3.0's `syncCrawl` with `resolveRules` (the compiler), `prune`, one reused context and
// `follow` drives the engine's walker, so the same compiled program runs on json-crawl. A `$ref` to the document root
// (`#`) cannot be a json-crawl `follow` (it has no parent): such targets are not visited in this variant and are
// counted.
//
// The hook keeps the walker's path as the own kernel does: a node writes its key at its depth (`ctx.depth`, no path
// built), a followed target swaps in its written path and restores the old one in its exit hook. The node's state is
// handed on unchanged when the children's parent and scope are the node's own, and one response object is reused (the
// crawler reads it before the next hook call).

import { syncCrawl, type CrawlContext, type CrawlFollow, type CrawlHookResponse } from "json-crawl"
import type { Compiler, Frame, TreeRunInput, Walker, WalkKernel } from "../src/engine/tree/index.ts"
import { programFor, TreeRun } from "../src/engine/tree/index.ts"

type State = Compiler["root"]

interface CrawlState {
  readonly parent: Frame | null
  readonly scope: number
  readonly keep: boolean
  readonly site: Frame | null
}

type Context = CrawlContext<CrawlState, {}, State>
type Response = CrawlHookResponse<CrawlState, {}, State>

/** The one response object of a walk, its fields overwritten at every node. */
interface Reused {
  rules: State | undefined
  state: CrawlState | undefined
  done: boolean
  follow: CrawlFollow<CrawlState, {}, State> | undefined
  exitHook: (() => void) | undefined
}

/** Root targets json-crawl could not follow, over the process. */
export let rootFollowsSkipped = 0

const DONE: Response = { done: true }

/** The walker's cursor at the node of `ctx`; a followed target's exit hook restores the path it replaced. */
const setCursor = (walker: Walker, ctx: Context, state: CrawlState, response: Reused): void => {
  const depth = ctx.depth ?? 0
  if (state.site !== null) {
    const saved = walker.segs
    walker.segs = [...ctx.path]
    response.exitHook = () => void (walker.segs = saved)
  } else if (depth > 0) walker.segs[depth - 1] = ctx.key ?? ""
  walker.depth = depth
  walker.value = ctx.value
  walker.key = ctx.key
  walker.container = ctx.parent
  walker.parent = state.parent
  walker.scope = state.scope
  walker.keep = state.keep
}

const followOf = (walker: Walker): CrawlFollow<CrawlState, {}, State> | undefined => {
  const follow = walker.follow
  if (follow === null) return undefined
  if (follow.key === undefined) {
    rootFollowsSkipped++
    return undefined
  }
  const site = follow.site
  return {
    parent: follow.container as object,
    key: follow.key,
    path: follow.path,
    rules: follow.rules,
    state: { parent: site, scope: site.state, keep: true, site },
  }
}

const hookOf = (walker: Walker): ((ctx: Context) => Response) => {
  const response: Reused = { rules: undefined, state: undefined, done: false, follow: undefined, exitHook: undefined }
  return (ctx) => {
    const rules = ctx.rules
    if (rules === undefined) return DONE
    const state = ctx.state
    response.exitHook = undefined
    setCursor(walker, ctx, state, response)
    const descends = walker.enter(rules)
    if (state.site !== null) state.site.target = walker.entered
    response.done = !descends
    response.rules = descends ? walker.childRules : undefined
    const same = !state.keep && walker.childParent === state.parent && walker.childScope === state.scope
    response.state = !descends
      ? state
      : same
        ? state
        : { parent: walker.childParent, scope: walker.childScope, keep: false, site: null }
    response.follow = followOf(walker)
    return response as Response
  }
}

/** The json-crawl kernel. */
export const jsonCrawlKernel: WalkKernel = (walker, compiler, root) =>
  syncCrawl<CrawlState, State>(root, hookOf(walker), {
    state: { parent: null, scope: 0, keep: false, site: null },
    rules: compiler.root,
    resolveRules: (rules, key) => compiler.resolve(rules, key) ?? undefined,
    prune: true,
    reuseContext: true,
  })

/** Runs tree rules with json-crawl as the walk kernel. */
export const jsonCrawlWalk = (input: TreeRunInput & { tree: NonNullable<TreeRunInput["tree"]> }): void =>
  new TreeRun(input, programFor(input.rules, input.tree)).run(jsonCrawlKernel)
