// Gate `check-resolved-values`: the resolved tree the engine builds (`resolved-values.ts` of `src/engine`) equals the
// bundle dereferenced by api-ref-bundler (`dereference.ts`), and every place of the tree (up to a bound per document)
// maps to a bundle path (`bundlePath`) that holds the same value: a primitive equal, an object with the same members.
// Run on the corpus (OpenAPI and AsyncAPI, the multi-file bundles included) and the Arazzo documents of the test corpus.
//
//   node --conditions=source scripts/check-resolved-values.ts [filter]

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { parseDocument } from "../src/parse/index.ts"
import { getPath, isObjectLike, type JsonPath } from "../src/core/index.ts"
import { resolvedValues } from "../src/engine/index.ts"
import { bundle, type Bundle } from "../src/resolve/index.ts"
import { dereferenced } from "./dereference.ts"
import { TEST_CORPUS } from "../test/support/siblings.ts"

const GH = resolve(import.meta.dirname, "../../../..")
const CORPUS = process.env["ASPEC_LINT_CORPUS"] ?? join(GH, "speclint-poc/corpus/cache")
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
    parse: (text, uri) => parseDocument(text, uri),
  })

/** Places of a tree in pre-order (an object once per place). */
const placesOf = (tree: unknown): JsonPath[] => {
  const places: JsonPath[] = []
  const stack: [unknown, JsonPath][] = [[tree, []]]
  for (let item = stack.pop(); item !== undefined && places.length < PLACES; item = stack.pop()) {
    const [node, path] = item
    places.push(path)
    if (typeof node === "object" && node !== null)
      for (const key of Object.keys(node).toReversed()) stack.push([Reflect.get(node, key), [...path, key]])
  }
  return places
}

/** A value's shape: a primitive as JSON, an object by its members. */
const shape = (value: unknown): string =>
  isObjectLike(value)
    ? Array.isArray(value)
      ? `[${value.length}]`
      : `{${Object.keys(value).join(",")}}`
    : (JSON.stringify(value) ?? "undefined")

/** The members of an object of the bundle the tree has: the entry's own objects lose the members the bundle hoisted. */
const visible = (value: unknown, tree: unknown): string => {
  if (!isObjectLike(value) || Array.isArray(value) || !isObjectLike(tree) || Array.isArray(tree)) return shape(value)
  return `{${Object.keys(value)
    .filter((key) => Object.hasOwn(tree, key))
    .join(",")}}`
}

let documents = 0
let hosted = 0
let places = 0
const failures: string[] = []
for (const file of files()) {
  const bundled = await load(file)
  // as the engine runs it: with the reference graph's sites of a bundle of one file, else a scan of the bundle
  const values = resolvedValues(bundled.document.data, bundled.entry.data, () => bundled.referenceSites())
  const expected = dereferenced(bundled)
  documents++
  if (bundled.referenceSites() !== undefined) hosted++
  if (!isDeepStrictEqual(values.tree, expected))
    failures.push(`${file}: the resolved tree differs from the dereference`)
  for (const path of placesOf(values.tree)) {
    places++
    const value = getPath(values.tree, path)
    const written = getPath(bundled.document.data, values.bundlePath(path))
    if (shape(value) !== visible(written, value))
      failures.push(`${file} ${path.join("/")}: ${shape(written)} at the bundle path instead of ${shape(value)}`)
  }
}
for (const failure of failures.slice(0, 40)) console.log(failure)
console.log(
  `check-resolved-values: ${documents} documents (${hosted} with the reference graph's sites), ${places} places, ${failures.length} differences (trees and bundle paths)`,
)
if (failures.length > 0 || documents === 0) process.exitCode = 1
