// Random edits of a parsed value for the `patch` differential: sets of existing and new members and items, inserts
// before a sibling or at an index, deletes, and now and then an edit that must fail (a missing parent, a scalar
// parent, an existing member, the root); and key-order plans (sorted or reversed keys).

import { random } from "../fuzz-inputs.ts"
import type { CliEdit, Plan } from "./cli.ts"

export { random }

const pick = <T>(next: () => number, items: readonly T[]): T => items[Math.floor(next() * items.length)] as T

const STRINGS = [
  "x",
  "Add the x field",
  "yes",
  "1.0",
  "",
  " lead",
  "a: b",
  "it's",
  'say "hi"',
  "line\nbreak\n",
  "keep\n\n",
  "- item",
  "#hash",
  "/properties/x",
  "2026-12-06",
  "é ü",
]

/** A small random JSON value. */
export const randomValue = (next: () => number, depth = 0): unknown => {
  const r = next()
  if (depth > 2 || r < 0.45) return pick(next, [...STRINGS, 0, 1.5, -2, true, false, null, 12])
  if (r < 0.55) return next() < 0.5 ? {} : []
  if (r < 0.8) {
    const out: Record<string, unknown> = {}
    for (let i = Math.floor(next() * 3) + 1; i > 0; i--)
      out[pick(next, ["type", "a", "b", "z", "200", "x y"])] = randomValue(next, depth + 1)
    return out
  }
  return Array.from({ length: Math.floor(next() * 3) + 1 }, () => randomValue(next, depth + 1))
}

const escape = (s: string): string => s.replaceAll("~", "~0").replaceAll("/", "~1")

/** Every container's and node's pointer (up to `limit`), with the container kinds. */
const pointers = (data: unknown, limit: number): { all: string[]; maps: string[]; seqs: string[] } => {
  const all: string[] = []
  const maps: string[] = []
  const seqs: string[] = []
  const stack: [unknown, string][] = [[data, ""]]
  for (let entry = stack.pop(); entry !== undefined && all.length < limit; entry = stack.pop()) {
    const [node, at] = entry
    all.push(at)
    if (typeof node !== "object" || node === null) continue
    ;(Array.isArray(node) ? seqs : maps).push(at)
    const keys = Array.isArray(node) ? node.map((_, i) => String(i)) : Object.keys(node)
    for (const key of keys) stack.push([(node as Record<string, unknown>)[key], `${at}/${escape(key)}`])
  }
  return { all, maps, seqs }
}

const valueAt = (data: unknown, pointer: string): unknown =>
  pointer === ""
    ? data
    : pointer
        .slice(1)
        .split("/")
        .reduce<unknown>(
          (node, s) => (node as Record<string, unknown> | undefined)?.[s.replaceAll("~1", "/").replaceAll("~0", "~")],
          data,
        )

const NEW_KEYS = ["base", "note", "x-new", "a", "0", "10", "type"]

/** One random edit of `data`. */
const edit = (next: () => number, data: unknown, at: ReturnType<typeof pointers>): CliEdit => {
  const r = next()
  if (r < 0.3 && at.all.length > 1) return { op: "set", pointer: pick(next, at.all.slice(1)), value: randomValue(next) }
  if (r < 0.45 && at.maps.length > 0) {
    const map = pick(next, at.maps)
    const keys = Object.keys(valueAt(data, map) as object)
    const before = next() < 0.6 && keys.length > 0 ? pick(next, keys) : next() < 0.5 ? "missing" : undefined
    const pointer = `${map}/${escape(pick(next, NEW_KEYS))}`
    return before === undefined
      ? { op: "insert", pointer, value: randomValue(next) }
      : { op: "insert", pointer, value: randomValue(next), before }
  }
  if (r < 0.55 && at.maps.length > 0)
    return { op: "set", pointer: `${pick(next, at.maps)}/${pick(next, NEW_KEYS)}`, value: randomValue(next) }
  if (r < 0.7 && at.seqs.length > 0) {
    const seq = pick(next, at.seqs)
    const length = (valueAt(data, seq) as unknown[]).length
    const index = next() < 0.3 ? "-" : String(Math.floor(next() * (length + 1)))
    return { op: "insert", pointer: `${seq}/${index}`, value: randomValue(next) }
  }
  if (r < 0.9 && at.all.length > 1) return { op: "delete", pointer: pick(next, at.all.slice(1)) }
  const bad = pick(next, ["/nope/x", "/0/x/y", "", "/-"])
  return pick(next, [
    { op: "set", pointer: `${pick(next, at.all)}/x/y`, value: 1 },
    { op: "insert", pointer: bad, value: 1 },
    { op: "delete", pointer: bad },
  ] satisfies CliEdit[])
}

/** One to four random edits of `data` (later ones may refer to nodes earlier ones removed). */
export const edits = (next: () => number, data: unknown): CliEdit[] => {
  const at = pointers(data, 2000)
  return Array.from({ length: Math.floor(next() * 4) + 1 }, () => edit(next, data, at))
}

/** A key-order plan for every mapping of a value: its keys sorted, or reversed. */
export const planner =
  (reverse: boolean) =>
  (root: unknown): Plan => {
    const plan = new Map<string, readonly string[]>()
    const stack: [unknown, string][] = [[root, ""]]
    for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
      const [node, at] = entry
      if (typeof node !== "object" || node === null) continue
      if (Array.isArray(node)) node.forEach((item, i) => stack.push([item, `${at}/${i}`]))
      else {
        const keys = Object.keys(node).sort()
        plan.set(at, reverse ? keys.toReversed() : keys)
        for (const key of Object.keys(node))
          stack.push([(node as Record<string, unknown>)[key], `${at}/${escape(key)}`])
      }
    }
    return plan
  }
