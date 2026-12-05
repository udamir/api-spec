// Redocly CLI 2.87.0's own unit tests of the C4a rules (`scripts/convert/redocly-meta-rule-tests.ts`): each case's
// documents linted with its `redocly.yaml` rules compiled from the catalog under the Redocly profile, against Redocly's
// problems (rule, severity, message, pointer, file, `reportOnKey`, `from`).

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { asProblem, compileWritten, difference, lintDocuments, type Problem, type Written } from "./native-meta.ts"

interface Case {
  readonly file: string
  readonly name: string
  readonly entry: string
  readonly documents: Readonly<Record<string, string>>
  readonly rules: Readonly<Record<string, Written>>
  readonly problems: readonly Problem[]
}

const FIXTURE = join(import.meta.dirname, "fixtures/native-meta/redocly-rule-tests.json")
const { cases } = JSON.parse(readFileSync(FIXTURE, "utf8")) as { cases: Case[] }

/** Redocly's version sections apply to their version only; the plain `rules` section to all. */
const writtenRules = (rules: Readonly<Record<string, Written>>): Written =>
  Object.assign({}, ...Object.values(rules)) as Written

describe("Redocly's unit tests of the C4a rules", () => {
  it.each(cases.map((item) => [`${item.file}: ${item.name}`, item] as const))("%s", async (_name, item) => {
    const ruleset = await compileWritten("redocly", writtenRules(item.rules))
    const results = await lintDocuments(item.documents, item.entry, ruleset)
    const { missing, extra } = difference(item.problems, results.map(asProblem))
    expect({ missing, extra }).toEqual({ missing: [], extra: [] })
  })
})

// Hand-written documents (`fixtures/native-meta/crafted`) recorded with Redocly CLI, one run per rule
// (`scripts/convert/redocly-meta-corpus.ts --crafted`): every C4a Redocly id at `error`.
const CRAFTED = join(import.meta.dirname, "fixtures/native-meta")
const crafted = JSON.parse(readFileSync(join(CRAFTED, "redocly-crafted.json"), "utf8")) as {
  rules: string[]
  documents: Record<string, Problem[]>
}

describe("hand-written documents against Redocly", () => {
  it.each(Object.keys(crafted.documents))("%s", async (name) => {
    const ruleset = await compileWritten("redocly", Object.fromEntries(crafted.rules.map((id) => [id, "error"])))
    const text = readFileSync(join(CRAFTED, "crafted", name), "utf8")
    const results = await lintDocuments({ [name]: text }, name, ruleset)
    const { missing, extra } = difference(crafted.documents[name] ?? [], results.map(asProblem))
    expect({ missing, extra }).toEqual({ missing: [], extra: [] })
  })
})
