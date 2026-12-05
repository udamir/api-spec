// Compact storage of the documents that test files derive from a shared base document (IBM's root document,
// Baloise's base-openapi.yml): a fixture document is `{ "base": name, "patch": [...] }`, where `bases/<name>.json`
// holds the base value and `patch` is a list of JSON Patch operations (`add`, `remove`, `replace`, RFC 6902
// subset). The linted text is `JSON.stringify(apply(base, patch), null, 2)`. A document without a useful base
// is `{ "json": value }`, the text being `JSON.stringify(value, null, 2)`. The converter checks that the
// encoding reproduces the exact text Spectral linted and stores the text itself otherwise.

import { mkdirSync } from "node:fs"
import { join } from "node:path"

import { writeJson } from "./rulesets-shared-oracle.ts"

type Value = unknown
type Operation =
  | { readonly op: "add" | "replace"; readonly path: string; readonly value: Value }
  | { readonly op: "remove"; readonly path: string }

export type StoredDocument =
  | string
  | { readonly json: Value }
  | { readonly base: string; readonly patch: readonly Operation[] }

const isObject = (v: Value): v is Record<string, Value> => typeof v === "object" && v !== null && !Array.isArray(v)
const pointer = (path: string, key: string | number): string =>
  `${path}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`
const same = (a: Value, b: Value): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Patching keeps the base's key order and appends added keys: the new order must be exactly that. */
const orderCompatible = (a: Record<string, Value>, b: Record<string, Value>): boolean => {
  const kept = Object.keys(a).filter((k) => k in b)
  const added = Object.keys(b).filter((k) => !(k in a))
  return same(Object.keys(b), [...kept, ...added])
}

const diffObject = (a: Record<string, Value>, b: Record<string, Value>, path: string, ops: Operation[]): void => {
  for (const key of Object.keys(a)) if (!(key in b)) ops.push({ op: "remove", path: pointer(path, key) })
  for (const key of Object.keys(a)) if (key in b) diff(a[key], b[key], pointer(path, key), ops)
  for (const key of Object.keys(b)) if (!(key in a)) ops.push({ op: "add", path: pointer(path, key), value: b[key] })
}

const diff = (a: Value, b: Value, path: string, ops: Operation[]): void => {
  if (same(a, b)) return
  if (isObject(a) && isObject(b) && orderCompatible(a, b)) diffObject(a, b, path, ops)
  else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length)
    a.forEach((item, i) => diff(item, b[i], pointer(path, i), ops))
  else ops.push({ op: "replace", path, value: b })
}

const decode = (segment: string): string => segment.replace(/~1/g, "/").replace(/~0/g, "~")

/** Applies a patch made by `diff` (the later fixture runner needs the same few lines). */
export const applyPatch = (base: Value, patch: readonly Operation[]): Value => {
  let root: Value = structuredClone(base)
  for (const op of patch) {
    if (op.path === "") {
      if (op.op !== "remove") root = structuredClone(op.value)
      continue
    }
    const segments = op.path.slice(1).split("/").map(decode)
    const last = segments.pop() ?? ""
    const parent = segments.reduce<Value>((node, key) => (node as Record<string, Value>)[key], root) as Record<
      string,
      Value
    >
    if (op.op === "remove") delete parent[last]
    else parent[last] = structuredClone(op.value)
  }
  return root
}

export class DocumentStore {
  readonly #bases: ReadonlyMap<string, Value>

  constructor(bases: Readonly<Record<string, Value>>) {
    this.#bases = new Map(Object.entries(bases).map(([name, value]) => [name, JSON.parse(JSON.stringify(value))]))
  }

  /** The smallest exact encoding of a JSON text Spectral linted. */
  encode(text: string): StoredDocument {
    let parsed: Value
    try {
      parsed = JSON.parse(text)
    } catch {
      return text
    }
    if (JSON.stringify(parsed, null, 2) !== text) return text
    let best: StoredDocument = { json: parsed }
    let size = JSON.stringify(parsed).length
    for (const [name, base] of this.#bases) {
      const patch: Operation[] = []
      diff(base, parsed, "", patch)
      const length = JSON.stringify(patch).length
      if (length >= size || JSON.stringify(applyPatch(base, patch), null, 2) !== text) continue
      best = { base: name, patch }
      size = length
    }
    return best
  }

  write(dir: string): void {
    mkdirSync(join(dir, "bases"), { recursive: true })
    for (const [name, value] of this.#bases) writeJson(join(dir, "bases", `${name}.json`), value)
  }
}
