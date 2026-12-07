// Where a result at a path of the resolved tree (`resolved-values.ts`) is written in the bundle: the resolver's
// `resolvedOrigin` (Spectral's mapping through json-ref-resolver's refMap) replayed on the bundle. The walk follows the
// path's segments through the bundle, following each `$ref` before a segment unless the dereference kept it on a
// cycle or the walk is below a `$ref` node's own members; a reference that does not resolve ends the walk (a missing
// local pointer at its deepest node, another file at the closest node of the requested path, the rest missing). A
// path that crosses no `$ref` of the entry is its own place. The bundle path given back (with a missing tail where
// Spectral's mapping keeps one) maps through the result pipeline to the origin the resolved path maps to.

import { fromPointer, isObjectLike, itemAt, type JsonPath, type Segment } from "@api-spec/lint-core"
import { isRefNode, localTokens, pointerLocation } from "./tree/followed.ts"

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

/** A reference's target in the bundle as the reference graph resolves it (`pointerLocation`); undefined when it fails. */
export const targetOf = (root: unknown, ref: string): { tokens: string[]; node: unknown } | undefined => {
  const tokens = localTokens(ref)
  const location = tokens === undefined ? undefined : pointerLocation(root, tokens)
  if (location === undefined) return undefined
  let node = root
  for (const token of location) node = Reflect.get(Object(node), token)
  return { tokens: location, node }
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
