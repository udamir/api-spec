// Converts Redocly CLI 2.87.0's unit tests of `struct` (packages/core/src/rules/**/__tests__, MIT) into fixtures:
// each `it(...)` block with one inline YAML document (`parseYamlToDocument(outdent`...`)`, or a `source` passed to
// the tests' `validateDoc`/`lintDoc` helpers) whose rules include `struct` becomes a case; its expected problems are
// Redocly CLI's on that document and configuration (the same version as the tests). A document the test places next to
// its `fixtures` directory gets a copy of it. The number of `struct` problems of the block's inline snapshot is kept as
// a cross-check (`snapshot`, null when the block has none).
//
//   node --conditions=source packages/rulesets/test/document-schema/convert-redocly-tests.ts
//
// Writes packages/rulesets/test/fixtures/redocly-document-schema/cases.json.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { runRedocly, type Problem } from "../native-c4c/support.ts"

const REDOCLY_SRC = resolve(
  import.meta.dirname,
  "../../../../../../fast-linter-test-corpus/redocly-cli/packages/core/src",
)
const OUT = resolve(import.meta.dirname, "../fixtures/redocly-document-schema")

const FILES = [
  "common/__tests__/struct.test.ts",
  "async3/__tests__/struct.test.ts",
  "oas3/__tests__/struct/struct.test.ts",
  "oas3/__tests__/struct/callbacks.test.ts",
  "oas3/__tests__/struct/info.test.ts",
  "oas3/__tests__/struct/operation.test.ts",
  "oas3/__tests__/struct/paths.test.ts",
  "oas3/__tests__/struct/referenceableScalars.test.ts",
  "oas3/__tests__/struct/servers.test.ts",
  "oas2/__tests__/struct/info.test.ts",
  "oas2/__tests__/struct/operation.test.ts",
  "oas2/__tests__/struct/paths.test.ts",
  "oas2/__tests__/struct/referenceableScalars.test.ts",
]

const outdent = (text: string): string => {
  const lines = text
    .replace(/^\n/, "")
    .replace(/\n[ \t]*$/, "")
    .split("\n")
  const indent = Math.min(
    ...lines.filter((line) => line.trim() !== "").map((line) => /^ */.exec(line)?.[0].length ?? 0),
  )
  return lines
    .map((line) => line.slice(indent))
    .join("\n")
    .replaceAll("\\`", "`")
    .replaceAll("\\$", "$")
}

/** The balanced `{...}` starting at `start`. */
const balanced = (text: string, start: number): string | undefined => {
  let depth = 0
  let quote: string | undefined
  for (let i = start; i < text.length; i++) {
    const ch = text[i] ?? ""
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

export interface StructCase {
  readonly file: string
  readonly name: string
  readonly document: string
  /** The test's `fixtures` directory is next to the document (relative to the Redocly sources). */
  readonly fixtures: string | null
  readonly rules: Readonly<Record<string, unknown>>
  readonly snapshot: number | null
  readonly expected: readonly Omit<Problem, "file">[]
}

const literal = (block: string, at: number): Record<string, unknown> | undefined => {
  const text = balanced(block, at)
  try {
    // oxlint-disable-next-line no-new-func, typescript/no-implied-eval -- an object literal of the test source
    return new Function(`return (${String(text)})`)() as Record<string, unknown>
  } catch {
    return undefined
  }
}

/** The rules of a block: `createConfig({ rules })`, or the helper's second argument (default `struct: error`). */
const rulesOf = (block: string): Record<string, unknown> | undefined => {
  const config = /createConfig\(\s*\{/.exec(block)
  if (config !== null) return literal(block, config.index + config[0].length - 1)?.["rules"] as Record<string, unknown>
  const helper = /(?:validateDoc|lintDoc)\(\s*source\s*(,\s*\{)?/.exec(block)
  if (helper === null) return undefined
  if (helper[1] === undefined) return { struct: "error" }
  return literal(block, helper.index + helper[0].length - 1)
}

const documentOf = (block: string): { text: string; fixtures: boolean } | undefined => {
  const parsed = [...block.matchAll(/parseYamlToDocument\(\s*outdent`([\s\S]*?)`\s*,\s*([^)]+)\)/g)]
  if (parsed.length === 1) return { text: parsed[0]?.[1] ?? "", fixtures: (parsed[0]?.[2] ?? "").includes("__dirname") }
  const sources = [...block.matchAll(/const source = outdent`([\s\S]*?)`;/g)]
  return sources.length === 1 ? { text: sources[0]?.[1] ?? "", fixtures: false } : undefined
}

const cases: StructCase[] = []
const skipped: Record<string, number> = {}
const skip = (reason: string): void => {
  skipped[reason] = (skipped[reason] ?? 0) + 1
}

for (const file of FILES) {
  const text = readFileSync(join(REDOCLY_SRC, "rules", file), "utf8")
  for (const block of `\n${text}`.split(/\n\s*(?:it|test)\(/).slice(1)) {
    const name = /^['"`](.*?)['"`]/.exec(block)?.[1] ?? "?"
    const document = documentOf(block)
    const rules = rulesOf(block)
    if (document === undefined || document.text.includes("${")) {
      skip("no single literal document")
      continue
    }
    if (rules === undefined || !Object.hasOwn(rules, "struct")) {
      skip("struct not configured")
      continue
    }
    const snapshots = [...block.matchAll(/toMatchInlineSnapshot\(`([\s\S]*?)`\)/g)]
    const shot = snapshots.length === 1 ? (snapshots[0]?.[1] ?? "") : undefined
    const structOnly = Object.keys(rules).length === 1
    const snapshot = /toEqual\(\[\]\)/.test(block)
      ? 0
      : shot === undefined
        ? null
        : shot.includes('"ruleId"')
          ? (shot.match(/"ruleId": "struct"/g) ?? []).length
          : structOnly
            ? (shot.match(/"message":/g) ?? []).length
            : null
    const dir = mkdtempSync(join(tmpdir(), "struct-doc-"))
    const fixtures = document.fixtures ? join(dirname(join("rules", file)), "fixtures") : null
    if (fixtures !== null && existsSync(join(REDOCLY_SRC, fixtures)))
      cpSync(join(REDOCLY_SRC, fixtures), join(dir, "fixtures"), { recursive: true })
    const path = join(dir, "foobar.yaml")
    const yaml = outdent(document.text)
    writeFileSync(path, yaml)
    const expected = runRedocly([path], rules as Record<string, never>)
      .filter((problem) => problem.rule === "struct" && problem.file === path)
      .map(({ file: _file, ...rest }) => rest)
    cases.push({ file, name, document: yaml, fixtures, rules, snapshot, expected })
  }
}

mkdirSync(OUT, { recursive: true })
writeFileSync(join(OUT, "cases.json"), `${JSON.stringify(cases, null, 1)}\n`)
// oxlint-disable-next-line no-console -- a script's summary
console.log(`${cases.length} cases, skipped ${JSON.stringify(skipped)}`)
