// Generated documents for the followed walk's gates (`check-followed.ts`, the robustness fuzz): small trees whose
// `$ref`s point at random places of the same document (ancestors, cycles, chains of references, references with
// siblings, pointers through `$ref` objects, missing targets), and `$ref` lattices (each level referencing the next
// twice: 2^n paths over n objects). Deterministic (seeded).

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** mulberry32 */
const random = (seed: number): (() => number) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const KEYS = ["a", "b", "c", "d", "x~y", "p/q"]

const escape = (key: string): string => key.replaceAll("~", "~0").replaceAll("/", "~1")

/** A random tree; `paths` collects every place, for the references. */
const tree = (next: () => number, depth: number, path: string[], paths: string[][]): Json => {
  paths.push(path)
  const roll = next()
  if (depth >= 4 || roll < 0.15) return roll < 0.05 ? null : Math.floor(roll * 100)
  if (roll < 0.3) {
    const items: Json[] = []
    const n = Math.floor(next() * 3)
    for (let i = 0; i < n; i++) items.push(tree(next, depth + 1, [...path, String(i)], paths))
    return items
  }
  const object: Record<string, Json> = {}
  const n = 1 + Math.floor(next() * 3)
  for (let i = 0; i < n; i++) {
    const key = KEYS[Math.floor(next() * KEYS.length)] ?? "a"
    object[key] = tree(next, depth + 1, [...path, key], paths)
  }
  return object
}

const pointer = (path: readonly string[]): string => `#${path.map((key) => `/${escape(key)}`).join("")}`

/** Puts `value` at a random object of the tree (a new member). */
const plant = (next: () => number, root: Json, value: Json): void => {
  let node = root
  for (let depth = 0; depth < 4; depth++) {
    if (node === null || typeof node !== "object" || Array.isArray(node)) break
    const keys = Object.keys(node)
    const key = keys[Math.floor(next() * keys.length)]
    const child = key === undefined ? undefined : node[key]
    if (child === undefined || child === null || typeof child !== "object" || Array.isArray(child) || next() < 0.3)
      break
    node = child
  }
  if (node !== null && typeof node === "object" && !Array.isArray(node)) node[`r${Math.floor(next() * 1000)}`] = value
}

const refTo = (next: () => number, paths: readonly string[][]): Json => {
  const target = paths[Math.floor(next() * paths.length)] ?? []
  const roll = next()
  if (roll < 0.05) return { $ref: "#/missing/place" }
  if (roll < 0.1) return { $ref: "other.json#/a" }
  if (roll < 0.2) return { $ref: pointer(target), description: "sibling" }
  return { $ref: pointer(target) }
}

/** A random document with references. */
const randomDocument = (seed: number): Json => {
  const next = random(seed)
  const paths: string[][] = []
  const root: Json = { a: tree(next, 1, ["a"], paths), b: tree(next, 1, ["b"], paths) }
  const refs = 1 + Math.floor(next() * 6)
  for (let i = 0; i < refs; i++) plant(next, root, refTo(next, paths))
  return root
}

/** A `$ref` lattice: `n` levels, each referencing the next twice. */
const lattice = (n: number): Json => {
  const levels: Record<string, Json> = {}
  for (let i = 0; i < n; i++)
    levels[`l${i}`] =
      i === n - 1
        ? { type: "string", enum: ["x"] }
        : { left: { $ref: `#/levels/l${i + 1}` }, right: { $ref: `#/levels/l${i + 1}` }, description: `level ${i}` }
  return { start: { $ref: "#/levels/l0" }, levels }
}

/** Chains of references: pure loops (no content), chains into loops, chains ending in content. */
const chains = (): [string, Json][] => [
  ["loop-pure", { use: [{ $ref: "#/loop1" }], loop1: { $ref: "#/loop2" }, loop2: { $ref: "#/loop1" } }],
  ["loop-self", { a: { $ref: "#/a" }, b: { x: { $ref: "#/a" } } }],
  ["chain-into-loop", { a: { $ref: "#/b" }, b: { $ref: "#/c" }, c: { $ref: "#/b" }, d: { k: { $ref: "#/a" } } }],
  ["chain-content", { a: { $ref: "#/b" }, b: { $ref: "#/c" }, c: { v: 1 }, d: [{ $ref: "#/a" }] }],
  ["chain-sibling", { a: { $ref: "#/b" }, b: { $ref: "#/a", own: 1 }, c: { $ref: "#/b/own" } }],
]

/** Random documents whose references often point at other references. */
const chainedDocument = (seed: number): Json => {
  const next = random(seed)
  const root: Record<string, Json> = {}
  const n = 2 + Math.floor(next() * 5)
  for (let i = 0; i < n; i++) {
    const roll = next()
    const target = `#/r${Math.floor(next() * n)}`
    root[`r${i}`] = roll < 0.6 ? { $ref: target } : roll < 0.8 ? { v: i, x: { $ref: target } } : { $ref: target, s: i }
  }
  return root
}

/** `count` random documents, reference chains and two lattices. */
export const generatedDocuments = (count: number): [string, Json][] => [
  ...Array.from({ length: count }, (_, i): [string, Json] => [`random-${i}`, randomDocument(i + 1)]),
  ...chains(),
  ...Array.from({ length: Math.ceil(count / 4) }, (_, i): [string, Json] => [`chained-${i}`, chainedDocument(i + 1)]),
  ["lattice-8", lattice(8)],
  ["lattice-12", lattice(12)],
]
