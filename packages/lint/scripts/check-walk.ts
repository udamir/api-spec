// Gate `check-walk` (design chapter 16 §16.3.4, §16.8.2): the tree walk meets the model crawl's (kind, labels, path,
// scope) nodes in the same order, on every document of the corpus: OpenAPI and AsyncAPI (speclint-poc's corpus, the
// multi-file bundles included), Arazzo (the third-party test corpus) and ProtoAPI (the PoC's protoapi documents). A
// probe rule subscribed to every kind of the document's kind tree records each visit; the model's `visit` gives the
// expected sequence. GraphAPI has no model crawl: its walk is pinned by the engine's unit tests.
//
//   node --conditions=source scripts/check-walk.ts [filter] [--kernel json-crawl]
//
// `--kernel json-crawl` drives the same compiled program and walker with json-crawl 1.3's `syncCrawl` (the
// conformance test of TR-04; JSON_CRAWL: the json-crawl 1.3 sources, default the PoC's vendored copy). Corpus
// directories: FAST_LINT_CORPUS, FAST_LINT_TEST_CORPUS, FAST_LINT_PROTOAPI (a missing one is skipped with a note).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parseDocument } from "@aspec/lint-adapters"
import { defineRule, toPointer, type NodeView } from "@aspec/lint-core"
import { runTree, Sink, treeRule } from "@aspec/lint-engine/tree"
import { builtinTree } from "@aspec/lint-kinds"
import { buildModel, detectFormats, treeKey } from "@aspec/lint-model"
import { bundle } from "@aspec/lint-resolver"
import { jsonCrawlWalk, rootFollowsSkipped } from "./json-crawl-kernel.ts"

const GH = resolve(import.meta.dirname, "../../../..")
const CORPUS = process.env["FAST_LINT_CORPUS"] ?? join(GH, "speclint-poc/corpus/cache")
const TEST_CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? join(GH, "fast-linter-test-corpus")
const PROTOAPI = process.env["FAST_LINT_PROTOAPI"] ?? join(GH, "rules-design-poc/corpus")
const JSON_CRAWL = process.env["JSON_CRAWL"] ?? join(GH, "rules-design-poc/vendor/json-crawl-1.3/src/index.ts")

const args = process.argv.slice(2)
const kernelIndex = args.indexOf("--kernel")
const KERNEL = kernelIndex < 0 ? "own" : args[kernelIndex + 1]
const filterArg = args.find((arg, i) => !arg.startsWith("--") && (kernelIndex < 0 || i !== kernelIndex + 1))
const FILTER = filterArg === undefined ? undefined : new RegExp(filterArg)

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

const units = (): string[] => {
  const multi = join(CORPUS, "multi")
  const files = [
    ...listDir(CORPUS, /^(oas|aas)-.*\.(ya?ml|json)$/),
    ...(existsSync(multi)
      ? readdirSync(multi)
          .sort()
          .map((name) => join(multi, name, "openapi.json"))
      : []),
    ...["arazzo-examples", "redocly-cli/tests/e2e/lint", "vacuum/model/test_files/arazzo"].flatMap((dir) =>
      walkFiles(join(TEST_CORPUS, dir), /\.ya?ml$/).filter(isArazzo),
    ),
    ...listDir(PROTOAPI, /\.protoapi\.json$/),
  ]
  for (const dir of [CORPUS, TEST_CORPUS, PROTOAPI]) if (!existsSync(dir)) console.log(`skipped (missing): ${dir}`)
  return files.filter((file) => existsSync(file) && (FILTER === undefined || FILTER.test(file)))
}

const load = async (file: string): Promise<unknown> => {
  const document = parseDocument(readFileSync(file, "utf8"), file)
  const bundled = await bundle(document, {
    readFile: (uri) => (/^https?:/i.test(uri) ? Promise.reject(new Error("remote")) : readFile(uri, "utf8")),
    parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
  })
  return bundled.document.data
}

const line = (kind: string, labels: readonly string[], path: readonly (string | number)[], scope: string | null) =>
  `${kind} [${labels.join(",")}] ${toPointer(path)} ${scope ?? "-"}`

const treeWalk = async (data: unknown, key: string): Promise<string[] | undefined> => {
  const tree = builtinTree(key)
  if (tree === undefined) return undefined
  const got: string[] = []
  const probe = treeRule(
    defineRule({
      id: "probe",
      severity: "hint",
      kinds: [...tree.kinds.keys()],
      once: false,
      visit: (node: NodeView) => void got.push(line(node.kind, node.labels, node.path, node.scope)),
    }),
  )
  const input = { rules: [probe], tree, root: data, sink: new Sink(), sinkTree: "model-raw" as const }
  if (KERNEL === "json-crawl") await jsonCrawlWalk(input, pathToFileURL(JSON_CRAWL).href)
  else runTree(input)
  return got
}

const report = (file: string, expected: readonly string[], got: readonly string[]): void => {
  const a = new Set(expected)
  const b = new Set(got)
  const missing = expected.filter((e) => !b.has(e))
  const extra = got.filter((e) => !a.has(e))
  const first = expected.findIndex((e, i) => e !== got[i])
  console.log(`${file}: model ${expected.length}, walk ${got.length}; missing ${missing.length}, extra ${extra.length}`)
  for (const m of missing.slice(0, 3)) console.log(`  missing ${m}`)
  for (const m of extra.slice(0, 3)) console.log(`  extra   ${m}`)
  if (first >= 0) console.log(`  first order difference at ${first}: ${expected[first]} | ${got[first]}`)
}

const main = async (): Promise<number> => {
  if (KERNEL === "json-crawl" && !existsSync(JSON_CRAWL)) {
    console.log(`check-walk --kernel json-crawl skipped: no json-crawl 1.3 sources at ${JSON_CRAWL}`)
    return 0
  }
  let documents = 0
  let nodes = 0
  let failures = 0
  for (const file of units()) {
    const data = await load(file)
    const formats = detectFormats(data)
    const expected: string[] = []
    buildModel(data, formats).visit(
      (node) => void expected.push(line(node.kind, node.canonical, node.path, node.scope)),
    )
    const got = (await treeWalk(data, treeKey(formats))) ?? []
    documents++
    nodes += expected.length
    if (expected.length === got.length && expected.every((e, i) => e === got[i])) continue
    failures++
    report(file, expected, got)
  }
  const skipped = KERNEL === "json-crawl" ? `, ${rootFollowsSkipped} root targets not followable` : ""
  console.log(
    `check-walk (${KERNEL} kernel): ${documents} documents, ${nodes} nodes, ${failures} with differences${skipped}`,
  )
  return failures
}

process.exitCode = (await main()) > 0 ? 1 : 0
