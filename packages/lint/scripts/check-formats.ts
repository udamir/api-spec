// Gate `check-formats` (stage P-spectral): formats detected on the entry as written equal Spectral's detection on the
// resolved tree wherever `detectableAsWritten` says so, for every format of `@api-spec/lint-model` (Spectral's and the
// others), on the corpus (OpenAPI and AsyncAPI, the multi-file bundles included) and the JSON and YAML documents of
// the test corpus (the format suites, rulesets' fixtures, Arazzo). Counts the documents where it holds.
//
//   node --conditions=source scripts/check-formats.ts [filter]

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { parseDocument } from "@api-spec/lint-adapters"
import * as model from "@api-spec/lint-model"
import { bundle, createInventory, type Bundle } from "@api-spec/lint-resolver"

const GH = resolve(import.meta.dirname, "../../../..")
const CORPUS = process.env["FAST_LINT_CORPUS"] ?? join(GH, "speclint-poc/corpus/cache")
const TEST_CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? join(GH, "fast-linter-test-corpus")
const FILTER = process.argv[2] === undefined ? undefined : new RegExp(process.argv[2])
/** Documents of the test corpus read at most (its JSON and YAML files, in name order). */
const TEST_DOCUMENTS = 20_000
const MAX_SIZE = 4 << 20

const FORMATS = [...model.ALL_FORMATS, model.arazzo1, model.arazzo1_1]

const walkFiles = (dir: string, out: string[]): string[] => {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir).sort()) {
    if (out.length >= TEST_DOCUMENTS) break
    const path = join(dir, name)
    if (name === "node_modules" || name.startsWith(".")) continue
    // a dangling link is no document
    const stat = statSync(path, { throwIfNoEntry: false })
    if (stat?.isDirectory() === true) walkFiles(path, out)
    else if (stat !== undefined && /\.(ya?ml|json)$/.test(name) && stat.size < MAX_SIZE) out.push(path)
  }
  return out
}

const files = (): string[] => {
  const multi = join(CORPUS, "multi")
  return [
    ...(existsSync(CORPUS) ? readdirSync(CORPUS).sort() : [])
      .filter((name) => /\.(ya?ml|json)$/.test(name))
      .map((name) => join(CORPUS, name)),
    ...(existsSync(multi) ? readdirSync(multi).sort() : []).map((name) => join(multi, name, "openapi.json")),
    ...walkFiles(TEST_CORPUS, []),
  ].filter((file) => existsSync(file) && (FILTER === undefined || FILTER.test(file)))
}

const load = async (file: string): Promise<Bundle> =>
  bundle(parseDocument(readFileSync(file, "utf8"), file), {
    readFile: (uri) => (/^https?:/i.test(uri) ? Promise.reject(new Error("remote")) : readFile(uri, "utf8")),
    parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
  })

const names = (data: unknown): string =>
  [...model.detectFormats(data, FORMATS)].map((format) => format.displayName).join(", ")

let documents = 0
let held = 0
let skipped = 0
const failures: string[] = []
for (const file of files()) {
  let bundled: Bundle
  try {
    bundled = await load(file)
  } catch {
    skipped++
    continue
  }
  documents++
  const entry = bundled.entry.data
  if (!model.detectableAsWritten(entry, FORMATS)) continue
  held++
  let resolved: unknown
  try {
    resolved = createInventory(bundled).resolved
  } catch {
    skipped++
    continue
  }
  const expected = names(resolved)
  const actual = names(entry)
  if (expected !== actual) failures.push(`${file}: [${actual}] instead of [${expected}]`)
}
for (const failure of failures.slice(0, 40)) console.log(failure)
console.log(
  `check-formats: ${documents} documents (${skipped} unreadable skipped), detectable as written ${held}, ${failures.length} differences`,
)
if (failures.length > 0 || documents === 0) process.exitCode = 1
