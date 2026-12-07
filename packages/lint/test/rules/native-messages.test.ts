// The native profile's messages (D-75, `docs/rule-messages.md`): every catalog rule enabled under its canonical id
// (the native profile, native defaults) through the catalog's native implementations lints the documents of the rule
// fixtures (Redocly's rule tests and crafted documents of C4, parser-js's cases, Spectral's rule tests; Spectral-only
// rules run Spectral's implementation with aspec lint's wording); each message passes the style guide,
// and the distinct messages per rule are snapshotted for review (values from the fixtures, at most 12 per rule).

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { messageStyleProblems } from "../../src/rules/native/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { arazzoRuleset } from "../../src/rules/spectral/arazzo/ruleset.ts"
import { compileCatalog, explicitSettings, spectralImplementation } from "../../src/rules/catalog/index.ts"
import { asyncApiRuleset, oasRuleset } from "../../src/rules/builtin/implementations.ts"
import { loadNativeImplementations } from "../../src/rules/builtin/native.ts"
import { lintDocuments, theCatalog } from "./native-meta.ts"

const FIXTURES = join(import.meta.dirname, "fixtures")

const json = (file: string): unknown => JSON.parse(readFileSync(join(FIXTURES, file), "utf8"))

interface Documents {
  readonly documents: Readonly<Record<string, string>>
  readonly entry: string
}

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

const text = (value: unknown): string => (typeof value === "string" ? value : "")

/** Redocly's meta rule tests (several documents, an entry). */
const metaCases = (): Documents[] =>
  list(record(json("native-meta/redocly-rule-tests.json"))["cases"]).map((item) => ({
    documents: record(record(item)["documents"]) as Record<string, string>,
    entry: text(record(item)["entry"]),
  }))

/** One inline document per case (Redocly's API rule tests, C4c's cases). */
const single = (cases: readonly unknown[]): Documents[] =>
  cases.map((item) => ({ documents: { "openapi.yaml": text(record(item)["document"]) }, entry: "openapi.yaml" }))

/** The crafted documents of C4a and the `x-webhooks` document of C4b. */
const crafted = (): Documents[] => [
  ...readdirSync(join(FIXTURES, "native-meta/crafted")).map((file) => ({
    documents: { [file]: readFileSync(join(FIXTURES, "native-meta/crafted", file), "utf8") },
    entry: file,
  })),
  { documents: { "x.yaml": readFileSync(join(FIXTURES, "native-api/x-webhooks.yaml"), "utf8") }, entry: "x.yaml" },
]

/** The cases of a converted suite (documents by path): parser-js's, Spectral's rule and Arazzo function tests. */
const suiteCases = (folder: string): Documents[] =>
  readdirSync(join(FIXTURES, folder))
    .filter((file) => file.endsWith(".json"))
    .flatMap((file) => list(json(`${folder}/${file}`)))
    .flatMap((item) => {
      const documents = Object.fromEntries(
        Object.entries(record(record(item)["documents"])).map(([name, value]) => [
          name.replace(/^\/+/, ""),
          text(value),
        ]),
      )
      const [entry] = Object.keys(documents)
      return entry === undefined ? [] : [{ documents, entry }]
    })

/** Redocly's Arazzo rule tests and the crafted Arazzo documents of C9. */
const arazzoCases = (): Documents[] => [
  ...list(record(json("native-arazzo/redocly-rule-tests.json"))["cases"]).map((item) => ({
    documents: record(record(item)["documents"]) as Record<string, string>,
    entry: text(record(item)["entry"]),
  })),
  ...readdirSync(join(FIXTURES, "native-arazzo/crafted")).map((file) => ({
    documents: { [file]: readFileSync(join(FIXTURES, "native-arazzo/crafted", file), "utf8") },
    entry: file,
  })),
]

const allDocuments = (): Documents[] => [
  ...metaCases(),
  ...arazzoCases(),
  ...single(list(record(json("native-api/redocly-rule-tests.json"))["cases"])),
  ...single(list(json("redocly-c4c/cases.json"))),
  ...crafted(),
  ...["parser-js", "spectral-rulesets/oas", "spectral-rulesets/asyncapi", "spectral-arazzo"].flatMap(suiteCases),
]

/** Every catalog rule under its canonical id, compiled with the native implementations and Spectral's for Spectral-only rules. */
const nativeRuleset = async () => {
  const catalog = await theCatalog()
  const settings = [...catalog.rules.keys()].flatMap(
    (id) => explicitSettings(catalog, "native", id, { severity: "warn", layer: "test" }) ?? [],
  )
  const spectral = spectralImplementation({
    "spectral:oas": oasRuleset,
    "spectral:asyncapi": asyncApiRuleset,
    "spectral:arazzo": arazzoRuleset(),
  })
  const implementations = [...(await loadNativeImplementations()), spectral]
  return compileCatalog({ catalog, settings, implementations }).ruleset
}

const PER_RULE = 12

describe("native messages", async () => {
  const ruleset = await nativeRuleset()
  const ids = new Set(Object.values(ruleset.rules).map((rule) => rule.code ?? rule.name))
  const messages = new Map<string, Set<string>>()
  for (const { documents, entry } of allDocuments())
    for (const result of await lintDocuments(documents, entry, ruleset).catch(() => []))
      if (ids.has(result.code)) messages.set(result.code, (messages.get(result.code) ?? new Set()).add(result.message))

  it("follow the style guide", () => {
    const broken = [...messages].flatMap(([rule, texts]) =>
      [...texts].flatMap((message) => {
        const problems = messageStyleProblems(message)
        return problems.length === 0 ? [] : [`${rule}: ${message} (${problems.join(", ")})`]
      }),
    )
    expect(broken).toEqual([])
  })

  it("cover most native rules", () => {
    expect(messages.size).toBeGreaterThan(95)
  })

  it("are snapshotted for review", () => {
    const review = Object.fromEntries(
      [...messages]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([rule, texts]) => [rule, [...texts].sort().slice(0, PER_RULE)]),
    )
    expect(review).toMatchSnapshot()
  })
})
