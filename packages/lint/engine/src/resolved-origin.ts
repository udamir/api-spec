// Where a result at a path of the resolved tree (`resolved-values.ts`) is written in the bundle: the resolver's
// `resolvedOrigin` (Spectral's mapping through json-ref-resolver's refMap) replayed on the bundle. The walk follows the
// path's segments through the bundle, following each `$ref` before a segment unless the dereference kept it on a
// cycle or the walk is below a `$ref` node's own members; a reference that does not resolve ends the walk (a missing
// local pointer at its deepest node, another file at the closest node of the requested path, the rest missing). A
// path that crosses no `$ref` of the entry is its own place. The bundle path given back (with a missing tail where
// Spectral's mapping keeps one) maps through the result pipeline to the origin the resolved path maps to.

import { fromPointer, isObjectLike, itemAt, type JsonPath, type Segment } from "@aspec/lint-core"
import { isRefNode, localTokens } from "./tree/followed.ts"

/** What the mapping reads: the bundle, the entry as written, the resolved tree and the references it kept on cycles. */
export interface OriginInput {
  readonly root: unknown
  readonly entry: unknown
  readonly tree: unknown
  readonly cut: ReadonlySet<object>
}

const MAX_HOPS = 64

const hasMember = (node: unknown, segment: Segment): node is object =>
  isObjectLike(node) && Object.hasOwn(node, segment)

/** The number of leading segments of `path` that exist in `data`. */
const existingDepth = (data: unknown, path: JsonPath): number => {
  let node = data
  let depth = 0
  for (const segment of path) {
    if (!hasMember(node, segment)) return depth
    node = Reflect.get(node, segment)
    depth++
  }
  return depth
}

/** Spectral's `traverseObjUntilRef` on the entry: undefined when the walk fails, else whether (and where) it met a `$ref`. */
const crossesRef = (entry: unknown, path: JsonPath, length: number): { readonly rest: number } | null | undefined => {
  let piece = entry
  for (let i = 0; i < length; i++) {
    const segment = itemAt(path, i)
    if (hasMember(piece, segment)) {
      piece = Reflect.get(piece, segment)
      continue
    }
    /* v8 ignore next -- the resolved tree differs from the entry only at references */
    return isRefNode(piece) ? { rest: length - i } : undefined
  }
  return isRefNode(piece) && Object.keys(piece).length === 1 ? { rest: 0 } : null
}

const ARRAY_INDEX = /^(?:0|[1-9]\d*)$/
const UNSAFE = new Set(["__proto__", "constructor", "prototype"])

/** api-ref-bundler's `walkTokens` for one token; undefined when the member is missing. */
const step = (node: unknown, token: string): { readonly value: unknown } | undefined => {
  if (Array.isArray(node))
    return ARRAY_INDEX.test(token) && Number(token) < node.length ? { value: node[Number(token)] } : undefined
  return isObjectLike(node) && !UNSAFE.has(token) && Object.hasOwn(node, token)
    ? { value: Reflect.get(node, token) }
    : undefined
}

const hasSiblings = (value: object): boolean => Object.keys(value).some((key) => key !== "$ref")

const CYCLE: unique symbol = Symbol("cycle")

type Target = { readonly tokens: string[]; readonly node: unknown }

/**
 * A reference's target as the reference graph resolves it (api-ref-bundler's `resolveRef`, the followed walk's
 * `pointerLocation`): the pointer walked from the root, each `$ref` object on the way followed (a token may address a
 * sibling member where the `$ref` loops back or has siblings), a `$ref` object at the end followed unless it has
 * siblings; undefined where the graph fails (CYCLE where the references loop).
 */
const resolveRef = (root: unknown, ref: string, guard: Set<string>): Target | typeof CYCLE | undefined => {
  if (guard.has(ref)) return CYCLE
  const tokens = localTokens(ref)
  if (tokens === undefined) return undefined
  guard.add(ref)
  const target = pointerTarget(root, tokens, guard)
  guard.delete(ref)
  return target
}

/** A walk along a pointer: the value reached, where it is written, the next token's index. */
interface Cursor {
  node: unknown
  at: string[]
  i: number
}

/** One `$ref` object on a pointer's way: its target, or the sibling member `token`; false where the graph fails. */
const throughRef = (root: unknown, cursor: Cursor, token: string | undefined, guard: Set<string>): boolean => {
  const node = cursor.node
  /* v8 ignore next -- the caller passes a `$ref` object */
  if (!isRefNode(node)) return false
  const inner = resolveRef(root, node.$ref, guard)
  if (inner === undefined) return false
  // through a sibling member: the only content a token can address where the `$ref` loops back, else merged
  if (token !== undefined && (inner === CYCLE || hasSiblings(node)) && Object.hasOwn(node, token)) {
    cursor.node = Reflect.get(node, token)
    cursor.at = [...cursor.at, token]
    cursor.i++
    return true
  }
  if (inner === CYCLE) return false
  cursor.node = inner.node
  cursor.at = inner.tokens
  return true
}

const pointerTarget = (root: unknown, tokens: readonly string[], guard: Set<string>): Target | undefined => {
  const cursor: Cursor = { node: root, at: [], i: 0 }
  for (;;) {
    const token = tokens[cursor.i]
    if (isRefNode(cursor.node) && (token !== undefined || !hasSiblings(cursor.node))) {
      if (!throughRef(root, cursor, token, guard)) return undefined
      continue
    }
    if (token === undefined) return { tokens: cursor.at, node: cursor.node }
    const next = step(cursor.node, token)
    if (next === undefined) return undefined
    cursor.node = next.value
    cursor.at = [...cursor.at, token]
    cursor.i++
  }
}

/** The raw value a local `$ref` points at (own members only); undefined when it points at nothing. */
export const rawTarget = (root: unknown, ref: string): { readonly value: unknown } | undefined => {
  const tokens = localTokens(ref)
  let found: { readonly value: unknown } | undefined = tokens === undefined ? undefined : { value: root }
  for (const token of tokens ?? []) found = found === undefined ? undefined : step(found.value, token)
  return found
}

/** A reference's target in the bundle as the graph resolves it; undefined when it fails. */
export const targetOf = (root: unknown, ref: string): Target | undefined => {
  const tokens = localTokens(ref)
  return tokens === undefined ? undefined : pointerTarget(root, tokens, new Set([ref]))
}

interface Walker {
  readonly path: JsonPath
  node: unknown
  tokens: Segment[]
  /** Below a `$ref` node's own members: the refMap has nothing there. */
  inside: boolean
  end: { readonly path: JsonPath; readonly early: boolean } | undefined
}

/** json-ref-resolver's tokens of a pointer `parseTokens` rejects: decoded leniently when it starts with `/`. */
const lenientTokens = (ref: string): string[] | undefined => {
  const hash = ref.indexOf("#")
  if (hash !== 0 || ref[1] !== "/") return undefined
  return fromPointer(ref)
}

/** A reference that does not resolve: a local pointer is walked through raw members, another file ends the walk. */
const jumpFailed = (input: OriginInput, walker: Walker, ref: string): boolean => {
  if (!ref.startsWith("#") && ref !== "") {
    const depth = existingDepth(input.root, walker.path)
    walker.end = { path: walker.path.slice(0, depth), early: true }
    return false
  }
  // a local pointer is walked through raw members (`failedTargets: "raw"`), else ends at its deepest node
  const tokens = localTokens(ref) ?? lenientTokens(ref)
  if (tokens === undefined) return false
  let value = input.root
  let inside = false
  for (const token of tokens) {
    if (!hasMember(value, token)) {
      walker.end = { path: tokens.slice(0, existingDepth(input.root, tokens)), early: false }
      return false
    }
    inside ||= isRefNode(value)
    value = Reflect.get(value, token)
  }
  walker.tokens = [...tokens]
  walker.node = value
  walker.inside = inside
  return true
}

/** Follows the reference at the walker's node, unless it was kept on a cycle or the walk is inside a `$ref` node. */
const jump = (input: OriginInput, walker: Walker): boolean => {
  const node = walker.node
  if (walker.inside || !isRefNode(node) || input.cut.has(node)) return false
  const target = targetOf(input.root, node.$ref)
  if (target === undefined) return jumpFailed(input, walker, node.$ref)
  walker.tokens = target.tokens
  walker.node = target.node
  return true
}

const hop = (input: OriginInput, walker: Walker): void => {
  for (let hops = 0; hops < MAX_HOPS && jump(input, walker); hops++);
}

/** Walks the path's segments, following references before each; false when the walk stops early. */
const consume = (input: OriginInput, walker: Walker): boolean => {
  for (const segment of walker.path) {
    hop(input, walker)
    if (walker.end !== undefined || !hasMember(walker.node, segment)) return false
    walker.inside ||= isRefNode(walker.node)
    walker.node = Reflect.get(walker.node, segment)
    walker.tokens.push(segment)
  }
  return true
}

/** The bundle path (and missing tail) of a path of the resolved tree, as `resolvedOrigin` places it. */
export const originPath = (input: OriginInput, path: JsonPath): JsonPath => {
  const closest = existingDepth(input.tree, path)
  const crossing = crossesRef(input.entry, path, closest)
  if (crossing === undefined || crossing === null) return [...path]
  const walker: Walker = { path, node: input.root, tokens: [], inside: false, end: undefined }
  if (consume(input, walker)) hop(input, walker)
  const end = walker.end
  if (end?.early === true) return [...end.path, ...path.slice(end.path.length)]
  const last = path[closest - 1]
  const missing = crossing.rest === 0 || last === undefined ? [] : path.slice(path.lastIndexOf(last) + 1)
  return [...(end?.path ?? walker.tokens), ...missing]
}
