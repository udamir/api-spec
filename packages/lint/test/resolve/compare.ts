// Test support: differential comparison of a bundle + inventory against Spectral's DocumentInventory.

import type { AssociatedItem, JsonPath } from "../../src/core/index.ts"
import { decodePointer } from "@stoplight/json"
import { bundle, createInventory, type Inventory } from "../../src/resolve/index.ts"
import {
  parseWithSpectral,
  readText,
  spectralInventory,
  type SpectralInventory,
  type SpectralItem,
} from "./spectral.ts"

export interface Comparison {
  name: string
  files: number
  treeEqual: boolean
  difference?: string | undefined
  /** Paths of the resolved tree compared. */
  mapped: number
  /** Differences explained by Spectral's pointer encoding of keys with URI-special characters. */
  keyEncoding: number
  /** Differences where the resolved trees differ (cross-file cycle cut points). */
  cutPoints: number
  /** Unexplained differences. */
  mismatches: string[]
  /** `invalid-ref` messages (sorted) of both. */
  errors: { spectral: string[]; ours: string[] }
  /** `invalid-ref` results whose path or source differ, except Spectral's known attribution bugs. */
  errorLocations: string[]
  graph: { missing: string[]; extra: string[] }
  timing: { spectral: number; ours: number }
}

export const openInventory = async (file: string, root?: string): Promise<Inventory> => {
  const entry = parseWithSpectral(await readText(file), file)
  const unit = await bundle(entry, {
    readFile: readText,
    parse: parseWithSpectral,
    ...(root === undefined ? {} : { root }),
  })
  return createInventory(unit)
}

/** Structural equality, cycle-safe (shared subtrees are compared once per pair). */
export const deepEqual = (a: unknown, b: unknown, seen = new WeakMap<object, WeakSet<object>>()): boolean => {
  if (a === b) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const pairs = seen.get(a)
  if (pairs?.has(b)) return true
  if (pairs) pairs.add(b)
  else seen.set(a, new WeakSet([b]))
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  const rb = b as Record<string, unknown>
  for (const key of ka) {
    if (!Object.hasOwn(b, key) || !deepEqual((a as Record<string, unknown>)[key], rb[key], seen)) return false
  }
  return true
}

/** Path of the first structural difference, or `undefined`. */
export const firstDifference = (
  a: unknown,
  b: unknown,
  path: string[] = [],
  seen = new Set<unknown>(),
): string[] | undefined => {
  if (a === b || seen.has(a)) return undefined
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return path
  seen.add(a)
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length || ka.some((key) => !Object.hasOwn(b, key)))
    return [...path, `{${ka.join(",")}} vs {${kb.join(",")}}`]
  for (const key of ka) {
    const found = firstDifference(
      (a as Record<string, unknown>)[key],
      (b as Record<string, unknown>)[key],
      [...path, key],
      seen,
    )
    if (found) return found
  }
  return undefined
}

/** Paths of a tree (sampled evenly, at most `max`), not descending into a node already on the current path. */
export const samplePaths = (data: unknown, max: number): string[][] => {
  const out: string[][] = []
  const onPath = new Set<unknown>()
  const walk = (value: unknown, path: string[]): void => {
    if (out.length >= max * 20) return
    out.push(path)
    if (value === null || typeof value !== "object" || onPath.has(value) || path.length >= 14) return
    onPath.add(value)
    for (const [key, child] of Object.entries(value)) walk(child, [...path, key])
    onPath.delete(value)
  }
  walk(data, [])
  const step = Math.max(1, Math.floor(out.length / max))
  return out.filter((_, i) => i % step === 0)
}

const URI_SPECIAL = /[^A-Za-z0-9_.~-]/

const keyOf = (source: string | null | undefined, path: readonly (string | number)[]): string =>
  `${source ?? "null"}#${path.map(String).join("/")}`

const graphSet = (nodes: string[]): Set<string> => new Set(nodes.map((node) => decodePointer(node)))

interface RefError {
  message: string
  path: JsonPath
  source?: string
}

const location = (error: RefError | undefined): string =>
  error === undefined ? "none" : `${error.source ?? ""}#${error.path.map(String).join("/")}`

/**
 * Spectral's known attribution bugs: an invalid pointer is reported at `$ref` of the root, a missing pointer in another
 * file at the pointer's path in the entry, and errors found while resolving a referenced document carry the source of
 * the document that referenced it.
 */
const isSpectralAttributionBug = (spectral: RefError, ours: RefError): boolean =>
  (spectral.message.endsWith("JSON pointer is invalid") && spectral.path.join("/") === "$ref") ||
  / does not exist @ '/.test(spectral.message) ||
  (spectral.source !== ours.source && spectral.path.join("/") === ours.path.join("/"))

const errorLocations = (spectral: readonly RefError[], ours: readonly RefError[]): string[] => {
  const byMessage = new Map(ours.map((error) => [error.message, error]))
  return spectral.flatMap((error) => {
    const mine = byMessage.get(error.message)
    if (mine !== undefined && (location(mine) === location(error) || isSpectralAttributionBug(error, mine))) return []
    return [`${error.message}\n  spectral ${location(error)}\n  ours     ${location(mine)}`]
  })
}

const MISSING = "x-fast-lint-missing"

const itemKey = (item: SpectralItem | AssociatedItem | null): string =>
  item === null ? "null" : `${keyOf(item.document.source, item.path)} missing ${item.missingPropertyPath.join("/")}`

/** True when the difference is Spectral's pointer encoding of a key with URI-special characters. */
const isKeyEncoding = (a: SpectralItem | null, b: AssociatedItem | null): boolean => {
  if (a === null || b === null || a.document.source !== b.document.source) return false
  const aPath = a.path.map(String)
  const bPath = b.path.map(String)
  return (
    bPath.length > aPath.length &&
    aPath.every((segment, i) => segment === bPath[i]) &&
    URI_SPECIAL.test(bPath[aPath.length] ?? "")
  )
}

const compareMapping = (spectral: SpectralInventory, ours: Inventory, result: Comparison, samples: number): void => {
  const view = ours.view()
  for (const sample of samplePaths(spectral.resolved, samples)) {
    for (const path of [sample, [...sample, MISSING]]) {
      result.mapped++
      const a = spectral.findAssociatedItemForPath(path, true)
      const b = view.findAssociatedItemForPath(path, true)
      if (itemKey(a) === itemKey(b)) continue
      if (isKeyEncoding(a, b)) result.keyEncoding++
      else if (!result.treeEqual) result.cutPoints++
      else result.mismatches.push(`${path.join("/")}\n  spectral ${itemKey(a)}\n  ours     ${itemKey(b)}`)
    }
  }
  // the unresolved tree is the bundle; Spectral sees the entry only, so compare nodes written in the entry
  for (const sample of samplePaths(ours.unresolved, samples)) {
    if (!ours.bundle.isEntryOrigin(sample)) continue
    for (const path of [sample, [...sample, MISSING]]) {
      result.mapped++
      const a = spectral.findAssociatedItemForPath(path, false)
      const b = view.findAssociatedItemForPath(path, false)
      if (itemKey(a) !== itemKey(b))
        result.mismatches.push(`unresolved ${path.join("/")}\n  spectral ${itemKey(a)}\n  ours     ${itemKey(b)}`)
    }
  }
}

/** Compares bundle + inventory of `file` with Spectral's inventory of the original files. */
export const compareWithSpectral = async (file: string, name: string, samples = 1500): Promise<Comparison> => {
  let start = performance.now()
  const spectral = await spectralInventory(file)
  const spectralMs = performance.now() - start
  start = performance.now()
  const ours = await openInventory(file, "/")
  const resolved = ours.resolved
  const oursMs = performance.now() - start
  const result: Comparison = {
    name,
    files: Object.keys(spectral.referencedDocuments).length + 1,
    treeEqual: deepEqual(spectral.resolved, resolved),
    mapped: 0,
    keyEncoding: 0,
    cutPoints: 0,
    mismatches: [],
    errors: {
      spectral: (spectral.errors ?? []).map((error) => error.message).sort(),
      ours: ours.bundle.referenceErrors.map((error) => error.message).sort(),
    },
    errorLocations: errorLocations(spectral.errors ?? [], ours.bundle.referenceErrors),
    graph: { missing: [], extra: [] },
    timing: { spectral: spectralMs, ours: oursMs },
  }
  if (!result.treeEqual) result.difference = firstDifference(spectral.resolved, resolved)?.join("/")
  compareMapping(spectral, ours, result, samples)
  const expected = graphSet(spectral.graph?.overallOrder() ?? [])
  const actual = graphSet(ours.view().graph?.overallOrder() ?? [])
  // a document root is also listed as `source#`
  result.graph.missing = [...expected].filter((node) => !actual.has(node) && !actual.has(node.replace(/#$/, "")))
  // definitions hoisted by the bundle count as referenced; they are not written in the entry
  const hoisted = `${file}#/`
  result.graph.extra = [...actual].filter(
    (node) =>
      !expected.has(node) &&
      !(node.startsWith(hoisted) && !ours.bundle.isEntryOrigin(node.slice(hoisted.length).split("/"))),
  )
  return result
}
