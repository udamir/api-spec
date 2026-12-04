// Seeded structural mutations of a document for the `struct` differential: members removed, retyped, renamed or
// added, values swapped for references to other places, lists emptied. The version member of the root is kept, so
// both linters still know the document's version.

const KEEP = new Set(["openapi", "swagger", "asyncapi"])

/** A small seeded generator (mulberry32). */
const random = (seed: number): (() => number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Container = Record<string, unknown> | unknown[]

const isContainer = (value: unknown): value is Container => typeof value === "object" && value !== null

const escape = (segment: string): string => segment.replaceAll("~", "~0").replaceAll("/", "~1")

/** Every container of the document with its pointer. */
const containers = (root: unknown): { value: Container; pointer: string }[] => {
  const found: { value: Container; pointer: string }[] = []
  const stack: { value: unknown; pointer: string }[] = [{ value: root, pointer: "#" }]
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const { value, pointer } = item
    if (!isContainer(value)) continue
    found.push({ value, pointer })
    for (const [key, child] of Object.entries(value)) stack.push({ value: child, pointer: `${pointer}/${escape(key)}` })
  }
  return found
}

const VALUES: readonly unknown[] = ["text", 42, 1.5, true, null, [], {}, ["a"], { a: 1 }, -1, "", "bogus"]
const NAMES = ["foo", "x-foo", "descriptin", "$ref", "type", "required", "items", "properties", "in", "name"]

const isRef = (value: unknown): value is { $ref: string } =>
  isContainer(value) && !Array.isArray(value) && typeof value["$ref"] === "string"

const unescape = (segment: string): string => segment.replaceAll("~1", "/").replaceAll("~0", "~")

/** True when following the reference (through references on its path too) comes back to a reference already seen. */
const loops = (root: unknown, ref: unknown, seen: Set<unknown> = new Set()): boolean => {
  if (!isRef(ref)) return false
  if (seen.has(ref)) return true
  seen.add(ref)
  let node = root
  for (const segment of ref.$ref
    .replace(/^#\/?/, "")
    .split("/")
    .filter((item) => item !== "")
    .map(unescape)) {
    if (isRef(node) && loops(root, node, seen)) return true
    if (!isContainer(node)) return false
    node = (node as Record<string, unknown>)[segment]
  }
  return loops(root, node, seen)
}

/** Redocly stops the whole run at a reference loop ("Self-referencing circular pointer"): such references go. */
const breakLoops = (root: unknown): void => {
  for (const { value } of containers(root))
    for (const [key, child] of Object.entries(value))
      if (loops(root, child)) (value as Record<string, unknown>)[key] = {}
}

export const mutate = (document: unknown, seed: number, count: number): unknown => {
  const next = random(seed)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T
  const copy: unknown = structuredClone(document)
  const all = containers(copy)
  for (let i = 0; i < count && all.length > 1; i++) {
    const { value, pointer } = pick(all.slice(1))
    const keys = Object.keys(value).filter((key) => !(pointer === "#" && KEEP.has(key)))
    const key = keys.length > 0 ? pick(keys) : undefined
    const kind = Math.floor(next() * 6)
    if (Array.isArray(value)) {
      if (kind === 0) value.length = 0
      else if (key !== undefined) value[Number(key)] = kind === 1 ? { $ref: pick(all).pointer } : pick(VALUES)
      continue
    }
    if (key === undefined || kind === 0) value[pick(NAMES)] = pick(VALUES)
    else if (kind === 1) Reflect.deleteProperty(value, key)
    else if (kind === 2) value[key] = { $ref: pick(all).pointer }
    else if (kind === 3) {
      value[`${key}s`] = value[key]
      Reflect.deleteProperty(value, key)
    } else value[key] = pick(VALUES)
  }
  breakLoops(copy)
  return copy
}
