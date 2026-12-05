// Converts Redocly CLI 2.87.0's unit tests of the C4b rules (operations, responses, paths, parameters, spec,
// references, components; `packages/core/src/rules/**/__tests__`) into fixtures: each `it` block with one inline
// YAML document and one `createConfig({ rules })` becomes a case; the expected problems are Redocly CLI's for the
// same document and rules (the oracle, `REDOCLY_TELEMETRY=off`), checked against the block's inline snapshot count.
// Blocks with interpolated documents, several documents, other APIs or no inline document are counted and skipped.
//
//   node scripts/convert/redocly-api-rule-tests.ts [redocly-cli checkout] [redocly binary]
//   → packages/rulesets/test/fixtures/native-api/redocly-rule-tests.json

import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "../..")
const CHECKOUT = process.argv[2] ?? resolve(ROOT, "../../../fast-linter-test-corpus/redocly-cli")
const REDOCLY = process.argv[3] ?? resolve(ROOT, "../../../fast-lint-bench/node_modules/.bin/redocly")
const RULES_DIR = join(CHECKOUT, "packages/core/src/rules")
const OUT = join(ROOT, "rulesets/test/fixtures/native-api/redocly-rule-tests.json")

/** The Redocly ids of the C4b catalog rules: the test files named after them are converted. */
const IDS = [
  "operation-operationId",
  "operation-operationId-unique",
  "operation-operationId-url-safe",
  "operation-parameters-unique",
  "operation-2xx-response",
  "operation-4xx-problem-details-rfc7807",
  "response-contains-header",
  "response-contains-property",
  "request-mime-type",
  "response-mime-type",
  "path-parameters-defined",
  "path-params-defined",
  "no-identical-paths",
  "path-declaration-must-exist",
  "no-path-trailing-slash",
  "path-not-include-query",
  "no-http-verbs-in-paths",
  "paths-kebab-case",
  "path-segment-plural",
  "path-http-verbs-order",
  "boolean-parameter-prefixes",
  "array-parameter-serialization",
  "spec-no-invalid-parameter-combinations",
  "spec-querystring-parameters",
  "no-unresolved-refs",
  "spec-ref-siblings",
  "spec-strict-refs",
  "no-unused-components",
  "component-name-unique",
  "spec-components-invalid-map-name",
  "spec-no-invalid-xml-combinations",
  "spec-discriminator-defaultMapping",
  "spec-no-invalid-additionalOperations",
  "spec-no-invalid-encoding-combinations",
  "spec-no-invalid-tag-parents",
  "spec-example-values",
]

const outdent = (text: string): string => {
  const lines = text
    .replace(/^\n/, "")
    .replace(/\n[ \t]*$/, "")
    .split("\n")
  const indent = Math.min(...lines.filter((l) => l.trim() !== "").map((l) => /^ */.exec(l)?.[0].length ?? 0))
  return lines
    .map((l) => l.slice(indent))
    .join("\n")
    .replaceAll("\\`", "`")
    .replaceAll("\\$", "$")
}

/** The balanced `{...}` starting at `start`. */
const balanced = (text: string, start: number): string | undefined => {
  let depth = 0
  let quote: string | undefined
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (quote !== undefined) {
      if (ch === "\\") i++
      else if (ch === quote) quote = undefined
      continue
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch
    else if (ch === "{") depth++
    else if (ch === "}" && --depth === 0) return text.slice(start, i + 1)
  }
  return undefined
}

interface Expected {
  readonly rule: string
  readonly file: string
  readonly pointer: string
  readonly onKey: boolean
  readonly message: string
}

interface Case {
  readonly source: string
  readonly name: string
  readonly file: string
  readonly document: string
  /** Other files the document references, by path relative to the document. */
  readonly files: Record<string, string>
  readonly rules: Record<string, unknown>
  readonly expected: Expected[]
  readonly snapshot: number | null
}

const skipped: Record<string, number> = {}
const skip = (reason: string): void => {
  skipped[reason] = (skipped[reason] ?? 0) + 1
}

const testFiles = (): string[] =>
  readdirSync(RULES_DIR).flatMap((dir) => {
    const tests = join(RULES_DIR, dir, "__tests__")
    if (!["common", "oas2", "oas3"].includes(dir)) return []
    try {
      return readdirSync(tests)
        .filter((f) => IDS.includes(f.replace(/\.test\.ts$/, "")) || f === "path-params-defined.test.ts")
        .map((f) => join(tests, f))
    } catch {
      return []
    }
  })

const configOf = (block: string): Record<string, unknown> | undefined => {
  const start = /createConfig\(\s*\{/.exec(block)
  if (start === null) return undefined
  const literal = balanced(block, start.index + start[0].length - 1)
  try {
    // oxlint-disable-next-line typescript/no-implied-eval -- the test's object literal, evaluated as written
    return new Function(`return (${literal})`)() as Record<string, unknown>
  } catch {
    return undefined
  }
}

const DOCUMENT = /(?:parseYamlToDocument|\blint)\(\s*outdent`([\s\S]*?)`\s*(?:,\s*([^)]*?))?\s*\)/g
const ADDITIONAL = /absoluteRef:\s*'([^']+)',\s*body:\s*outdent`([\s\S]*?)`/g

/** The file name of a document (the last quoted segment of its name argument; Redocly's default otherwise). */
const fileName = (argument: string | undefined): string => {
  const quoted = /'([^']+)'\s*\)?\s*$/.exec(argument ?? "")?.[1]
  return quoted === undefined ? "foobar.yaml" : (quoted.split("/").at(-1) ?? "foobar.yaml")
}

/** Absolute references to additional documents (`/test.yaml`) become relative to the document's directory. */
const relative = (text: string, names: readonly string[]): string =>
  names.reduce((out, name) => out.replaceAll(`'/${name}`, `'./${name}`).replaceAll(`"/${name}`, `"./${name}`), text)

/** The rules of a block: its `createConfig` or `lintDocumentForTest` literal, else the file-level helper's. */
const rulesOf = (block: string, text: string): Record<string, unknown> | undefined => {
  const forTest = /lintDocumentForTest\(\s*\{/.exec(block)
  if (forTest !== null) {
    const literal = balanced(block, forTest.index + forTest[0].length - 1)
    try {
      // oxlint-disable-next-line typescript/no-implied-eval -- the test's object literal, evaluated as written
      return new Function(`return (${literal})`)() as Record<string, unknown>
    } catch {
      return undefined
    }
  }
  const rules = (configOf(block) ?? (/createConfig\(/.test(block) ? undefined : configOf(text)))?.["rules"]
  return typeof rules === "object" && rules !== null ? (rules as Record<string, unknown>) : undefined
}

/** Fixture files a document names (`./fixtures/ref.yaml`), read from the test's directory. */
const fixtureFiles = (document: string, dir: string): Record<string, string> => {
  const files: Record<string, string> = {}
  for (const match of document.matchAll(/\$ref:\s*['"]?(\.?\/?fixtures\/[^'"#\s]+)/g)) {
    const name = match[1] ?? ""
    try {
      files[name.replace(/^\.\//, "")] = readFileSync(join(dir, name), "utf8")
    } catch {
      // a file the test expects to be missing
    }
  }
  return files
}

const extract = (file: string): Omit<Case, "expected">[] => {
  const text = readFileSync(file, "utf8")
  return text
    .split(/\n\s+(?:it|test)\(/)
    .slice(1)
    .flatMap((block) => {
      const name = /^['"`](.*?)['"`]/.exec(block)?.[1] ?? "?"
      const docs = [...block.matchAll(DOCUMENT)]
      if (docs.length !== 1) {
        skip(docs.length === 0 ? "no inline YAML document" : "several documents")
        return []
      }
      const [, body = "", argument] = docs[0] ?? []
      if (body.includes("${")) {
        skip("interpolated document")
        return []
      }
      if (/^\s*(openrpc|overlay|arazzo):/m.test(body)) {
        skip("another format (OpenRPC, Overlay, Arazzo)")
        return []
      }
      const rules = rulesOf(block, text)
      if (rules === undefined) {
        skip("config is not a literal of rules")
        return []
      }
      const additional = [...block.matchAll(ADDITIONAL)].map(([, ref = "", content = ""]) => [
        ref.replace(/^\//, ""),
        outdent(content),
      ])
      const names = additional.map(([ref = ""]) => ref)
      const files = {
        ...fixtureFiles(body, join(file, "..")),
        ...Object.fromEntries(additional.map(([ref = "", content = ""]) => [ref, relative(content, names)])),
      }
      const snapshot = /toMatchInlineSnapshot\(`([\s\S]*?)`\)/.exec(block)?.[1]
      const count =
        snapshot === undefined
          ? /toEqual\(\[\]\)/.test(block)
            ? 0
            : null
          : (snapshot.match(/"ruleId":/g) ?? []).length
      return [
        {
          source: file.slice(RULES_DIR.length + 1),
          name,
          file: fileName(argument),
          document: relative(outdent(body), names),
          files,
          rules,
          snapshot: count,
        },
      ]
    })
}

interface RedoclyJson {
  readonly problems: readonly {
    readonly ruleId: string
    readonly message: string
    readonly location: readonly {
      readonly source: { readonly ref: string }
      readonly pointer?: string
      readonly reportOnKey?: boolean
    }[]
  }[]
}

const oracle = (item: Omit<Case, "expected">, index: number): Expected[] | undefined => {
  const dir = mkdtempSync(join(tmpdir(), `redocly-case-${index}-`))
  writeFileSync(join(dir, item.file), item.document)
  for (const [name, content] of Object.entries(item.files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  writeFileSync(join(dir, "redocly.yaml"), JSON.stringify({ extends: [], rules: item.rules }))
  const run = spawnSync(REDOCLY, ["lint", "--format", "json", "--max-problems", "100000", item.file], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, REDOCLY_TELEMETRY: "off" },
  })
  if (run.stdout.trim() === "") return undefined
  const json = JSON.parse(run.stdout) as RedoclyJson
  return json.problems.map((problem) => ({
    rule: problem.ruleId,
    file: problem.location[0]?.source.ref ?? "",
    pointer: problem.location[0]?.pointer ?? "",
    onKey: problem.location[0]?.reportOnKey === true,
    // absolute paths of the temporary directory as the fixtures' virtual root
    message: problem.message.replaceAll(realpathSync(dir), "/virtual").replaceAll(dir, "/virtual"),
  }))
}

const cases: Case[] = []
let mismatched = 0
for (const [index, item] of testFiles().flatMap(extract).entries()) {
  const expected = oracle(item, index)
  if (expected === undefined) {
    skip("Redocly CLI cannot lint the document")
    continue
  }
  if (item.snapshot !== null && item.snapshot !== expected.length) mismatched++
  cases.push({ ...item, expected })
}
mkdirSync(join(OUT, ".."), { recursive: true })
writeFileSync(OUT, `${JSON.stringify({ redocly: "2.87.0", cases, skipped }, null, 1)}\n`)
// oxlint-disable-next-line no-console -- converter summary
console.log(
  `${cases.length} cases (${mismatched} with a snapshot count other than the CLI's), skipped ${JSON.stringify(skipped)}`,
)
