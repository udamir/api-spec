// Gate `certification` (design chapter 16 §16.6.2, §16.8.2, stage T4): every certified `given` expression compiled to a
// path tree matches what the query automaton matches (the fallback route, itself nimma's matches by the query
// package's corpus differential): the same (path with segment types, value by identity) set per expression, and per
// expression the same order. Raw trees run the path trees as written; resolved trees run them as `follow: "resolved"`
// path rules on the bundle against the automaton on the resolver's materialized resolved tree (values read there, as
// the tree route's functions read them). Expressions: every `given` of Spectral's `oas` and `asyncapi` rulesets
// (aliases expanded per document, grouped per tree as Spectral's runner groups them) on the corpus, and randomized
// expressions in random groups (zoned and not).
//
//   node --conditions=source scripts/certify.ts [--random N] [filter]

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseDocument } from "@aspec/lint-adapters"
import { isObjectLike, toPointer, type JsonPath, type NodeView, type PathTree, type TreeRule } from "@aspec/lint-core"
import { runTree, Sink } from "@aspec/lint-engine/tree"
import { certify, compileJsonPath, pathTreeOf, QueryPlan, validateJsonPath, type Certified } from "@aspec/lint-query"
import { bundle, createInventory } from "@aspec/lint-resolver"
import { givensFor } from "../query/test/spectral.ts"
import { SpectralValues } from "../engine/src/spectral-values.ts"

const GH = resolve(import.meta.dirname, "../../../..")
const CORPUS = process.env["FAST_LINT_CORPUS"] ?? join(GH, "speclint-poc/corpus/cache")
const args = process.argv.slice(2)
const randomIndex = args.indexOf("--random")
const RANDOM = randomIndex < 0 ? 2000 : Number(args[randomIndex + 1])
const filterArg = args.find((arg, i) => !arg.startsWith("--") && i !== randomIndex + 1)
const FILTER = filterArg === undefined ? undefined : new RegExp(filterArg)

interface Match {
  readonly path: JsonPath
  readonly value: unknown
}

interface Doc {
  readonly name: string
  readonly data: unknown
  readonly resolved: () => unknown
}

const totals = { documents: 0, expressions: 0, certified: 0, matches: 0, differences: 0 }
const reasons = new Map<string, number>()

const automaton = (expressions: readonly string[], data: unknown): Map<string, Match[]> => {
  const out = new Map<string, Match[]>(expressions.map((expression) => [expression, []]))
  new QueryPlan(expressions).run(
    data,
    (index, path, value) => out.get(expressions[index] ?? "")?.push({ path, value }),
    {
      circular: true,
    },
  )
  return out
}

const valueAt = (root: unknown, path: JsonPath): unknown => {
  let value = root
  for (const segment of path) value = isObjectLike(value) ? Reflect.get(value, segment) : undefined
  return value
}

/** The certified expressions of a group as one tree rule each, recording their matches. */
const treeMatches = (
  certified: ReadonlyMap<string, Certified>,
  doc: Doc,
  tree: "resolved" | "unresolved",
): Map<string, Match[]> => {
  const out = new Map<string, Match[]>()
  const values = new SpectralValues({ resolvedTree: doc.resolved, dereferenced: true, bundled: false })
  const rules: TreeRule[] = [...certified].map(([expression, cert], i) => {
    const matches: Match[] = []
    out.set(expression, matches)
    const visit = (node: NodeView): void => {
      const path = node.path
      const value = cert.key ? node.key : tree === "resolved" ? valueAt(doc.resolved(), path) : node.value
      matches.push({ path, value })
    }
    const filter = cert.filter
    const when = filter === undefined ? undefined : (node: NodeView): boolean => values.filter(filter, node, tree)
    const root: PathTree = pathTreeOf(cert, when === undefined ? { visit } : { visit, when })
    return {
      type: "tree",
      name: `e${i}`,
      description: null,
      message: null,
      severity: 1,
      recommended: true,
      formats: null,
      documentationUrl: null,
      rule: { id: `e${i}`, severity: "warn", follow: tree === "resolved" ? "resolved" : "written", once: false },
      options: {},
      families: null,
      versions: null,
      roots: { unknown: [root] },
    }
  })
  runTree({
    rules,
    tree: undefined,
    root: doc.data,
    sink: new Sink(),
    sinkTree: "resolved",
    ...(tree === "resolved" ? { follow: {} } : {}),
  })
  return out
}

const key = (match: Match): string => JSON.stringify(match.path)

const report = (doc: Doc, expression: string, expected: readonly Match[], got: readonly Match[]): void => {
  totals.differences++
  if (totals.differences > 20) return
  const a = new Set(expected.map(key))
  const b = new Set(got.map(key))
  console.log(`${doc.name}: ${expression}: automaton ${expected.length}, tree ${got.length}`)
  for (const m of expected.filter((e) => !b.has(key(e))).slice(0, 2)) console.log(`  - ${toPointer(m.path)}`)
  for (const m of got.filter((g) => !a.has(key(g))).slice(0, 2)) console.log(`  + ${toPointer(m.path)}`)
  const byKey = new Map(got.map((m) => [key(m), m.value]))
  for (const m of expected.filter((e) => b.has(key(e)) && !Object.is(byKey.get(key(e)), e.value)).slice(0, 2))
    console.log(
      `  value at ${toPointer(m.path)}: automaton ${JSON.stringify(m.value)}, tree ${JSON.stringify(byKey.get(key(m)))}`,
    )
}

const same = (expected: readonly Match[], got: readonly Match[]): boolean => {
  if (expected.length !== got.length) return false
  const sorted = (list: readonly Match[]): Match[] => [...list].sort((x, y) => (key(x) < key(y) ? -1 : 1))
  const a = sorted(expected)
  const b = sorted(got)
  return a.every((m, i) => key(m) === key(b[i] ?? m) && Object.is(m.value, b[i]?.value))
}

/** One group on one tree: certify against the whole group's zones, compare each certified expression. */
const checkGroup = (doc: Doc, group: readonly string[], tree: "resolved" | "unresolved"): void => {
  const unique = [...new Set(group)].filter((expression) => validateJsonPath(expression) === null)
  if (unique.length === 0) return
  const plan = new QueryPlan(unique)
  const certified = new Map<string, Certified>()
  for (const expression of unique) {
    const lowered = compileJsonPath(expression)
    const result = certify(lowered, plan.covers(lowered))
    if (typeof result === "string") reasons.set(result, (reasons.get(result) ?? 0) + 1)
    else certified.set(expression, result)
  }
  totals.expressions += unique.length
  totals.certified += certified.size
  const data = tree === "resolved" ? doc.resolved() : doc.data
  const expected = automaton([...certified.keys()], data)
  const got = treeMatches(certified, doc, tree)
  for (const [expression, matches] of expected) {
    totals.matches += matches.length
    const mine = got.get(expression) ?? []
    if (!same(matches, mine)) report(doc, expression, matches, mine)
  }
}

const load = async (file: string): Promise<Doc> => {
  const bundled = await bundle(parseDocument(readFileSync(file, "utf8"), file), {
    readFile: () => Promise.reject(new Error("no file is read")),
    parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
  })
  const inventory = createInventory(bundled)
  return { name: file.split("/").at(-1) ?? file, data: bundled.document.data, resolved: () => inventory.resolved }
}

// ---------------------------------------------------------------------------------------------------------------
// randomized expressions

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

const keysOf = (data: unknown, out: Set<string>, depth = 0): Set<string> => {
  if (depth > 6 || !isObjectLike(data) || out.size > 300) return out
  for (const [k, v] of Object.entries(data)) {
    if (!Array.isArray(data) && /^[A-Za-z_$][\w$-]*$/.test(k)) out.add(k)
    keysOf(v, out, depth + 1)
  }
  return out
}

const FILTERS = [
  "@ && @.type",
  "@.type === 'object'",
  "@property === 'get'",
  "@property !== 'properties' && @ && @.enum",
  "@ && @.$ref",
  "@.in",
  "@ && @.required && @.required.length > 0",
  "@.type && @.type.constructor.name === 'Array'",
  "@string()",
]

const expressionOf = (next: () => number, keys: readonly string[]): string => {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T
  let out = "$"
  const steps = 1 + Math.floor(next() * 4)
  for (let i = 0; i < steps; i++) {
    const deep = next() < 0.25
    const roll = next()
    const prefix = deep ? ".." : "."
    if (roll < 0.45) out += `${prefix}${pick(keys)}`
    else if (roll < 0.6) out += deep ? "..*" : "[*]"
    else if (roll < 0.7) out += `${deep ? ".." : ""}[${pick(keys)},${pick(keys)}]`
    else if (roll < 0.75) out += `${deep ? ".." : ""}[0]`
    else if (roll < 0.9) out += `${deep ? ".." : ""}[?(${pick(FILTERS)})]`
    else out += `${prefix}${pick(keys)}`
  }
  if (next() < 0.1) out += "~"
  return out
}

const randomGroups = (doc: Doc, seed: number, count: number): void => {
  const next = random(seed)
  const keys = [...keysOf(doc.data, new Set())]
  if (keys.length === 0) return
  for (let done = 0; done < count;) {
    const size = 1 + Math.floor(next() * 12)
    const group = Array.from({ length: size }, () => expressionOf(next, keys))
    // a group without a leading deep step has nimma's zones
    checkGroup(doc, group, "unresolved")
    checkGroup(doc, group, "resolved")
    done += size
  }
}

const main = async (): Promise<number> => {
  const files = existsSync(CORPUS)
    ? readdirSync(CORPUS)
        .filter((name) => /^(oas|aas)-.*\.(ya?ml|json)$/.test(name) && (FILTER === undefined || FILTER.test(name)))
        .sort()
    : []
  const perDocument = Math.ceil(RANDOM / Math.max(files.length, 1))
  for (const [i, name] of files.entries()) {
    const file = join(CORPUS, name)
    const doc = await load(file)
    const groups = givensFor(name, doc.data)
    checkGroup(doc, groups.unresolved, "unresolved")
    checkGroup(doc, groups.resolved, "resolved")
    randomGroups(doc, i + 1, perDocument)
    totals.documents++
  }
  const why = [...reasons].map(([reason, n]) => `${reason} ${n}`).join(", ")
  console.log(
    `certification: ${totals.documents} documents, ${totals.expressions} expressions (${totals.certified} certified), ${totals.matches} matches, ${totals.differences} differences; not certified: ${why}`,
  )
  return totals.differences
}

process.exitCode = (await main()) > 0 ? 1 : 0
