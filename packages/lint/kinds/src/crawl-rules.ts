// A kind tree as a json-crawl rule tree with tool fields attached per position (design chapter 16 §16.9.2), for tools
// that crawl with json-crawl's own resolution, which merges an exact child with `"/*"`. Exact-wins is kept by function
// rules: `"/*"` resolves to nothing for a key that has an exact or prefix position, and a value-dependent position
// (`select`, `onArray`) is a function rule of its parent. json-crawl's rule context has no container, so a `select`
// that reads the container (AsyncAPI 2 payloads by `schemaFormat`) sees `undefined` there.

import { childPosition, prefixesOf, settlePosition } from "./position.ts"
import type { TreeNode, EngineTree } from "./internal-types.ts"

/** json-crawl's rule context of a function rule. */
export interface CrawlRulesContext {
  readonly key: string | number
  readonly path: readonly (string | number)[]
  readonly value: unknown
}

/** A json-crawl rule tree whose rule sets carry `R` and the position they stand for. */
export type CrawlRules<R extends object> = R & { readonly position: TreeNode } & {
  readonly [key: `/${string}`]: CrawlChild<R> | undefined
}

export type CrawlChild<R extends object> = CrawlRules<R> | ((ctx: CrawlRulesContext) => CrawlRules<R> | undefined)

type Fields<R extends object> = (position: TreeNode) => R

/** The path members of a rule set under construction. */
type Paths<R extends object> = { [key: `/${string}`]: CrawlChild<R> | undefined }

const isDynamic = (node: TreeNode): boolean => node.select !== undefined || node.onArray !== undefined

class Converter<R extends object> {
  readonly #fields: Fields<R>
  readonly #done = new Map<TreeNode, CrawlRules<R>>()

  constructor(fields: Fields<R>) {
    this.#fields = fields
  }

  rules(node: TreeNode): CrawlRules<R> {
    const done = this.#done.get(node)
    if (done !== undefined) return done
    const paths: Paths<R> = {}
    const out: CrawlRules<R> = Object.assign(paths, this.#fields(node), { position: node })
    this.#done.set(node, out)
    for (const key of Object.keys(node)) this.#member(paths, node, key)
    return out
  }

  /** The rule of a child position: static, or a function rule for a value-dependent one. */
  child(node: TreeNode | undefined): CrawlChild<R> | undefined {
    if (node === undefined) return undefined
    if (!isDynamic(node)) return this.rules(node)
    return ({ value }) => {
      const settled = settlePosition(node, value, undefined)
      return settled === undefined ? undefined : this.rules(settled)
    }
  }

  #member(out: Paths<R>, node: TreeNode, key: string): void {
    if (!key.startsWith("/") || key === "/**") return
    const name = key.slice(1)
    if (name === "*") out["/*"] = this.#any(node)
    else if (!name.endsWith("*")) out[`/${name}`] = this.child(childPosition(node, name))
  }

  /** `"/*"` without the keys an exact or prefix position takes. */
  #any(node: TreeNode): CrawlChild<R> | undefined {
    const any = this.child(node["/*"])
    if (any === undefined) return undefined
    const prefixes = prefixesOf(node)
    return (ctx) => {
      const key = ctx.key
      if (typeof key === "string" && (Object.hasOwn(node, `/${key}`) || prefixes.some((p) => key.startsWith(p))))
        return undefined
      return typeof any === "function" ? any(ctx) : any
    }
  }
}

/** The kind tree as a json-crawl rule tree with `fields(position)` attached to every position. */
export const toCrawlRules = <R extends object>(tree: EngineTree, fields: Fields<R>): CrawlRules<R> =>
  new Converter(fields).rules(tree.root)
