// Redocly's skipped nodes under a Redocly configuration (Redocly CLI 2.87.0 `rules/common/struct.ts`, `walk.ts`, MIT,
// see NOTICE): when `struct` finds a field of a node with a value of the wrong type, it calls
// `ignoreNextVisitorsOnNode()`, and no rule's enter visitor runs on that node after it. The results of those
// visitors are dropped here: a result whose node (the deepest node of Redocly's walk that holds its location) is a
// skipped node, unless its rule reports from a leave visitor or a reference visitor, which still run. Loaded only when
// a `struct` result names a skipped node.

import { getPath, isPlainObject, toPointer, type JsonPath, type LintResult } from "@api-spec/lint-core"
import type { RedoclyNodeType } from "@api-spec/lint-functions/native"

/**
 * Rules whose results do not come from an enter visitor on the node that holds them: they report from a leave or
 * reference visitor, or from a visitor on a parent node (`Root`, `Paths`, `PathItem`, `SchemaProperties`).
 */
const NOT_ON_NODE = new Set([
  "no-empty-servers",
  "no-server-variables-empty-enum",
  "tags-alphabetical",
  "no-identical-paths",
  "no-ambiguous-paths",
  "path-http-verbs-order",
  "scalar-property-missing-example",
  "struct",
  "info-license-strict",
  "no-duplicated-tag-names",
  "no-invalid-parameter-examples",
  "no-invalid-schema-examples",
  "no-invalid-media-type-examples",
  "path-params-defined",
  "path-parameters-defined",
  "path-segment-plural",
  "array-parameter-serialization",
  "nullable-type-sibling",
  "request-mime-type",
  "response-mime-type",
  "spec-discriminator-defaultMapping",
  "spec-no-invalid-encoding-combinations",
  "spec-no-invalid-tag-parents",
  "spec-ref-siblings",
  "no-unresolved-refs",
])

/**
 * `struct`'s type error of a field: the node is its parent. (A node of the wrong type is skipped too, but the rules
 * that report there visit its parent, so nothing is dropped for it.)
 */
const FIELD_TYPE = /^Expected type `[^`]*` but got `[^`]*`\.$/

const placeKey = (source: string, path: JsonPath): string => `${source}#${toPointer(path)}`

/** The nodes `struct` made Redocly skip, by source and pointer. */
export const skippedNodes = (results: readonly LintResult[]): Set<string> => {
  const skipped = new Set<string>()
  for (const result of results) {
    if (result.code !== "struct" || result.source === undefined) continue
    if (FIELD_TYPE.test(result.message)) skipped.add(placeKey(result.source, result.path.slice(0, -1)))
  }
  return skipped
}

type Field = RedoclyNodeType["additionalProperties"]

/**
 * The skipped places of one source as a tree of their path segments (as pointer tokens compare them): the walk
 * records a place only at or below a skipped place, the only places that can decide that a result is dropped.
 */
interface Prefix {
  readonly children: Map<string, Prefix>
  skipped: boolean
}

interface Place {
  readonly source: string
  readonly path: JsonPath
  /** The skipped places' tree at this path, while the path leads to a skipped place. */
  readonly prefix: Prefix | undefined
  /** The path is at or below a skipped place. */
  readonly inside: boolean
}

interface Walk {
  readonly read: (source: string) => unknown
  /** The skipped places by source. */
  readonly prefixes: ReadonlyMap<string, Prefix>
  /** The walked nodes at or below a skipped place: `source#pointer` of each place, objects seen once per type. */
  readonly places: Set<string>
  readonly seen: Map<string, Set<unknown>>
}

const newPrefix = (): Prefix => ({ children: new Map(), skipped: false })

/** The skipped places of `skipped` (`source#pointer`) as trees by source. */
const prefixesOf = (results: readonly LintResult[]): Map<string, Prefix> => {
  const prefixes = new Map<string, Prefix>()
  for (const result of results) {
    if (result.code !== "struct" || result.source === undefined || !FIELD_TYPE.test(result.message)) continue
    let prefix = prefixes.get(result.source) ?? newPrefix()
    prefixes.set(result.source, prefix)
    for (const segment of result.path.slice(0, -1)) {
      const token = String(segment)
      const child = prefix.children.get(token) ?? newPrefix()
      prefix.children.set(token, child)
      prefix = child
    }
    prefix.skipped = true
  }
  return prefixes
}

/** The place of a member or item: the skipped places' tree followed one segment. */
const childPlace = (at: Place, segment: string | number): Place => {
  const prefix = at.prefix?.children.get(String(segment))
  return { source: at.source, path: [...at.path, segment], prefix, inside: at.inside || prefix?.skipped === true }
}

/** The place of a reference's target: the skipped places' tree followed from the root. */
const placeAt = (walk: Walk, source: string, path: JsonPath): Place => {
  let prefix = walk.prefixes.get(source)
  let inside = prefix?.skipped === true
  for (const segment of path) {
    prefix = prefix?.children.get(String(segment))
    inside ||= prefix?.skipped === true
  }
  return { source, path, prefix, inside }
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
const follow = (
  walk: Walk,
  from: string,
  ref: Readonly<Record<string, unknown>>,
  depth = 0,
): { readonly source: string; readonly path: JsonPath } | undefined => {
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

const walkChildren = (walk: Walk, node: unknown, type: RedoclyNodeType, at: Place): void => {
  if (Array.isArray(node)) {
    node.forEach((item: unknown, index) => {
      const place = childPlace(at, index)
      const child = itemType(type, item, place.path)
      if (child !== undefined) walkNode(walk, item, child, place)
    })
    return
  }
  if (!isPlainObject(node)) return
  for (const [name, value] of Object.entries(node)) {
    const child = memberType(type, name, value)
    if (child !== undefined) walkNode(walk, value, child, childPlace(at, name))
  }
}

/** Redocly's walk of one node: a reference resolved, each object visited once per type. */
const walkNode = (walk: Walk, node: unknown, type: RedoclyNodeType, at: Place): void => {
  let target = at
  let value = node
  if (isRef(node)) {
    const found = follow(walk, at.source, node)
    if (found === undefined) return
    target = placeAt(walk, found.source, found.path)
    value = getPath(walk.read(found.source), found.path)
  }
  const seen = walk.seen.get(type.name) ?? new Set<unknown>()
  walk.seen.set(type.name, seen)
  const key = isPlainObject(value) || Array.isArray(value) ? value : placeKey(target.source, target.path)
  if (seen.has(key)) return
  seen.add(key)
  if (target.inside) walk.places.add(placeKey(target.source, target.path))
  walkChildren(walk, value, type, target)
}

/** True when the path is at or below a skipped place of the source. */
const underSkipped = (prefixes: ReadonlyMap<string, Prefix>, source: string, path: JsonPath): boolean => {
  let prefix = prefixes.get(source)
  for (const segment of path) {
    if (prefix === undefined || prefix.skipped) break
    prefix = prefix.children.get(String(segment))
  }
  return prefix?.skipped === true
}

/** The node of Redocly's walk that holds a location: the place itself or its deepest walked ancestor. */
const nodeOf = (places: ReadonlySet<string>, source: string, path: JsonPath): string | undefined => {
  for (let length = path.length; length >= 0; length--) {
    const key = placeKey(source, path.slice(0, length))
    if (places.has(key)) return key
  }
  return undefined
}

export interface SkipInput {
  readonly results: readonly LintResult[]
  /** The entry document's source and the reader of every document the unit read. */
  readonly entry: string
  readonly read: (source: string) => unknown
}

/** The results without those of enter visitors on the nodes `struct` made Redocly skip. */
export const withoutSkipped = async (input: SkipInput): Promise<readonly LintResult[]> => {
  const skipped = skippedNodes(input.results)
  if (skipped.size === 0) return input.results
  const native = await import("@api-spec/lint-functions/native")
  const root = input.read(input.entry)
  const version = native.redoclySpecVersion(root)
  if (version === undefined) return input.results
  const prefixes = prefixesOf(input.results)
  const walk: Walk = { read: input.read, prefixes, places: new Set(), seen: new Map() }
  walkNode(walk, root, native.redoclyTypeTree(version, true).Root, placeAt(walk, input.entry, []))
  return input.results.filter((result) => {
    if (NOT_ON_NODE.has(result.code) || result.source === undefined) return true
    // only a result at or below a skipped place can be held by one
    if (!underSkipped(prefixes, result.source, result.path)) return true
    const node = nodeOf(walk.places, result.source, result.path)
    return node === undefined || !skipped.has(node)
  })
}
