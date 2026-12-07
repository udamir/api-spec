// The Redocly-typed nodes of the model: a model node as a Redocly type, the members of a model node that Redocly types
// but the model does not make nodes (maps, lists, their items), and the typed ancestors of a node, nearest first, with
// those member types between a node and its child (the `where` chain). Each typed node has Redocly's context: the
// value (a `$ref` followed), the value as written at its site, both locations and the key at the site.

import {
  isPlainObject as isJsonObject,
  type JsonPath,
  type ModelNode,
  type WrittenReference,
} from "../../../core/index.ts"
import { Location, pathPointer, pointerPath, type LocationSource } from "./location.ts"
import { positionOf, TYPE_TABLES, typeOfKind, type RedoclyVersion, type TypePosition } from "./positions.ts"
import type { AssertionContext, Resolved } from "./types.ts"

/** What the walk reads from the run. */
export interface WalkEnv {
  /** The bundle the model was built on. */
  readonly root: unknown
  /** The entry document's source (locations in the bundle). */
  readonly bundle: LocationSource
  readonly version: RedoclyVersion
  readonly writtenRef: (path: JsonPath) => WrittenReference | undefined
}

/** A typed node with Redocly's assertion context. */
export interface Typed extends AssertionContext {
  readonly type: string
  /** The model node the typed node is, or holds it. */
  readonly holder: ModelNode
  /** Where the site is in the bundle. */
  readonly sitePath: JsonPath
  /** A member of `holder` (a type the model has no node for), not `holder` itself. */
  readonly member: boolean
}

const MAX_HOPS = 64

const isRef = (value: unknown): value is { readonly $ref: string } =>
  isJsonObject(value) && typeof value["$ref"] === "string"

const valueAt = (root: unknown, path: readonly string[]): { found: boolean; value: unknown } => {
  let value = root
  for (const segment of path) {
    if (!(isJsonObject(value) || Array.isArray(value)) || !Object.hasOwn(value, segment)) return { found: false, value }
    value = Reflect.get(value, segment)
  }
  return { found: true, value }
}

/** A local `$ref` chain of the bundle followed to its target. */
export const resolveIn = (env: WalkEnv, value: unknown): { value: unknown; path: JsonPath } | undefined => {
  let current = value
  let path: JsonPath = []
  for (let hop = 0; isRef(current); hop++) {
    const ref = current.$ref
    if (hop >= MAX_HOPS || !ref.startsWith("#")) return undefined
    path = pointerPath(ref)
    const found = valueAt(env.root, path.map(String))
    if (!found.found) return undefined
    current = found.value
  }
  return { value: current, path }
}

/** Redocly's `resolve`: the target of a `$ref` and its location; a value that is no reference is itself. */
export const resolver =
  (env: WalkEnv) =>
  (value: unknown): Resolved => {
    if (!isRef(value)) return { node: value }
    const target = resolveIn(env, value)
    return target === undefined
      ? {}
      : { node: target.value, location: new Location(env.bundle, pathPointer(target.path)) }
  }

/** Where a site is: in a file other than the entry when its `$ref` is written there (bundling may inline it). */
const siteLocation = (env: WalkEnv, path: JsonPath): Location => {
  const written = env.writtenRef(path)
  if (written === undefined || written.source === env.bundle.absoluteRef || written.source === null)
    return new Location(env.bundle, pathPointer(path))
  return new Location({ absoluteRef: written.source, file: true }, pathPointer(written.path))
}

/** The value as written at a site: the `$ref` before bundling when one is written there. */
const writtenValue = (env: WalkEnv, path: JsonPath, value: unknown): unknown => {
  const written = env.writtenRef(path)
  if (written === undefined) return value
  return isRef(value) ? { ...value, $ref: written.ref } : { $ref: written.ref }
}

/** The members of a value as written: each member's `$ref` as written (the `ref` assertion reads them). */
const rawNodeOf = (env: WalkEnv, path: JsonPath, value: unknown): unknown => {
  const raw = writtenValue(env, path, value)
  if (!isJsonObject(raw)) return raw
  const members: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(raw)) members[key] = writtenValue(env, [...path, key], item)
  return members
}

interface Site {
  readonly path: JsonPath
  readonly key: string | number | undefined
  readonly value: unknown
  readonly above: ModelNode | undefined
  /** A member of a model node, not a model node. */
  readonly member: boolean
}

/** The site of a model node: the reference node it was reached through, else itself. */
export const siteOf = (node: ModelNode): Site => {
  const parent = node.parent()
  if (parent?.kind.endsWith(":Reference") === true)
    return { path: parent.path, key: parent.key, value: parent.value, above: parent.parent(), member: false }
  return { path: node.path, key: node.key, value: node.value, above: parent, member: false }
}

/** A typed node at a site whose value is `value` (written at `valuePath`). */
const typed = (
  env: WalkEnv,
  { type, holder }: { readonly type: string; readonly holder: ModelNode },
  site: Site,
  value: { path: JsonPath; value: unknown },
): Typed => ({
  type,
  holder,
  member: site.member,
  sitePath: site.path,
  node: value.value,
  rawNode: rawNodeOf(env, site.path, site.value),
  location: new Location(env.bundle, pathPointer(value.path)),
  rawLocation: siteLocation(env, site.path),
  resolve: resolver(env),
  key: site.key,
})

/** A model node as its Redocly type. */
export const typedNode = (env: WalkEnv, node: ModelNode, type: string): Typed =>
  typed(env, { type, holder: node }, siteOf(node), node)

interface Item {
  readonly value: unknown
  readonly path: JsonPath
  readonly site: Site
}

const entriesOf = (value: unknown): [string | number, unknown][] => {
  if (Array.isArray(value)) return value.map((item: unknown, index) => [index, item])
  return isJsonObject(value) ? Object.entries(value) : []
}

const step = (env: WalkEnv, item: Item, segment: string): Item[] => {
  const entries = segment === "*" ? entriesOf(item.value) : entriesOf(item.value).filter(([key]) => key === segment)
  return entries.flatMap(([key, raw]): Item[] => {
    const path = [...item.path, key]
    const site: Site = { path, key, value: raw, above: undefined, member: true }
    if (!isRef(raw)) return [{ value: raw, path, site }]
    const target = resolveIn(env, raw)
    return target === undefined ? [] : [{ value: target.value, path: target.path, site }]
  })
}

/** The members of a model node at a type position. */
export const membersAt = (env: WalkEnv, node: ModelNode, type: string, position: TypePosition): Typed[] => {
  const start: Item = { value: node.value, path: node.path, site: siteOf(node) }
  if (position.keys !== undefined && !position.keys.includes(String(start.site.key))) return []
  return (position.members ?? []).flatMap((segments) => {
    let items = [start]
    for (const segment of segments) items = items.flatMap((item) => step(env, item, segment))
    const accepted = position.accepts === undefined ? items : items.filter((item) => position.accepts?.(item.value))
    return accepted.map((item) => typed(env, { type, holder: node }, item.site, item))
  })
}

const startsWith = (path: JsonPath, prefix: JsonPath): boolean =>
  path.length > prefix.length && prefix.every((segment, index) => String(path[index]) === String(segment))

/** The member types of a node between it and the site of its child (`content` → `MediaTypesMap`), nearest first. */
const memberTypesBelow = (env: WalkEnv, node: ModelNode, childSite: JsonPath): Typed[] => {
  const found: { depth: number; typed: Typed[] }[] = []
  for (const [type, position] of Object.entries(TYPE_TABLES[env.version])) {
    if (!position.kinds.includes(node.kind)) continue
    for (const segments of position.members ?? []) {
      if (segments.includes("*") || !startsWith(childSite, [...node.path, ...segments])) continue
      found.push({
        depth: segments.length,
        typed: membersAt(env, node, type, { kinds: position.kinds, members: [segments] }),
      })
    }
  }
  return found.sort((a, b) => b.depth - a.depth).flatMap((item) => item.typed)
}

/** The typed ancestors of a site, nearest first: from `holder` (included when `inclusive`) up to the document. */
export const typedAncestors = (env: WalkEnv, holder: ModelNode, childSite: JsonPath, inclusive: boolean): Typed[] => {
  const out: Typed[] = []
  let site = childSite
  let current: ModelNode | undefined = inclusive ? holder : siteOf(holder).above
  while (current !== undefined) {
    out.push(...memberTypesBelow(env, current, site))
    const type = typeOfKind(current.kind, siteOf(current).key)
    if (type !== undefined && positionOf(env.version, type) !== undefined) out.push(typedNode(env, current, type))
    site = siteOf(current).path
    current = siteOf(current).above
  }
  return out
}
