// Gate `check-followed` (design chapter 16 §16.5.4, stage T4): the followed walk (`follow: "resolved"` path rules on
// the bundle) meets the nodes of Spectral's resolved tree (the resolver's materialized dereference) at the same paths,
// in the same order, with the same values: primitives equal, objects with the same members (the bundle's object of a
// followed target, the resolved tree's copy); and each node is where its `writtenPath` says on the bundle. Run on the
// corpus (OpenAPI and AsyncAPI, the multi-file bundles included) and on generated documents with `$ref` cycles,
// chains and lattices.
//
//   node --conditions=source scripts/check-followed.ts [filter] [--generated N]

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { parseDocument } from "../src/parse/index.ts"
import { defineRule, isObjectLike, toPointer, type JsonPath, type NodeView, type PathTree } from "../src/core/index.ts"
import { runTree, Sink, treeRule } from "../src/engine/tree/index.ts"
import { bundle, createInventory, type Bundle } from "../src/resolve/index.ts"
import { generatedDocuments } from "../test/support/followed-documents.ts"

const GH = resolve(import.meta.dirname, "../../../..")
const CORPUS = process.env["FAST_LINT_CORPUS"] ?? join(GH, "speclint-poc/corpus/cache")
const args = process.argv.slice(2)
const generatedIndex = args.indexOf("--generated")
const GENERATED = generatedIndex < 0 ? 300 : Number(args[generatedIndex + 1])
const filterArg = args.find((arg, i) => !arg.startsWith("--") && i !== generatedIndex + 1)
const FILTER = filterArg === undefined ? undefined : new RegExp(filterArg)
/** Expanded resolved trees above this many nodes are compared up to it. */
const LIMIT = 3_000_000

const files = (): string[] => {
  if (!existsSync(CORPUS)) return []
  const multi = join(CORPUS, "multi")
  return [
    ...readdirSync(CORPUS)
      .filter((name) => /^(oas|aas)-.*\.(ya?ml|json)$/.test(name))
      .sort()
      .map((name) => join(CORPUS, name)),
    ...(existsSync(multi)
      ? readdirSync(multi)
          .sort()
          .map((name) => join(multi, name, "openapi.json"))
      : []),
  ].filter((file) => existsSync(file) && (FILTER === undefined || FILTER.test(file)))
}

const load = async (file: string): Promise<Bundle> =>
  bundle(parseDocument(readFileSync(file, "utf8"), file), {
    readFile: (uri) => (/^https?:/i.test(uri) ? Promise.reject(new Error("remote")) : readFile(uri, "utf8")),
    parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
  })

const describe = (value: unknown): string => {
  if (!isObjectLike(value)) return JSON.stringify(value) ?? "undefined"
  return Array.isArray(value) ? `[${value.length}]` : `{${Object.keys(value).join(",")}}`
}

const line = (path: JsonPath, value: unknown): string => `${toPointer(path)} ${describe(value)}`

/** The resolved tree in pre-order, every path (a shared object once per path). */
function* expectedOf(resolved: unknown): Generator<string> {
  const stack: { readonly value: unknown; readonly path: JsonPath }[] = [{ value: resolved, path: [] }]
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    yield line(item.path, item.value)
    const { value, path } = item
    if (!isObjectLike(value)) continue
    const keys: (string | number)[] = Array.isArray(value) ? value.map((_, i) => i) : Object.keys(value)
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i] ?? ""
      stack.push({ value: Reflect.get(value, key), path: [...path, key] })
    }
  }
}

const valueAt = (root: unknown, path: JsonPath): unknown => {
  let value = root
  for (const segment of path) value = isObjectLike(value) ? Reflect.get(value, segment) : undefined
  return value
}

/** The followed walk's nodes compared with the expected sequence as they come. */
interface Probe {
  readonly expected: Generator<string>
  count: number
  difference: string | undefined
  readonly misplaced: string[]
}

/**
 * The members of a node the resolved tree has: in a bundle with hoisted members, an object of the entry's own
 * structure (not below a followed `$ref`) has only the members the entry writes.
 */
const visible = (node: NodeView, data: unknown, entry: unknown): unknown => {
  const value = node.value
  if (data === entry || !isObjectLike(value) || Array.isArray(value)) return value
  if (toPointer(node.path) !== toPointer(node.writtenPath)) return value
  const own = valueAt(entry, node.path)
  if (!isObjectLike(own)) return value
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => Object.hasOwn(own, key))
      .map((key) => [key, 0]),
  )
}

const probeTree = (probe: Probe, data: unknown, entry: unknown): PathTree => {
  const visit = (node: NodeView): void => {
    if (probe.count >= LIMIT || probe.difference !== undefined) return
    const got = line(node.path, visible(node, data, entry))
    const wanted = probe.expected.next()
    if (wanted.done === true || wanted.value !== got)
      probe.difference = `at ${probe.count}:\n    resolved ${wanted.value ?? "(end)"}\n    followed ${got}`
    probe.count++
    const written = valueAt(data, node.writtenPath)
    if (written !== node.value && probe.misplaced.length < 3)
      probe.misplaced.push(`${toPointer(node.path)} written ${toPointer(node.writtenPath)}`)
  }
  return { visit, "/*": { visit }, "/**": { "/*": { visit } } }
}

/** The followed walk of the bundle with a probe on every node. */
const followedOf = (
  data: unknown,
  entry: unknown,
  resolved: unknown,
  sites: readonly { readonly location: readonly string[]; readonly ref: string }[] | undefined,
): Probe => {
  const probe: Probe = { expected: expectedOf(resolved), count: 0, difference: undefined, misplaced: [] }
  const rule = treeRule(
    defineRule({
      id: "probe",
      severity: "hint",
      follow: "resolved",
      paths: { unknown: probeTree(probe, data, entry) },
    }),
  )
  runTree({
    rules: [rule],
    tree: undefined,
    root: data,
    sink: new Sink(),
    sinkTree: "model-raw",
    // the reference graph's sites, as the lint passes them (a bundle of one file)
    follow: data === entry ? (sites === undefined ? {} : { sites: () => sites }) : { entry },
  })
  if (probe.difference === undefined && probe.count < LIMIT) {
    const rest = probe.expected.next()
    if (rest.done !== true) probe.difference = `at ${probe.count}: resolved ${rest.value}, followed (end)`
  }
  return probe
}

const check = (name: string, bundled: Bundle): { ok: boolean; nodes: number } => {
  const inventory = createInventory(bundled)
  const probe = followedOf(bundled.document.data, bundled.entry.data, inventory.resolved, inventory.referenceSites())
  if (probe.difference === undefined && probe.misplaced.length === 0) return { ok: true, nodes: probe.count }
  console.log(`${name}: ${probe.count} nodes`)
  if (probe.difference !== undefined) console.log(`  first difference ${probe.difference}`)
  for (const m of probe.misplaced) console.log(`  misplaced ${m}`)
  return { ok: false, nodes: probe.count }
}

const main = async (): Promise<number> => {
  let documents = 0
  let nodes = 0
  let failures = 0
  for (const file of files()) {
    const result = check(file, await load(file))
    documents++
    nodes += result.nodes
    if (!result.ok) failures++
  }
  for (const [name, data] of generatedDocuments(GENERATED)) {
    const bundled = await bundle(parseDocument(JSON.stringify(data), `/generated/${name}.json`), {
      readFile: () => Promise.reject(new Error("no files")),
      parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
    })
    const result = check(name, bundled)
    documents++
    nodes += result.nodes
    if (!result.ok) failures++
  }
  console.log(`check-followed: ${documents} documents, ${nodes} resolved nodes, ${failures} with differences`)
  return failures
}

process.exitCode = (await main()) > 0 ? 1 : 0
