// What Redocly's walk never visits, under a Redocly configuration (Redocly CLI 2.87.0 `walk.ts`, `visitors.ts`,
// `rules/common/struct.ts`, MIT, see NOTICE; D-108). `struct` runs first on every node; when it finds a node of the
// wrong type (`responses: null`, `get: null`) or a field of a node with a value of the wrong type (a Path Item's
// `summary: null`), it calls `ignoreNextVisitorsOnNode()`, and no other rule's visitor runs on that node: no enter
// visitor, no leave visitor (only entered visitors leave), and no visitor nested under it (a rule's `PathItem: {
// Operation }` runs on an Operation only when its Path Item level ran on the Path Item above). The walk never
// visits a `paths` key without a leading `/` (no Path Item type) nor the content of a reference that does not
// resolve. A result at or below such a place is dropped unless the rule's visitor that reports there (the deepest
// place holding the result whose type the rule visits: `src/rules/native/redocly-visitors.ts`) runs: its place is
// walked and not skipped, and every outer level of a nested visitor ran on the nearest place of its type above.
// Loaded only when a result or the document can name such a place.

import { escapePointerToken, getPath, isPlainObject, toPointer, type JsonPath, type LintResult } from "../core/index.ts"
import type { RedoclyFamily, RedoclyNodeType, RedoclySpecVersion } from "../rules/native/index.ts"

/** Rules that report from their `ref` visitors, at the reference: never dropped. */
const AT_REFERENCES = new Set(["no-unresolved-refs", "spec-ref-siblings"])

/** `struct`'s type error of a field: the node skipped is its parent. */
const FIELD_TYPE = /^Expected type `[^`]*` but got `[^`]*`\.$/
/** `struct`'s type error of a node (an object or a list): the node itself is skipped. */
const NODE_TYPE = /^Expected type `[^`]*` \((?:object|array)\) but got `[^`]*`$/

const placeKey = (source: string, path: JsonPath): string => `${source}#${toPointer(path)}`

/** The places `struct` made Redocly skip, by source and pointer. */
export const skippedNodes = (results: readonly LintResult[]): Set<string> =>
  new Set(skippedPlaces(results).map(({ source, path }) => placeKey(source, path)))

interface At {
  readonly source: string
  readonly path: JsonPath
}

const skippedPlaces = (results: readonly LintResult[]): At[] =>
  results.flatMap((result) => {
    if (result.code !== "struct" || result.source === undefined) return []
    if (FIELD_TYPE.test(result.message)) return [{ source: result.source, path: result.path.slice(0, -1) }]
    return NODE_TYPE.test(result.message) ? [{ source: result.source, path: result.path }] : []
  })

/**
 * The skipped places of one source as a tree of their path segments (as pointer tokens compare them): the walk
 * follows it while it leads to a skipped place, so it needs no key per node.
 */
interface Prefix {
  readonly children: Map<string, Prefix>
  skipped: boolean
}

const newPrefix = (): Prefix => ({ children: new Map(), skipped: false })

const prefixesOf = (places: readonly At[]): Map<string, Prefix> => {
  const prefixes = new Map<string, Prefix>()
  for (const { source, path } of places) {
    let prefix = prefixes.get(source) ?? newPrefix()
    prefixes.set(source, prefix)
    for (const segment of path) {
      const token = String(segment)
      const child = prefix.children.get(token) ?? newPrefix()
      prefix.children.set(token, child)
      prefix = child
    }
    prefix.skipped = true
  }
  return prefixes
}

/** A place of Redocly's walk: its type, the place it was walked from, and why rules may not run there. */
interface Place {
  readonly type: string
  readonly parent: Place | undefined
  /** `struct` made the walk skip the node. */
  readonly skipped: boolean
  /** A reference that does not resolve: nothing below it is walked. */
  readonly unresolved: boolean
  /** A member the walk does not visit (a `paths` key without a leading `/`), or a place below one. */
  readonly unwalked: boolean
}

interface Walk {
  readonly read: (source: string) => unknown
  /** The skipped places by source. */
  readonly prefixes: ReadonlyMap<string, Prefix>
  /** The places at or below one the walk skips or does not visit, by `source#pointer` (the first walk of each). */
  readonly places: Map<string, Place>
  /** Objects seen once per type. */
  readonly seen: Map<string, Set<unknown>>
  /** The Path Item type, for `paths` keys the walk does not visit. */
  readonly pathItem: RedoclyNodeType | undefined
}

const record = (walk: Walk, at: At, place: Place): Place => {
  const key = placeKey(at.source, at.path)
  const known = walk.places.get(key)
  if (known !== undefined) return known
  walk.places.set(key, place)
  return place
}

const isNamed = (type: unknown): type is RedoclyNodeType => isPlainObject(type) && typeof type["name"] === "string"

const isRef = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isPlainObject(value) && typeof value["$ref"] === "string"

const decode = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

const unescape = (segment: string): string => decode(segment.replaceAll("~1", "/").replaceAll("~0", "~"))

const dirOf = (source: string): string => source.slice(0, source.lastIndexOf("/") + 1)

/** A relative file reference against the directory of `from` (`..` and `.` segments folded). */
const joinRef = (from: string, uri: string): string => {
  if (uri === "") return from
  if (uri.startsWith("/") || /^[a-z]+:/i.test(uri)) return uri
  const parts: string[] = []
  for (const part of `${dirOf(from)}${decode(uri)}`.split("/"))
    if (part === "..") parts.pop()
    else if (part !== ".") parts.push(part)
  return parts.join("/")
}

/** The target of a `$ref` (through references on the way and at the end); undefined when it does not resolve. */
const follow = (walk: Walk, from: string, ref: Readonly<Record<string, unknown>>, depth = 0): At | undefined => {
  if (depth > 64) return undefined
  const [uri = "", pointer = ""] = String(ref["$ref"]).split("#")
  const source = joinRef(from, uri)
  let node = walk.read(source)
  const path: string[] = []
  for (const segment of pointer
    .split("/")
    .filter((item) => item !== "")
    .map(unescape)) {
    node = isPlainObject(node) || Array.isArray(node) ? getPath(node, [segment]) : undefined
    if (node === undefined) return undefined
    path.push(segment)
  }
  return isRef(node) ? follow(walk, source, node, depth + 1) : { source, path }
}

/** A field's node type: a named type, or the type a string value names (a discriminator mapping value). */
const namedOf = (field: unknown): RedoclyNodeType | undefined => {
  if (isNamed(field)) return field
  return isPlainObject(field) && isNamed(field["directResolveAs"]) ? field["directResolveAs"] : undefined
}

type Field = RedoclyNodeType["additionalProperties"]

/** The type of a member as Redocly's `walkProp` decides it; undefined for a member the walk does not visit. */
const memberType = (type: RedoclyNodeType, name: string, value: unknown): RedoclyNodeType | undefined => {
  const extension = type.extensionsPrefix !== undefined && name.startsWith(type.extensionsPrefix)
  let field: Field = Object.hasOwn(type.properties, name) ? type.properties[name] : undefined
  if (field === undefined && !extension) field = type.additionalProperties
  return namedOf(typeof field === "function" ? field(value, name) : field)
}

const itemType = (type: RedoclyNodeType, item: unknown, path: JsonPath): RedoclyNodeType | undefined => {
  const items = type.items
  return namedOf(typeof items === "function" ? items(item, toPointer(path)) : items)
}

/** Where the walk is: the place, the place it came from, the skipped places' tree at it, and whether it is indexed. */
interface Step {
  readonly at: At
  readonly parent: Place | undefined
  /** The skipped places' tree at this path, while the path leads to a skipped place. */
  readonly prefix: Prefix | undefined
  /** At or below a place the walk skips or does not visit: the place is indexed. */
  readonly inside: boolean
  /** Below a member the walk does not visit: typed as Redocly would type it, never visited. */
  readonly unwalked: boolean
}

const childStep = (step: Step, parent: Place, segment: string | number): Step => ({
  at: { source: step.at.source, path: [...step.at.path, segment] },
  parent,
  prefix: step.prefix?.children.get(String(segment)),
  inside: step.inside,
  unwalked: step.unwalked,
})

/** The step at a reference's target: the skipped places' tree followed from the root of its source. */
const targetStep = (walk: Walk, step: Step, target: At): Step => {
  let prefix = walk.prefixes.get(target.source)
  for (const segment of target.path) prefix = prefix?.children.get(String(segment))
  return { ...step, at: target, prefix }
}

/** A walked node: its value, its type, the step at it and its place (the parent of its children). */
interface Visit {
  readonly value: unknown
  readonly type: RedoclyNodeType
  readonly step: Step
  readonly place: Place
}

const walkChildren = (walk: Walk, { value, type, step, place }: Visit): void => {
  if (Array.isArray(value)) {
    value.forEach((item: unknown, index) => {
      const next = childStep(step, place, index)
      const child = itemType(type, item, next.at.path)
      if (child !== undefined) walkNode(walk, item, child, next)
    })
    return
  }
  if (!isPlainObject(value)) return
  for (const [name, member] of Object.entries(value)) {
    const child = memberType(type, name, member)
    if (child !== undefined) walkNode(walk, member, child, childStep(step, place, name))
    // a `paths` key without a leading `/` has no type in Redocly's tree: typed as a Path Item, never visited
    else if (type.name === "Paths" && walk.pathItem !== undefined)
      walkNode(walk, member, walk.pathItem, { ...childStep(step, place, name), inside: true, unwalked: true })
  }
}

/** Below a member the walk does not visit: nothing is followed or marked seen, the places belong to it only. */
const walkUnwalked = (walk: Walk, value: unknown, type: RedoclyNodeType, step: Step): void => {
  const place = { type: type.name, parent: step.parent, skipped: false, unresolved: false, unwalked: true }
  if (!isRef(value)) walkChildren(walk, { value, type, step, place: record(walk, step.at, place) })
}

/** The node a reference resolves to, with its step; undefined (and the reference indexed) when it does not resolve. */
const resolved = (walk: Walk, node: unknown, type: RedoclyNodeType, step: Step): [Step, unknown] | undefined => {
  if (!isRef(node)) return [step, node]
  const found = follow(walk, step.at.source, node)
  if (found !== undefined) return [targetStep(walk, step, found), getPath(walk.read(found.source), found.path)]
  record(walk, step.at, { type: type.name, parent: step.parent, skipped: false, unresolved: true, unwalked: false })
  return undefined
}

/** Redocly's walk of one node: a reference resolved, each object visited once per type. */
const walkNode = (walk: Walk, node: unknown, type: RedoclyNodeType, step: Step): void => {
  if (step.unwalked) return walkUnwalked(walk, node, type, step)
  const target = resolved(walk, node, type, step)
  if (target === undefined) return
  const [at, value] = target
  const seen = walk.seen.get(type.name) ?? new Set<unknown>()
  walk.seen.set(type.name, seen)
  const identity = isPlainObject(value) || Array.isArray(value) ? value : placeKey(at.at.source, at.at.path)
  if (seen.has(identity)) return
  seen.add(identity)
  const skipped = at.prefix?.skipped === true
  const inside = at.inside || skipped
  const place = { type: type.name, parent: at.parent, skipped, unresolved: false, unwalked: false }
  walkChildren(walk, { value, type, step: { ...at, inside }, place: inside ? record(walk, at.at, place) : place })
}

/** A rule's visitors by the type they visit: the outer types of each (empty for a top-level visitor). */
type Visitors = ReadonlyMap<string, readonly (readonly string[])[]>

const visitorsOf = (contexts: string): Visitors => {
  const byType = new Map<string, string[][]>()
  for (const context of contexts.split(" ")) {
    const types = context.slice(0, context.indexOf(":"))
    const last = types.lastIndexOf(">")
    const type = types.slice(last + 1)
    byType.set(type, [...(byType.get(type) ?? []), last < 0 ? [] : types.slice(0, last).split(">")])
  }
  return byType
}

/** The outer levels of a nested visitor ran: the nearest place of each outer type above is there and not skipped. */
const outerRan = (place: Place, outer: readonly string[]): boolean => {
  let at = place.parent
  for (const type of outer.toReversed()) {
    while (at !== undefined && at.type !== type) at = at.parent
    if (at === undefined || at.skipped) return false
    at = at.parent
  }
  return true
}

const notVisited = (place: Place): boolean => place.skipped || place.unresolved || place.unwalked

/** The visitor of the rule that reports at the deepest place holding a result (or above it) runs there. */
const reported = (holder: Place, visitors: Visitors): boolean => {
  for (let place: Place | undefined = holder; place !== undefined; place = place.parent) {
    const nested = [...(visitors.get(place.type) ?? []), ...(visitors.get("any") ?? [])]
    if (nested.length === 0) continue
    return !notVisited(place) && nested.some((outer) => outerRan(place, outer))
  }
  return false
}

/** The deepest indexed place holding a result: a place at or below one the walk skips or does not visit. */
const holderOf = (places: ReadonlyMap<string, Place>, source: string, path: JsonPath): Place | undefined => {
  let key = `${source}#`
  const keys = [key]
  for (const segment of path) {
    key = `${key}/${escapePointerToken(String(segment))}`
    keys.push(key)
  }
  for (const prefix of keys.toReversed()) {
    const place = places.get(prefix)
    if (place !== undefined) return place
  }
  return undefined
}

export interface SkipInput {
  readonly results: readonly LintResult[]
  /** The entry document's source and the reader of every document the unit read. */
  readonly entry: string
  readonly read: (source: string) => unknown
}

/** Redocly's rule families by spec version (`redocly-visitors.ts`). */
const FAMILIES: Readonly<Record<RedoclySpecVersion, RedoclyFamily>> = {
  oas2: "oas2",
  oas3_0: "oas3",
  oas3_1: "oas3",
  oas3_2: "oas3",
  async2: "async2",
  async3: "async3",
  arazzo1: "arazzo",
  arazzo1_1: "arazzo",
}

/** A rule Redocly does not build in (a configurable `rule/…` assertion): an enter visitor on the node it reports on. */
const ASSERTION = "any:e"

interface Filter {
  readonly walk: Walk
  readonly rules: ReadonlyMap<string, string>
  readonly parsed: Map<string, Visitors>
}

/** A result is kept unless it is held by a place the walk does not visit and its rule's visitor does not run there. */
const kept = (filter: Filter, result: LintResult): boolean => {
  if (result.source === undefined || result.code === "struct" || AT_REFERENCES.has(result.code)) return true
  const holder = holderOf(filter.walk.places, result.source, result.path)
  if (holder === undefined) return true
  let visitors = filter.parsed.get(result.code)
  if (visitors === undefined) {
    visitors = visitorsOf(filter.rules.get(result.code) ?? ASSERTION)
    filter.parsed.set(result.code, visitors)
  }
  return reported(holder, visitors)
}

/** The results without those of visitors Redocly's walk does not run. */
export const withoutSkipped = async (input: SkipInput): Promise<readonly LintResult[]> => {
  const native = await import("../rules/native/index.ts")
  const root = input.read(input.entry)
  const version = native.redoclySpecVersion(root)
  if (version === undefined) return input.results
  const tree = native.redoclyTypeTree(version, true).Root
  const paths = namedOf(tree.properties["paths"])
  const walk: Walk = {
    read: input.read,
    prefixes: prefixesOf(skippedPlaces(input.results)),
    places: new Map(),
    seen: new Map(),
    pathItem: paths === undefined ? undefined : memberType(paths, "/", {}),
  }
  const at = { source: input.entry, path: [] }
  walkNode(walk, root, tree, {
    at,
    parent: undefined,
    prefix: walk.prefixes.get(input.entry),
    inside: false,
    unwalked: false,
  })
  const rules = new Map(Object.entries(native.REDOCLY_VISITORS[FAMILIES[version]]))
  const filter: Filter = { walk, rules, parsed: new Map() }
  return input.results.filter((result) => kept(filter, result))
}
