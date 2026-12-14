// The document differential of the YAML parser: the adapters' `parseYaml` and `redoclyLocator` (over
// `src/parse/spectral-yaml/`) against their e0d0fb4 versions over yaml-ast-parser (`yaml-legacy/`). Compared: the data
// (key order and shared objects included: every object is numbered on first sight), every parser diagnostic as is, the
// node count, `hasRefs`, the range and key range of every path of the data with `closest` false and true plus missing
// children, the key order of every object, and Redocly's positions of every path with and without `onKey`.

import { isDeepStrictEqual } from "node:util"
import type { JsonPath } from "../../src/core/index.ts"
import { redoclyLocator } from "../../src/parse/redocly-locate.ts"
import type { TextDocument } from "../../src/parse/types.ts"
import { parseYaml } from "../../src/parse/yaml.ts"
import { redoclyLocator as legacyRedoclyLocator } from "./yaml-legacy/redocly-locate.ts"
import { parseYaml as legacyParseYaml } from "./yaml-legacy/yaml.ts"

/** The data as lines: each object or array numbered on first sight, so shared values and cycles compare too. */
const shape = (doc: TextDocument): string[] => {
  const ids = new Map<object, number>()
  const out: string[] = []
  const stack: [unknown, JsonPath][] = [[doc.data, []]]
  while (stack.length > 0) {
    const [value, path] = stack.pop() as [unknown, JsonPath]
    if (typeof value !== "object" || value === null) {
      out.push(`${JSON.stringify(path)} ${typeof value} ${Object.is(value, -0) ? "-0" : String(value)}`)
      continue
    }
    const known = ids.get(value)
    if (known !== undefined) {
      out.push(`${JSON.stringify(path)} -> #${known}`)
      continue
    }
    ids.set(value, ids.size)
    const keys = Array.isArray(value) ? value.map((_, i) => i) : (doc.keyOrder?.(path) ?? Object.keys(value))
    out.push(
      `${JSON.stringify(path)} #${ids.size - 1} ${Array.isArray(value) ? "array" : "object"} ${JSON.stringify(keys)}`,
    )
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i] as string | number
      stack.push([Reflect.get(value, key), [...path, key]])
    }
  }
  return out
}

/** Every path of the data (each object once: shared and cyclic values are not entered again). */
const pathsOf = (data: unknown, limit: number): JsonPath[] => {
  const out: JsonPath[] = []
  const seen = new Set<object>()
  const stack: [unknown, JsonPath][] = [[data, []]]
  while (stack.length > 0 && out.length < limit) {
    const [value, path] = stack.pop() as [unknown, JsonPath]
    out.push(path)
    if (typeof value !== "object" || value === null || seen.has(value)) continue
    seen.add(value)
    const keys = Object.keys(value)
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i] as string
      stack.push([Reflect.get(value, key), [...path, Array.isArray(value) ? Number(key) : key]])
    }
  }
  return out
}

export interface Difference {
  readonly what: string
  readonly detail: string
}

/**
 * The outcome of a call: its value, or the error it threw. Any RangeError is one outcome: callers (the library's
 * `document-too-deep`) tell them apart from other errors by class only; the e0d0fb4 walk overflows the stack where
 * the new one reports an alias that expands into itself.
 */
const attempt = <T>(run: () => T): T | string => {
  try {
    return run()
  } catch (error) {
    if (error instanceof RangeError) return "throws RangeError"
    return `throws ${(error as Error).constructor.name}: ${(error as Error).message}`
  }
}

const firstLine = (a: readonly string[], b: readonly string[]): string => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return `${String(a[i])} | ${String(b[i])}`
  return "-"
}

const compareParsed = (ours: TextDocument, theirs: TextDocument, limit: number, out: Difference[]): void => {
  const a = shape(theirs)
  const b = shape(ours)
  if (!isDeepStrictEqual(a, b)) out.push({ what: "data", detail: firstLine(a, b) })
  if (!isDeepStrictEqual(theirs.diagnostics, ours.diagnostics)) {
    out.push({
      what: "diagnostics",
      detail: `${JSON.stringify(theirs.diagnostics).slice(0, 400)} | ${JSON.stringify(ours.diagnostics).slice(0, 400)}`,
    })
  }
  if (theirs.nodeCount !== ours.nodeCount)
    out.push({ what: "nodeCount", detail: `${theirs.nodeCount} | ${ours.nodeCount}` })
  if (theirs.index.hasRefs !== ours.index.hasRefs) out.push({ what: "hasRefs", detail: "" })
  for (const path of pathsOf(theirs.data, limit)) {
    for (const probe of [path, [...path, "~missing"], [...path, 9999]]) {
      for (const closest of [false, true]) {
        const left = JSON.stringify([
          attempt(() => theirs.locate(probe, closest)),
          attempt(() => theirs.locateKey?.(probe, closest)),
        ])
        const right = JSON.stringify([
          attempt(() => ours.locate(probe, closest)),
          attempt(() => ours.locateKey?.(probe, closest)),
        ])
        if (left !== right) {
          out.push({ what: "range", detail: `${JSON.stringify(probe)} ${String(closest)}: ${left} | ${right}` })
          return
        }
      }
    }
  }
}

const compareRedocly = (text: string, limit: number, paths: readonly JsonPath[], out: Difference[]): void => {
  const theirs = attempt(() => legacyRedoclyLocator(text))
  const ours = attempt(() => redoclyLocator(text))
  if (typeof theirs === "string" || typeof ours === "string") {
    if (theirs !== ours) out.push({ what: "redocly", detail: `${String(theirs)} | ${String(ours)}` })
    return
  }
  for (const path of paths.slice(0, limit)) {
    for (const probe of [path, [...path, "~missing"]]) {
      for (const onKey of [false, true]) {
        const left = JSON.stringify(attempt(() => theirs(probe, onKey)))
        const right = JSON.stringify(attempt(() => ours(probe, onKey)))
        if (left !== right) {
          out.push({ what: "redocly", detail: `${JSON.stringify(probe)} ${String(onKey)}: ${left} | ${right}` })
          return
        }
      }
    }
  }
}

/** The differences between the two implementations on one text (`limit`: paths per document). */
export const compareYaml = (text: string, source: string | null, limit = Infinity): Difference[] => {
  const out: Difference[] = []
  const theirs = attempt(() => legacyParseYaml(text, source))
  const ours = attempt(() => parseYaml(text, source))
  if (typeof theirs === "string" || typeof ours === "string") {
    if (theirs !== ours)
      out.push({
        what: "parse",
        detail: `${typeof theirs === "string" ? theirs : "ok"} | ${typeof ours === "string" ? ours : "ok"}`,
      })
  } else {
    compareParsed(ours, theirs, limit, out)
  }
  const paths = typeof theirs === "string" ? [[]] : pathsOf(theirs.data, limit)
  compareRedocly(text, limit, paths, out)
  return out
}
