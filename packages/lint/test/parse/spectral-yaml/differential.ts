// The differential of `parse` against its oracle (`legacy/parse.ts`): the data (key order and shared objects
// included: every object numbered on first sight), the diagnostics and syntax errors, `hasRefs`, `size`, and the
// location and key location of every path of the data with `closest` false and true, plus missing children.

import { isDeepStrictEqual } from "node:util"
import { parse } from "../../../src/parse/spectral-yaml/document.ts"
import { legacyParse } from "./legacy/parse.ts"

type Path = (string | number)[]

interface Parsed {
  readonly data: unknown
  keys(value: unknown): readonly string[] | undefined
}

/** The data as lines: each object or array numbered on first sight, so shared values and cycles compare too. */
export const shape = (doc: Parsed): string[] => {
  const ids = new Map<object, number>()
  const out: string[] = []
  const stack: [unknown, Path][] = [[doc.data, []]]
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    const [value, path] = entry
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
    const keys = Array.isArray(value) ? value.map((_, i) => i) : (doc.keys(value) ?? [])
    out.push(
      `${JSON.stringify(path)} #${ids.size - 1} ${Array.isArray(value) ? "array" : "object"} ${JSON.stringify(keys)}`,
    )
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i]!
      stack.push([Reflect.get(value, key), [...path, key]])
    }
  }
  return out
}

/** Every path of the data, each object entered once (shared and cyclic values are not entered again). */
export const pathsOf = (data: unknown, limit: number): Path[] => {
  const out: Path[] = []
  const seen = new Set<object>()
  const stack: [unknown, Path][] = [[data, []]]
  for (let entry = stack.pop(); entry !== undefined && out.length < limit; entry = stack.pop()) {
    const [value, path] = entry
    out.push(path)
    if (typeof value !== "object" || value === null || seen.has(value)) continue
    seen.add(value)
    const keys = Object.keys(value)
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i]!
      stack.push([Reflect.get(value, key), [...path, Array.isArray(value) ? Number(key) : key]])
    }
  }
  return out
}

/** A call's value, or the error it threw (any RangeError is one outcome: callers tell them apart by class). */
export const attempt = <T>(run: () => T): T | string => {
  try {
    return run()
  } catch (error) {
    if (error instanceof RangeError) return "throws RangeError"
    return `throws ${(error as Error).constructor.name}: ${(error as Error).message}`
  }
}

/** yaml-ast-parser hangs on a hex escape cut by the end of the text: both sides get the adapters' padding. */
export const padded = (text: string): string => (/\\[xuU]/.test(text.slice(-32)) ? `${text}${"\n".repeat(9)}` : text)

const first = (a: readonly string[], b: readonly string[]): string => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return `${a[i]} | ${b[i]}`
  return "-"
}

/** The differences of `parse` and its oracle on one text (`limit`: paths per document), as short descriptions. */
export const compareParse = (input: string, limit = Infinity): string[] => {
  const text = padded(input)
  const theirs = attempt(() => legacyParse(text))
  const ours = attempt(() => parse(text))
  if (typeof theirs === "string" || typeof ours === "string") {
    return theirs === ours || (typeof theirs !== "string" && typeof ours !== "string")
      ? []
      : [`parse: ${typeof theirs === "string" ? theirs : "ok"} | ${typeof ours === "string" ? ours : "ok"}`]
  }
  const out: string[] = []
  const a = shape(theirs)
  const b = shape(ours)
  if (!isDeepStrictEqual(a, b)) out.push(`data: ${first(a, b)}`)
  if (!isDeepStrictEqual(theirs.diagnostics, ours.diagnostics))
    out.push(
      `diagnostics: ${JSON.stringify(theirs.diagnostics).slice(0, 300)} | ${JSON.stringify(ours.diagnostics).slice(0, 300)}`,
    )
  if (
    !isDeepStrictEqual(
      theirs.errors,
      ours.errors.map(({ reason, isWarning, line, column, toLineEnd }) => ({
        reason,
        isWarning,
        line,
        column,
        toLineEnd,
      })),
    )
  )
    out.push(`errors: ${JSON.stringify(theirs.errors).slice(0, 300)} | ${JSON.stringify(ours.errors).slice(0, 300)}`)
  if (theirs.size !== ours.size || theirs.hasRefs !== ours.hasRefs)
    out.push(`size/hasRefs: ${theirs.size} ${theirs.hasRefs} | ${ours.size} ${ours.hasRefs}`)
  for (const path of pathsOf(theirs.data, limit)) {
    for (const probe of [path, [...path, "~missing"], [...path, 9999]]) {
      for (const closest of [false, true]) {
        const left = JSON.stringify([
          attempt(() => theirs.locate(probe, closest)),
          attempt(() => theirs.locateKey(probe, closest)),
        ])
        const right = JSON.stringify([
          attempt(() => ours.locate(probe, closest)),
          attempt(() => ours.locateKey(probe, closest)),
        ])
        if (left !== right) return [...out, `locate ${JSON.stringify(probe)} ${closest}: ${left} | ${right}`]
      }
    }
  }
  return out
}
