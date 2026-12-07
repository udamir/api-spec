// Gate `check-walk` (design chapter 16 §16.3.4, §16.8.2): a snapshot of the tree walk's node digest per corpus
// document, so any change to a kind tree or the walk is a reviewed diff. Until stage T7 the gate compared the walk with
// the model crawl, node by node; the model crawl left the engine in T7, and the walk the last comparison passed on
// (c56a94f: 0 differences) is the snapshot's origin. Per document the snapshot holds the number of (kind, labels,
// path, scope) nodes the walk meets, the SHA-256 of their sequence and the count per kind, so a reviewer sees which
// kinds moved. Documents: OpenAPI and AsyncAPI (speclint-poc's corpus, the multi-file bundles included), Arazzo (the
// third-party test corpus), ProtoAPI (the PoC's protoapi documents) and GraphAPI (the GraphQL corpus of TG).
//
//   node --conditions=source scripts/check-walk.ts [filter] [--kernel json-crawl] [--update]
//
// `--kernel json-crawl` drives the same compiled program and walker with the published json-crawl 1.3.0's `syncCrawl`
// (the conformance test of TR-04, `scripts/json-crawl-kernel.ts`): its digests must be the snapshot's. `--update`
// rewrites the snapshot (`scripts/walk-digests.json`) from the walk; review its diff. Corpus directories:
// FAST_LINT_CORPUS, FAST_LINT_TEST_CORPUS, FAST_LINT_PROTOAPI (a missing one is skipped with a note).

import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join, relative, resolve } from "node:path"
import { parseDocument, parseGraphql } from "../src/parse/index.ts"
import { defineRule, toPointer, type NodeView } from "../src/core/index.ts"
import { runTree, Sink, treeRule } from "../src/engine/tree/index.ts"
import { builtinTree } from "../src/kinds/index.ts"
import { detectFormats, treeKey } from "../src/model/index.ts"
import { bundle } from "../src/resolve/index.ts"
import { jsonCrawlWalk, rootFollowsSkipped } from "./json-crawl-kernel.ts"

const ROOT = resolve(import.meta.dirname, "..")
const GH = resolve(ROOT, "../../..")
const SNAPSHOT = join(ROOT, "scripts", "walk-digests.json")
const CORPUS = process.env["FAST_LINT_CORPUS"] ?? join(GH, "speclint-poc/corpus/cache")
const TEST_CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? join(GH, "fast-linter-test-corpus")
const PROTOAPI = process.env["FAST_LINT_PROTOAPI"] ?? join(GH, "rules-design-poc/corpus")
const GRAPHQL_SUMMARY = join(ROOT, "test/graphql-parity/fixtures/corpus/summary.json")

const args = process.argv.slice(2)
const kernelIndex = args.indexOf("--kernel")
const KERNEL = kernelIndex < 0 ? "own" : args[kernelIndex + 1]
const UPDATE = args.includes("--update")
const filterArg = args.find((arg, i) => !arg.startsWith("--") && (kernelIndex < 0 || i !== kernelIndex + 1))
const FILTER = filterArg === undefined ? undefined : new RegExp(filterArg)

/** A document of the corpus: its key in the snapshot (corpus and path within it) and its file. */
interface Unit {
  readonly key: string
  readonly file: string
}

/** What the snapshot holds per document. */
interface Digest {
  readonly nodes: number
  readonly sha256: string
  readonly kinds: Readonly<Record<string, number>>
}

const listDir = (dir: string, pattern: RegExp): string[] =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => pattern.test(name))
        .sort()
        .map((name) => join(dir, name))
    : []

const walkFiles = (dir: string, pattern: RegExp): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir)
        .sort()
        .flatMap((name) => {
          const path = join(dir, name)
          if (name === "node_modules" || name.startsWith(".")) return []
          return statSync(path).isDirectory() ? walkFiles(path, pattern) : pattern.test(name) ? [path] : []
        })

const isArazzo = (file: string): boolean => /^arazzo:/m.test(readFileSync(file, "utf8"))

/** The GraphQL corpus's schema files (the pins of `graphql-parity`). */
const graphqlFiles = (): string[] => {
  const summary: unknown = JSON.parse(readFileSync(GRAPHQL_SUMMARY, "utf8"))
  const files = typeof summary === "object" && summary !== null && "files" in summary ? summary.files : []
  return (Array.isArray(files) ? files : []).flatMap((entry: { name?: unknown; path?: unknown }) =>
    typeof entry.name === "string" && typeof entry.path === "string" ? [join(TEST_CORPUS, entry.name, entry.path)] : [],
  )
}

const unitsOf = (corpus: string, root: string, files: readonly string[]): Unit[] =>
  files.map((file) => ({ key: `${corpus}/${relative(root, file)}`, file }))

const units = (): Unit[] => {
  const multi = join(CORPUS, "multi")
  const all = [
    ...unitsOf("corpus", CORPUS, [
      ...listDir(CORPUS, /^(oas|aas)-.*\.(ya?ml|json)$/),
      ...(existsSync(multi)
        ? readdirSync(multi)
            .sort()
            .map((name) => join(multi, name, "openapi.json"))
        : []),
    ]),
    ...unitsOf(
      "test-corpus",
      TEST_CORPUS,
      ["arazzo-examples", "redocly-cli/tests/e2e/lint", "vacuum/model/test_files/arazzo"].flatMap((dir) =>
        walkFiles(join(TEST_CORPUS, dir), /\.ya?ml$/).filter(isArazzo),
      ),
    ),
    ...unitsOf("test-corpus", TEST_CORPUS, graphqlFiles()),
    ...unitsOf("protoapi", PROTOAPI, listDir(PROTOAPI, /\.protoapi\.json$/)),
  ]
  for (const dir of [CORPUS, TEST_CORPUS, PROTOAPI]) if (!existsSync(dir)) console.log(`skipped (missing): ${dir}`)
  return all.filter((unit) => existsSync(unit.file) && (FILTER === undefined || FILTER.test(unit.key)))
}

const load = async (file: string): Promise<unknown> => {
  const text = readFileSync(file, "utf8")
  if (file.endsWith(".graphql")) return (await parseGraphql(text, file)).data
  const document = parseDocument(text, file)
  const bundled = await bundle(document, {
    readFile: (uri) => (/^https?:/i.test(uri) ? Promise.reject(new Error("remote")) : readFile(uri, "utf8")),
    parse: (source, uri) => parseDocument(source, uri, { referenced: true }),
  })
  return bundled.document.data
}

const line = (node: NodeView): string =>
  `${node.kind} [${node.labels.join(",")}] ${toPointer(node.path)} ${node.scope ?? "-"}`

/**
 * The digest of the walk of a document: every node of every kind of its kind tree, in walk order (none for a document
 * without a kind tree, an unknown version).
 */
const digestOf = (data: unknown): Digest => {
  const tree = builtinTree(treeKey(detectFormats(data)))
  const hash = createHash("sha256")
  if (tree === undefined) return { nodes: 0, sha256: hash.digest("hex"), kinds: {} }
  const kinds: Record<string, number> = {}
  let nodes = 0
  const probe = treeRule(
    defineRule({
      id: "probe",
      severity: "hint",
      kinds: [...tree.kinds.keys()],
      once: false,
      visit: (node: NodeView) => {
        hash.update(`${line(node)}\n`)
        kinds[node.kind] = (kinds[node.kind] ?? 0) + 1
        nodes++
      },
    }),
  )
  const input = { rules: [probe], tree, root: data, sink: new Sink(), sinkTree: "model-raw" as const }
  if (KERNEL === "json-crawl") jsonCrawlWalk(input)
  else runTree(input)
  const sorted = Object.fromEntries(Object.entries(kinds).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  return { nodes, sha256: hash.digest("hex"), kinds: sorted }
}

const readSnapshot = (): Readonly<Record<string, Digest>> =>
  existsSync(SNAPSHOT) ? (JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Record<string, Digest>) : {}

/** The kinds whose counts differ, as `kind before → after`. */
const kindChanges = (before: Digest, after: Digest): string[] =>
  [...new Set([...Object.keys(before.kinds), ...Object.keys(after.kinds)])]
    .filter((kind) => before.kinds[kind] !== after.kinds[kind])
    .map((kind) => `${kind} ${before.kinds[kind] ?? 0} → ${after.kinds[kind] ?? 0}`)

const report = (key: string, before: Digest | undefined, after: Digest): void => {
  if (before === undefined) return console.log(`${key}: not in the snapshot (${after.nodes} nodes)`)
  const changes = kindChanges(before, after)
  console.log(`${key}: ${before.nodes} → ${after.nodes} nodes; ${changes.join(", ") || "same kinds, other order"}`)
}

const main = async (): Promise<number> => {
  const snapshot = readSnapshot()
  const next: Record<string, Digest> = UPDATE && FILTER !== undefined ? { ...snapshot } : {}
  let nodes = 0
  let failures = 0
  const found = units()
  for (const unit of found) {
    const digest = digestOf(await load(unit.file))
    next[unit.key] = digest
    nodes += digest.nodes
    const before = snapshot[unit.key]
    if (before !== undefined && before.sha256 === digest.sha256) continue
    failures++
    report(unit.key, before, digest)
  }
  if (UPDATE) writeFileSync(SNAPSHOT, `${JSON.stringify(next, null, 2)}\n`)
  const skipped = KERNEL === "json-crawl" ? `, ${rootFollowsSkipped} root targets not followable` : ""
  const verdict = UPDATE ? "snapshot written" : `${failures} with differences`
  console.log(`check-walk (${KERNEL} kernel): ${found.length} documents, ${nodes} nodes, ${verdict}${skipped}`)
  return UPDATE ? 0 : failures
}

process.exitCode = (await main()) > 0 ? 1 : 0
