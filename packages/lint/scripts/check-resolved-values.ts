// Gate `check-resolved-values` (design chapter 16 §16.5.4 item 7, stage T3): values by need (`resolved-values.ts` of
// `@api-spec/lint-engine`, the resolved tree materialized from the bundle) equal the resolver's materialized dereference
// (`createInventory(bundle).resolved`), and every place of the tree (up to a bound per document, with a missing member
// below some) maps to the same origin through the bundle path the engine gives (`bundlePath`, then the bundle's
// mapping) as through Spectral's resolved-path mapping (`inventory.origin(path, true)`). Run on the corpus (OpenAPI and
// AsyncAPI, the multi-file bundles included) and the Arazzo documents of the test corpus.
//
//   node --conditions=source scripts/check-resolved-values.ts [filter]

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { parseDocument } from "@api-spec/lint-adapters"
import type { JsonPath } from "@api-spec/lint-core"
import { resolvedValues } from "@api-spec/lint-engine"
import { bundle, createInventory, type Bundle, type InventoryOrigin } from "@api-spec/lint-resolver"

const GH = resolve(import.meta.dirname, "../../../..")
const CORPUS = process.env["FAST_LINT_CORPUS"] ?? join(GH, "speclint-poc/corpus/cache")
const TEST_CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? join(GH, "fast-linter-test-corpus")
const FILTER = process.argv[2] === undefined ? undefined : new RegExp(process.argv[2])
/** Places compared per document. */
const PLACES = 20_000

const walkFiles = (dir: string): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir)
        .sort()
        .flatMap((name) => {
          const path = join(dir, name)
          if (name === "node_modules" || name.startsWith(".")) return []
          return statSync(path).isDirectory() ? walkFiles(path) : /\.ya?ml$/.test(name) ? [path] : []
        })

const files = (): string[] => {
  const multi = join(CORPUS, "multi")
  return [
    ...(existsSync(CORPUS) ? readdirSync(CORPUS).sort() : [])
      .filter((name) => /^(oas|aas)-.*\.(ya?ml|json)$/.test(name))
      .map((name) => join(CORPUS, name)),
    ...(existsSync(multi) ? readdirSync(multi).sort() : []).map((name) => join(multi, name, "openapi.json")),
    ...["arazzo-examples", "redocly-cli/tests/e2e/lint"]
      .flatMap((dir) => walkFiles(join(TEST_CORPUS, dir)))
      .filter((file) => /^arazzo:/m.test(readFileSync(file, "utf8"))),
  ].filter((file) => existsSync(file) && (FILTER === undefined || FILTER.test(file)))
}

const load = async (file: string): Promise<Bundle> =>
  bundle(parseDocument(readFileSync(file, "utf8"), file), {
    readFile: (uri) => (/^https?:/i.test(uri) ? Promise.reject(new Error("remote")) : readFile(uri, "utf8")),
    parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
  })

/** Places of a tree in pre-order (an object once per place), with a missing member below every seventh. */
const placesOf = (tree: unknown): JsonPath[] => {
  const places: JsonPath[] = []
  const stack: [unknown, JsonPath][] = [[tree, []]]
  for (let item = stack.pop(); item !== undefined && places.length < PLACES; item = stack.pop()) {
    const [node, path] = item
    places.push(path)
    if (places.length % 7 === 0) places.push([...path, "missing"])
    if (typeof node === "object" && node !== null)
      for (const key of Object.keys(node).toReversed()) stack.push([Reflect.get(node, key), [...path, key]])
  }
  return places
}

const originKey = (origin: InventoryOrigin | null): string =>
  origin === null ? "null" : JSON.stringify([origin.document.source, origin.path, origin.missing])

let documents = 0
let hosted = 0
let places = 0
const failures: string[] = []
for (const file of files()) {
  const bundled = await load(file)
  const inventory = createInventory(bundled)
  // as the engine runs it: with the reference graph's sites of a bundle of one file, else a scan of the bundle
  const values = resolvedValues(bundled.document.data, bundled.entry.data, () => inventory.referenceSites())
  documents++
  if (inventory.referenceSites() !== undefined) hosted++
  if (!isDeepStrictEqual(values.tree, inventory.resolved)) failures.push(`${file}: the resolved trees differ`)
  for (const path of placesOf(inventory.resolved)) {
    places++
    const expected = originKey(inventory.origin(path, true))
    const actual = originKey(inventory.origin(values.bundlePath(path), false))
    if (expected !== actual) failures.push(`${file} ${path.join("/")}: ${actual} instead of ${expected}`)
  }
}
for (const failure of failures.slice(0, 40)) console.log(failure)
console.log(
  `check-resolved-values: ${documents} documents (${hosted} with the reference graph's sites), ${places} places, ${failures.length} differences (trees and origins)`,
)
if (failures.length > 0 || documents === 0) process.exitCode = 1
