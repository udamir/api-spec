// Records Redocly CLI 2.87.0's problems of the C4a rules on a set of documents, one run per document and rule (a rule
// that throws fails Redocly's whole run of the document, so each rule runs alone; such failures are recorded):
// - the reference corpus (every single-file document and every split's entry) → `redocly-corpus.json.gz`;
// - with `--crafted`, the hand-written documents of `fixtures/native-meta/crafted` (`x-webhooks`, markdown, servers,
//   security of every version) → `redocly-crafted.json`.
// The differential (`packages/rulesets/test/native-meta.corpus.test.ts`) compares fast-lint's Redocly profile with it.
//
//   node scripts/convert/redocly-meta-corpus.ts [--crafted] [corpus directory]

import { mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { gzipSync } from "node:zlib"
import { runRedoclyChecked, type Problem } from "./redocly-cli.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const FIXTURES = join(ROOT, "packages/rulesets/test/fixtures/native-meta")
const CRAFTED = process.argv.includes("--crafted")
const argument = process.argv.slice(2).find((arg) => !arg.startsWith("--"))
const DIR = CRAFTED
  ? join(FIXTURES, "crafted")
  : (argument ?? process.env["FAST_LINT_CORPUS"] ?? resolve(ROOT, "../speclint-poc/corpus/cache"))

export const REDOCLY_IDS = [
  "info-contact",
  "info-license",
  "info-license-strict",
  "tag-description",
  "tags-alphabetical",
  "no-duplicated-tag-names",
  "operation-tag-defined",
  "operation-singular-tag",
  "operation-description",
  "operation-summary",
  "parameter-description",
  "no-unsafe-markdown",
  "no-empty-servers",
  "no-server-example.com",
  "no-server-trailing-slash",
  "no-undefined-server-variable",
  "no-server-variables-empty-enum",
  "security-defined",
  "security-scopes-defined",
]

const corpusDocuments = (): string[] => {
  const single = readdirSync(DIR).filter((name) => /^(oas|aas)-.*\.(ya?ml|json)$/.test(name))
  const multi = readdirSync(join(DIR, "multi")).flatMap((dir) =>
    readdirSync(join(DIR, "multi", dir))
      .filter((name) => /^openapi\.(ya?ml|json)$/.test(name))
      .map((name) => `multi/${dir}/${name}`),
  )
  return [...single, ...multi].sort()
}

const documents = CRAFTED
  ? readdirSync(DIR)
      .filter((name) => name.endsWith(".yaml"))
      .sort()
  : corpusDocuments()

const configOf = (id: string): string => `${JSON.stringify({ extends: [], rules: { [id]: "error" } })}\n`

const WORK = mkdtempSync(join(tmpdir(), "redocly-meta-record-"))
const byDocument: Record<string, Problem[]> = {}
/** Rules Redocly failed on, by document, with its error ("Cannot read properties of null"). */
const failures: Record<string, Record<string, string>> = {}
for (const document of documents) {
  byDocument[document] = REDOCLY_IDS.flatMap((id) => {
    const { problems, failed } = runRedoclyChecked(DIR, [document], configOf(id), WORK)
    if (failed !== undefined) (failures[document] ??= {})[id] = failed
    return problems.map(({ start: _start, ...problem }) => problem)
  })
}
const data = { redocly: "2.87.0", rules: REDOCLY_IDS, failures, documents: byDocument }
if (CRAFTED) writeFileSync(join(FIXTURES, "redocly-crafted.json"), `${JSON.stringify(data, null, 1)}\n`)
else writeFileSync(join(FIXTURES, "redocly-corpus.json.gz"), gzipSync(`${JSON.stringify(data)}\n`, { level: 9 }))
const total = Object.values(byDocument).reduce((sum, list) => sum + list.length, 0)
console.log(`${Object.keys(byDocument).length} documents, ${total} problems; failures ${JSON.stringify(failures)}`)
