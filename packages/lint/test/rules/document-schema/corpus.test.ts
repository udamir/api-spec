// Corpus differential of `document-schema`'s type-tree variant under the Redocly profile against Redocly CLI 2.87.0's
// `struct` (rule, file, pointer, message): the corpus documents as they are, and mutated copies of them (members
// removed, retyped, renamed or added at seeded places), where every structural problem the type trees know about
// occurs. A sample by default, every corpus document with FAST_LINT_FULL=1.

import { readFileSync, writeFileSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import type { LintResult, Ruleset } from "../../../src/core/index.ts"
import { parseDocument } from "../../../src/parse/index.ts"
import { CORPUS, corpusDocuments, FULL } from "../corpus.ts"
import {
  compiled,
  differences,
  fromResult,
  hasRedocly,
  lintFile,
  runRedocly,
  type Problem,
} from "../native-c4c/support.ts"
import { mutate } from "./mutate.ts"

const RULES = { struct: "error" } as const

/**
 * Explained differences (rule, file, pointer, message keys): references Redocly fetches from the network that the
 * bundle refuses (D-06) and documents Redocly reads that the bundle does not.
 */
const known = (problem: Problem): string | undefined => {
  if (problem.file.includes("https:")) return "remote reference (D-06)"
  return undefined
}

const lintAll = async (ruleset: Ruleset, list: readonly string[]): Promise<LintResult[]> => {
  const results: LintResult[] = []
  for (const file of list) results.push(...(await lintFile(ruleset, file)))
  return results
}

const unique = (problems: readonly Problem[]): Problem[] => [
  ...new Map(problems.map((problem) => [JSON.stringify(problem), problem])).values(),
]

const compare = async (list: readonly string[]) => {
  const { ruleset } = await compiled("redocly", RULES)
  const actual = (await lintAll(ruleset, list)).map(fromResult).filter((problem) => problem.rule === "struct")
  const expected = unique(runRedocly(list, RULES).filter((problem) => problem.rule === "struct"))
  const { missing, extra } = differences(expected, actual)
  return {
    expected: expected.length,
    actual: actual.length,
    missing: missing.filter((problem) => known(problem) === undefined),
    extra: extra.filter((problem) => known(problem) === undefined),
    explained: [...missing, ...extra].filter((problem) => known(problem) !== undefined).length,
  }
}

const singleFiles = (): string[] => corpusDocuments().filter((name) => !name.startsWith("multi/"))

describe.skipIf(!hasRedocly)("document-schema (type tree) on the corpus", () => {
  it("equals Redocly's struct on the corpus documents", async () => {
    const outcome = await compare(corpusDocuments().map((name) => `${CORPUS}/${name}`))
    console.log(JSON.stringify({ ...outcome, missing: outcome.missing.length, extra: outcome.extra.length }))
    expect({ missing: outcome.missing, extra: outcome.extra }).toEqual({ missing: [], extra: [] })
  }, 600_000)

  it("equals Redocly's struct on mutated corpus documents", async () => {
    const dir = mkdtempSync(join(tmpdir(), "struct-mutated-"))
    const copies = FULL ? 4 : 1
    const list: string[] = []
    for (const [index, name] of singleFiles().entries())
      for (let copy = 0; copy < copies; copy++) {
        const data = parseDocument(readFileSync(`${CORPUS}/${name}`, "utf8"), name).data
        const file = join(dir, `${index}-${copy}.json`)
        writeFileSync(file, JSON.stringify(mutate(data, index * 100 + copy, 40)))
        list.push(file)
      }
    const outcome = await compare(list)
    console.log(JSON.stringify({ ...outcome, missing: outcome.missing.length, extra: outcome.extra.length }))
    expect(outcome.expected).toBeGreaterThan(100)
    expect({ missing: outcome.missing, extra: outcome.extra }).toEqual({ missing: [], extra: [] })
  }, 1_200_000)
})
