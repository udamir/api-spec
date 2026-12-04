// Redocly CLI 2.87.0's unit tests of `struct`, converted (`convert-redocly-tests.ts`): each case's document is linted
// with its `redocly.yaml` rules compiled from the catalog with the native implementations (Redocly profile), and the
// `struct` problems (rule, pointer, message) must equal Redocly CLI's.

import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { compiled, differences, fromResult, lintFile, type RuleSetting } from "../native-c4c/support.ts"
import type { StructCase } from "./convert-redocly-tests.ts"

const CASES: readonly StructCase[] = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../fixtures/redocly-document-schema/cases.json"), "utf8"),
) as StructCase[]

const REDOCLY_SRC = resolve(import.meta.dirname, "../../../../../fast-linter-test-corpus/redocly-cli/packages/core/src")

/** Cases whose difference is explained. */
const ARAZZO = "Arazzo: the type-tree variant has no Arazzo trees yet (stage C9)"
const MARKDOWN =
  "a $ref to a Markdown file: Redocly reads it as a string, the bundle reads JSON and YAML objects only (resolver deviation)"
const KNOWN: Readonly<Record<string, string>> = {
  "struct#17": ARAZZO,
  "struct#18": ARAZZO,
  "struct#19": ARAZZO,
  "struct#20": ARAZZO,
  "struct#21": ARAZZO,
  "struct#25": ARAZZO,
  "struct#26": ARAZZO,
  "struct/referenceableScalars#58": MARKDOWN,
  "struct/referenceableScalars#98": MARKDOWN,
}

const placed = (test: StructCase): string => {
  const dir = mkdtempSync(join(tmpdir(), "struct-case-"))
  if (test.fixtures !== null && existsSync(join(REDOCLY_SRC, test.fixtures)))
    cpSync(join(REDOCLY_SRC, test.fixtures), join(dir, "fixtures"), { recursive: true })
  const file = join(dir, "foobar.yaml")
  writeFileSync(file, test.document)
  return file
}

describe("Redocly's unit tests of struct", () => {
  it("has the converted cases", () => {
    expect(CASES.length).toBe(99)
    expect(CASES.filter((test) => test.expected.length > 0).length).toBe(50)
  })

  for (const [index, test] of CASES.entries()) {
    const id = `${test.file.replace(/^.*__tests__\//, "").replace(".test.ts", "")}#${index}`
    it(`${id}: ${test.name}`, async () => {
      const { ruleset } = await compiled("redocly", { struct: (test.rules["struct"] ?? "error") as RuleSetting })
      const file = placed(test)
      const actual = (await lintFile(ruleset, file)).map(fromResult).filter((problem) => problem.rule === "struct")
      const { missing, extra } = differences(
        test.expected.map((problem) => ({ ...problem, file })),
        actual,
      )
      const differs = missing.length > 0 || extra.length > 0
      expect(differs ? (KNOWN[id] ?? JSON.stringify({ missing, extra })) : "identical").toBe(
        differs ? KNOWN[id] : "identical",
      )
    })
  }
})
