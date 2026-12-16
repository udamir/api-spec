// References of a bundled document: every `$ref` site with the path its local target names, and how often the
// members of component containers (`components/schemas`, `definitions`, …) are referenced. Bundling rewrites
// references to other files into local ones, so the local references of the bundle are all its references.

import { syncCrawl } from "json-crawl"
import { fromPointer, getPath, isPathPrefix, isPlainObject, type JsonPath } from "../../../core/index.ts"

/** One `$ref` of the document. */
export interface ReferenceSite {
  /** Where the object holding the `$ref` is. */
  readonly path: JsonPath
  /** The `$ref` as written. */
  readonly ref: string
  /** The path a local `$ref` (`#/…`) names, whether or not it exists; undefined for any other reference. */
  readonly target: JsonPath | undefined
}

/** The response that stops the descent below a value visited before. */
const DONE = { done: true } as const

/**
 * Every object with a string `$ref` member, in document order (a value reached twice is visited once). One crawl
 * context for every node (`reuseContext`): the path is built only at the sites.
 */
export const referenceSites = (root: unknown): ReferenceSite[] => {
  const sites: ReferenceSite[] = []
  const seen = new Set<object>()
  syncCrawl(
    root,
    (ctx) => {
      const value = ctx.value
      if (!isPlainObject(value) && !Array.isArray(value)) return undefined
      if (seen.has(value)) return DONE
      seen.add(value)
      const ref = isPlainObject(value) ? value["$ref"] : undefined
      if (typeof ref === "string")
        sites.push({ path: ctx.path, ref, target: ref.startsWith("#") ? fromPointer(ref) : undefined })
      return undefined
    },
    { reuseContext: true },
  )
  return sites
}

/** How often one member of a component container is referenced. */
export interface ComponentUsage {
  /** Where the component is (`components`, `schemas`, `Pet`). */
  readonly path: JsonPath
  /** The component's name: its key in the container. */
  readonly name: string
  /** References to the component or into it from outside it (a component that refers only to itself is unused). */
  readonly references: number
}

/** How often each member of the container is referenced from outside it, by name. */
const countsOf = (sites: readonly ReferenceSite[], container: JsonPath): Map<string, number> => {
  const counts = new Map<string, number>()
  for (const { target, path } of sites) {
    if (target === undefined || target.length <= container.length || !isPathPrefix(container, target)) continue
    const name = String(target[container.length])
    if (isPathPrefix([...container, name], path)) continue
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return counts
}

/**
 * The usage of every member of the containers, container by container, members in document order; `sites` are the
 * document's references (`referenceSites(root)`), for a caller that asks about several groups of containers.
 */
export const componentUsage = (
  root: unknown,
  containers: readonly JsonPath[],
  sites: readonly ReferenceSite[] = referenceSites(root),
): ComponentUsage[] =>
  containers.flatMap((container) => {
    const members = getPath(root, container)
    if (!isPlainObject(members)) return []
    const counts = countsOf(sites, container)
    return Object.keys(members).map((name): ComponentUsage => ({
      path: [...container, name],
      name,
      references: counts.get(name) ?? 0,
    }))
  })
