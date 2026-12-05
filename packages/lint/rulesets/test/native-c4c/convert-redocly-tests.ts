// Converts Redocly CLI 2.87.0's unit tests of the C4c rules (packages/core/src/rules/**/__tests__, MIT) into
// fixtures: each `it(...)` block with one inline YAML document (`parseYamlToDocument(outdent`...`)`) and one
// `createConfig({ rules })` becomes a case; its expected problems are Redocly CLI's on that document and
// configuration (the same version as the tests), and the block's inline snapshot or `toEqual([])` is kept as a
// cross-check (`snapshot`: number of problems the test expects, null when it is not in the problem format).
//
//   node --conditions=source packages/rulesets/test/native-c4c/convert-redocly-tests.ts
//
// Writes packages/rulesets/test/fixtures/redocly-c4c/cases.json.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { runRedocly, tempFile, type Problem } from "./support.ts"

const REDOCLY_SRC = resolve(
  import.meta.dirname,
  "../../../../../../fast-linter-test-corpus/redocly-cli/packages/core/src",
)
const OUT = resolve(import.meta.dirname, "../fixtures/redocly-c4c")

/** The test files of the C4c rules' Redocly ids. */
const FILES = [
  "common/__tests__/no-duplicated-enum-values.test.ts",
  "common/__tests__/no-enum-type-mismatch.test.ts",
  "common/__tests__/no-invalid-parameter-examples.test.ts",
  "common/__tests__/no-invalid-schema-examples.test.ts",
  "common/__tests__/no-required-schema-properties-undefined.test.ts",
  "common/__tests__/no-schema-type-mismatch.test.ts",
  "common/__tests__/scalar-property-missing-example.test.ts",
  "oas3/__tests__/no-example-value-and-externalValue.test.ts",
  "oas3/__tests__/no-illogical-composition-keywords.test.ts",
  "oas3/__tests__/no-invalid-media-type-examples.test.ts",
  "oas3/__tests__/no-mixed-number-range-constraints.test.ts",
  "async2/__tests__/channels-kebab-case.test.ts",
  "async2/__tests__/no-channel-trailing-slash.test.ts",
  "async2/__tests__/security-defined.test.ts",
  "async3/__tests__/channels-kebab-case.test.ts",
  "async3/__tests__/no-channel-trailing-slash.test.ts",
  "async3/__tests__/security-defined.test.ts",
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

export interface RedoclyCase {
  readonly file: string
  readonly name: string
  readonly document: string
  readonly rules: Readonly<Record<string, unknown>>
  readonly snapshot: number | null
  readonly expected: readonly Omit<Problem, "file">[]
}

const cases: RedoclyCase[] = []
const skipped: Record<string, number> = {}
const skip = (reason: string): void => {
  skipped[reason] = (skipped[reason] ?? 0) + 1
}

for (const file of FILES) {
  const text = readFileSync(join(REDOCLY_SRC, "rules", file), "utf8")
  for (const block of text.split(/\n\s+(?:it|test)\(/).slice(1)) {
    const name = /^['"`](.*?)['"`]/.exec(block)?.[1] ?? "?"
    const documents = [...block.matchAll(/parseYamlToDocument\(\s*outdent`([\s\S]*?)`\s*,\s*'([^']+)'\s*\)/g)]
    const configs = [...block.matchAll(/createConfig\(\s*\{/g)]
    const snapshots = [...block.matchAll(/toMatchInlineSnapshot\(`([\s\S]*?)`\)/g)]
    const empties = [...block.matchAll(/toEqual\(\[\]\)/g)]
    const documentText = documents[0]?.[1]
    const start = configs[0]?.index
    if (documents.length !== 1 || configs.length !== 1 || documentText === undefined || start === undefined) {
      skip(documents.length === 0 ? "no inline YAML document" : "several documents or configurations")
      continue
    }
    if (documentText.includes("${")) {
      skip("interpolated document")
      continue
    }
    const literal = balanced(block, start + (configs[0]?.[0].length ?? 0) - 1)
    let config: Record<string, unknown>
    try {
      // oxlint-disable-next-line no-new-func, typescript/no-implied-eval -- an object literal of the test source
      config = new Function(`return (${String(literal)})`)() as Record<string, unknown>
    } catch {
      skip("configuration is not a literal")
      continue
    }
    const rules = config["rules"]
    if (typeof rules !== "object" || rules === null || Object.keys(config).some((key) => key !== "rules")) {
      skip("configuration other than rules")
      continue
    }
    const snapshot =
      empties.length > 0 ? 0 : snapshots.length === 1 ? (snapshots[0]?.[1]?.match(/"ruleId":/g) ?? []).length : null
    const document = outdent(documentText)
    const path = tempFile("doc.yaml", document)
    const expected = runRedocly([path], rules as Record<string, never>)
      .filter((problem) => Object.hasOwn(rules, problem.rule))
      .map(({ file: _file, ...rest }) => rest)
    cases.push({ file, name, document, rules: rules as Record<string, unknown>, snapshot, expected })
  }
}

mkdirSync(OUT, { recursive: true })
writeFileSync(join(OUT, "cases.json"), `${JSON.stringify(cases, null, 1)}\n`)
// oxlint-disable-next-line no-console -- a script's summary
console.log(`${cases.length} cases, skipped ${JSON.stringify(skipped)}`)
