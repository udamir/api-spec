// Spectral's two-phase origin mapping (`DocumentInventory.findAssociatedItemForPath`, speclint-poc H2):
// phase 1 walks the entry as written, raw members first, to decide whether the path crosses a `$ref`; phase 2
// follows the references the dereference substituted (not the ones kept on cycles) through the bundle, and the
// bundle source map gives the file.

import {
  AspecLintError,
  fromPointer,
  getProp,
  hasOwn,
  isObjectLike,
  itemAt,
  type JsonPath,
  type ParsedDocument,
  type Segment,
} from "@api-spec/lint-core"
import { parseRef } from "api-ref-bundler"
import type { BundleState } from "./bundle.ts"
import type { Located } from "./source-map.ts"
import type { GraphResolution } from "./resolve.ts"
import type { InventoryOrigin } from "./types.ts"
import { existingDepth, isRef, lastIndexOf, refOf } from "./walk.ts"

export interface OriginContext {
  readonly entry: ParsedDocument
  readonly data: unknown
  readonly state: BundleState
}

const MAX_HOPS = 64

const documentOf = (context: OriginContext, id: string): ParsedDocument => {
  const document = context.state.documents.get(id)
  /* v8 ignore next -- every document id of the source map was loaded */
  if (document === undefined) throw new AspecLintError("internal", `Document '${id}' is not part of the bundle`)
  return document
}

const located = (context: OriginContext, path: JsonPath, written: boolean): Located => {
  const map = context.state.originMap
  if (map === null) return { document: context.state.entryId, path }
  return written ? map.written(path) : map.content(path)
}

/** The unresolved tree is the bundle: the closest existing node, where it is written. */
export const unresolvedOrigin = (context: OriginContext, path: JsonPath): InventoryOrigin => {
  const depth = existingDepth(context.data, path)
  // a bundle without an origin map is the entry as written (`ownBundle`): the closest node is where it is written
  if (context.state.originMap === null)
    return {
      document: documentOf(context, context.state.entryId),
      path: path.slice(0, depth),
      missing: path.slice(depth),
    }
  const origin = located(context, path.slice(0, depth), true)
  const document = documentOf(context, origin.document)
  // a container the bundle created maps to its closest ancestor in the entry
  const written = existingDepth(document.data, origin.path)
  return {
    document,
    path: origin.path.slice(0, written),
    missing: [...origin.path.slice(written), ...path.slice(depth)],
  }
}

/** Spectral's `traverseObjUntilRef`: `undefined` when the walk fails, else whether (and where) a `$ref` was met. */
const crossesRef = (raw: unknown, path: JsonPath, length: number): { readonly rest: number } | null | undefined => {
  let piece = raw
  for (let i = 0; i < length; i++) {
    const segment = itemAt(path, i)
    if (isObjectLike(piece) && hasOwn(piece, segment)) {
      piece = getProp(piece, segment)
      continue
    }
    // the resolved tree differs from the entry only at references, so the walk does not fail in practice
    /* v8 ignore next */
    return isRef(piece) ? { rest: length - i } : undefined
  }
  return isRef(piece) && Object.keys(piece).length === 1 ? { rest: 0 } : null
}

interface Walker {
  /** The requested path. */
  readonly path: JsonPath
  node: unknown
  /** Bundle path of `node`. */
  tokens: Segment[]
  /** Below a `$ref` node that was not followed: json-ref-resolver did not crawl there, its refMap has no entry. */
  inside: boolean
  /** Set when the walk ends at a failed reference. */
  end: { readonly located: Located; readonly early: boolean } | undefined
}

/** Ends the walk at `at`; `early` when Spectral gives up there with the requested path as missing. */
const endAt = (walker: Walker, at: Located, early: boolean): false => {
  walker.end = { located: at, early }
  return false
}

/**
 * A failed external reference. Spectral's refMap has an entry for it: when its document was loaded, the walk ends at
 * the deepest existing node of the pointer there; otherwise at the closest node of the requested path in the document
 * being walked.
 */
const endExternal = (context: OriginContext, walker: Walker, document: string, tokens: readonly string[]): false => {
  const loaded = context.state.documents.get(document)
  if (loaded !== undefined)
    return endAt(walker, { document, path: tokens.slice(0, existingDepth(loaded.data, tokens)) }, false)
  const current = located(context, walker.tokens, false).document
  const depth = existingDepth(documentOf(context, current).data, walker.path)
  return endAt(walker, { document: current, path: walker.path.slice(0, depth) }, true)
}

/**
 * A failed local reference. A pointer through raw members (`failedTargets: "raw"`) is followed; a missing pointer
 * ends the walk at its deepest existing node, as json-ref-resolver records it in the refMap anyway.
 */
const jumpLocal = (context: OriginContext, walker: Walker, tokens: readonly string[]): boolean => {
  let value = context.data
  let inside = false
  for (const token of tokens) {
    if (!isObjectLike(value) || !hasOwn(value, token)) {
      const depth = existingDepth(context.data, tokens)
      return endAt(walker, located(context, tokens.slice(0, depth), false), false)
    }
    inside ||= isRef(value)
    value = getProp(value, token)
  }
  walker.tokens = [...tokens]
  walker.node = value
  walker.inside = inside
  return true
}

/** Tokens as json-ref-resolver decodes them: a bad `%` escape stays as written; `undefined` without a leading `/`. */
const tokensOf = (pointer: string, tokens: readonly string[] | undefined): readonly string[] | undefined =>
  tokens ?? (pointer.startsWith("/") ? fromPointer(`#${pointer}`) : undefined)

const jumpFailed = (context: OriginContext, walker: Walker, ref: string): boolean => {
  const parsed = parseRef(ref, context.state.entryId)
  const tokens = tokensOf(parsed.pointer, parsed.tokens)
  if (parsed.filePath !== context.state.entryId) return endExternal(context, walker, parsed.filePath, tokens ?? [])
  // a pointer without a leading `/` never reaches the refMap
  return tokens !== undefined && jumpLocal(context, walker, tokens)
}

/** Follows the reference at the walker's node, unless it was kept on a cycle or json-ref-resolver did not crawl it. */
const jump = (context: OriginContext, resolution: GraphResolution, walker: Walker): boolean => {
  const node = walker.node
  if (walker.inside || !isRef(node) || resolution.cut.has(node)) return false
  const site = resolution.graph.siteOf(node)
  // the graph crawled every reference node the walk can reach outside `$ref` members
  /* v8 ignore next */
  if (site === undefined) return false
  if (site.target === undefined) return jumpFailed(context, walker, refOf(node))
  walker.tokens = [...site.target.tokens]
  walker.node = site.target.node
  return true
}

const hop = (context: OriginContext, resolution: GraphResolution, walker: Walker): void => {
  let hops = 0
  while (hops < MAX_HOPS && jump(context, resolution, walker)) hops++
}

const newWalker = (context: OriginContext, path: JsonPath): Walker => ({
  path,
  node: context.data,
  tokens: [],
  inside: false,
  end: undefined,
})

/** The walker's state after some segments of a path (before the references there are followed). */
interface Step {
  readonly node: unknown
  /** Its tokens: the first `length` of this array (the walk only appends to an array it did not replace). */
  readonly tokens: Segment[]
  readonly length: number
  readonly inside: boolean
}

/**
 * The segments of the last path walked on a resolution and the state after each: the next path continues after the
 * prefix they share (results and memo hits come in walk order, so consecutive paths share most of their segments).
 */
interface Trail {
  readonly path: Segment[]
  readonly steps: Step[]
}

const trails = new WeakMap<GraphResolution, Trail>()

/** The walker set to the state after the longest prefix of its path the last walk shares; the trail, cut there. */
const resume = (context: OriginContext, resolution: GraphResolution, walker: Walker): Trail => {
  let trail = trails.get(resolution)
  if (trail === undefined) {
    trail = { path: [], steps: [{ node: context.data, tokens: [], length: 0, inside: false }] }
    trails.set(resolution, trail)
  }
  const path = walker.path
  let common = 0
  while (common < path.length && common < trail.path.length && trail.path[common] === path[common]) common++
  trail.path.length = common
  trail.steps.length = common + 1
  const step = itemAt(trail.steps, common)
  step.tokens.length = step.length
  walker.node = step.node
  walker.tokens = step.tokens
  walker.inside = step.inside
  return trail
}

/**
 * Walks the segments of the walker's path, following references before each; false when the walk stops early. The
 * walker's tokens are shared with the trail: a caller that keeps them copies them.
 */
const consume = (context: OriginContext, resolution: GraphResolution, walker: Walker): boolean => {
  const path = walker.path
  const trail = resume(context, resolution, walker)
  for (let i = trail.path.length; i < path.length; i++) {
    const segment = itemAt(path, i)
    hop(context, resolution, walker)
    if (walker.end !== undefined || !isObjectLike(walker.node) || !hasOwn(walker.node, segment)) return false
    walker.inside ||= isRef(walker.node)
    walker.node = getProp(walker.node, segment)
    walker.tokens.push(segment)
    trail.path.push(segment)
    trail.steps.push({ node: walker.node, tokens: walker.tokens, length: walker.tokens.length, inside: walker.inside })
  }
  return true
}

const followReferences = (context: OriginContext, resolution: GraphResolution, path: JsonPath): Walker => {
  const walker = newWalker(context, path)
  if (consume(context, resolution, walker)) hop(context, resolution, walker)
  return walker
}

/** Where the node at a path of the resolved tree is written; `null` where Spectral's mapping gives up. */
export const resolvedOrigin = (
  context: OriginContext,
  resolution: GraphResolution,
  path: JsonPath,
): InventoryOrigin | null => {
  const closest = existingDepth(resolution.resolved, path)
  const crossing = crossesRef(context.entry.data, path, closest)
  // Spectral's mapping gives up where the walk fails (see crossesRef)
  /* v8 ignore next */
  if (crossing === undefined) return null
  if (crossing === null) {
    const depth = existingDepth(context.entry.data, path)
    return { document: context.entry, path: path.slice(0, depth), missing: path.slice(depth) }
  }
  if (context.entry.source === null) return null
  const walker = followReferences(context, resolution, path)
  const origin = walker.end?.located ?? located(context, [...walker.tokens], false)
  const missing =
    walker.end?.early === true
      ? path.slice(origin.path.length)
      : crossing.rest === 0
        ? []
        : path.slice(lastIndexOf(path, itemAt(path, closest - 1)) + 1)
  return { document: documentOf(context, origin.document), path: origin.path, missing }
}

/**
 * Where the raw walk of the entry along a place meets a `$ref`: `inside` when it fails at one before the place's end
 * (`crossesRef` gives `rest > 0` below the place), `end` when the place is a `$ref` written alone (`rest > 0` below it,
 * `rest === 0` at it), `undefined` when the place is written in the entry.
 */
const refCrossing = (raw: unknown, path: JsonPath): "inside" | "end" | undefined => {
  let piece = raw
  for (const segment of path) {
    if (!isObjectLike(piece) || !hasOwn(piece, segment)) return isRef(piece) ? "inside" : undefined
    piece = getProp(piece, segment)
  }
  return isRef(piece) && Object.keys(piece).length === 1 ? "end" : undefined
}

const failures = new WeakMap<GraphResolution, boolean>()

/** A reference of the bundle failed: the walk can end early, where the mapping reads the whole requested path. */
const hasFailures = (resolution: GraphResolution): boolean => {
  let failed = failures.get(resolution)
  if (failed === undefined) {
    failed = resolution.graph.sites.some((site) => site.kind === "ref" && site.target === undefined)
    failures.set(resolution, failed)
  }
  return failed
}

/** The resolved node at a place is a `$ref` kept as written (a cycle): its `$ref` member walks differently. */
const keptRef = (resolved: unknown, path: JsonPath): boolean => {
  let node = resolved
  for (const segment of path) node = isObjectLike(node) ? getProp(node, segment) : undefined
  return isObjectLike(node) && hasOwn(node, "$ref")
}

/**
 * A key of a place of the resolved tree such that the origin of every path below it (`resolvedOrigin` of the place
 * followed by any relative path) depends only on the key and the relative path: the walk's state after the place and
 * the references there (bundle tokens, whether it is below a `$ref` member) and, when the `$ref` is crossed inside the
 * place, its last segment, which the missing members read when the relative path does not exist. `undefined` where the mapping can
 * read more of the place: no source, the place written in the entry, failed references, a `$ref` kept on a cycle, a
 * walk that stops inside the place.
 */
export const resolvedPlaceKey = (
  context: OriginContext,
  resolution: GraphResolution,
  path: JsonPath,
): string | undefined => {
  if (context.entry.source === null || hasFailures(resolution)) return undefined
  const crossing = refCrossing(context.entry.data, path)
  if (crossing === undefined || keptRef(resolution.resolved, path)) return undefined
  const walker = newWalker(context, path)
  if (!consume(context, resolution, walker)) return undefined
  // the walk below the place, and at it, starts by following the references there
  hop(context, resolution, walker)
  return JSON.stringify([walker.tokens, walker.inside, crossing === "inside" ? itemAt(path, path.length - 1) : null])
}
