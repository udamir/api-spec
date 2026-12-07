// The native ports of Spectral's checks with the official JSON Schemas (stage T3: `document-schema`'s AsyncAPI and
// Arazzo cells, `payload-schema`; `src/rules/native` group `spectral`, `schemas.ts`) against the Spectral
// rules they replace: both rules compiled under their canonical ids (the native profile, the native preset's way), once
// with the ports and once without them (the Spectral rules with aspec lint's wording), and both lint the vendors' rule
// tests (Spectral's asyncapi and Arazzo suites, parser-js's), the crafted documents of the native groups and the
// reference corpus's AsyncAPI documents. The results must be identical (code, message, path, severity, source, range),
// and so must the compiled rules' order, names, texts and formats.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { LintResult, Ruleset } from "../../src/core/index.ts"
import { parseDocument } from "../../src/parse/index.ts"
import { lint } from "../../src/engine/index.ts"
import { nativeRules, type NativeRuleImplementation } from "../../src/rules/native/index.ts"
import { bundle } from "../../src/resolve/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { arazzoRuleset } from "../../src/rules/spectral/arazzo/ruleset.ts"
import { asyncApiParserImplementation } from "../../src/rules/parser-js/ruleset.ts"
import { compileCatalog, explicitSettings, spectralImplementation } from "../../src/rules/catalog/index.ts"
import { asyncApiRuleset, oasRuleset } from "../../src/rules/builtin/implementations.ts"
import { loadNativeImplementations, nativeImplementation, unlessPorted } from "../../src/rules/builtin/native.ts"
import { CORPUS } from "./corpus.ts"
import { lintDocuments, theCatalog } from "./native-meta.ts"

const FIXTURES = join(import.meta.dirname, "fixtures")
const PORTED = ["document-schema", "payload-schema"]

const spectral = () =>
  spectralImplementation({
    "spectral:oas": oasRuleset,
    "spectral:asyncapi": asyncApiRuleset,
    "spectral:arazzo": arazzoRuleset(),
  })

/** The native implementations without the ports (the native presets before stage T3). */
const withoutPorts = () => {
  const registry: Record<string, readonly NativeRuleImplementation[]> = {}
  for (const [id, implementations] of Object.entries(nativeRules))
    registry[id] = implementations.filter((implementation) => implementation.replaces === undefined)
  return [nativeImplementation(registry), unlessPorted(registry, asyncApiParserImplementation())]
}

/** The ported rules compiled with the ports, and without them. */
const rulesets = async (): Promise<{ ported: Ruleset; vendor: Ruleset }> => {
  const catalog = await theCatalog()
  const settings = PORTED.flatMap(
    (id) => explicitSettings(catalog, "native", id, { severity: "warn", layer: "test" }) ?? [],
  )
  const compile = (implementations: Parameters<typeof compileCatalog>[0]["implementations"]) =>
    compileCatalog({ catalog, settings, implementations }).ruleset
  return {
    ported: compile([...(await loadNativeImplementations()), spectral()]),
    vendor: compile([...withoutPorts(), spectral()]),
  }
}

interface Documents {
  readonly name: string
  readonly documents: Readonly<Record<string, string>>
  readonly entry: string
}

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}

const text = (value: unknown): string => (typeof value === "string" ? value : "")

/** The cases of a converted vendor suite (documents by path). */
const suiteCases = (folder: string): Documents[] =>
  readdirSync(join(FIXTURES, folder))
    .filter((file) => file.endsWith(".json"))
    .flatMap((file): unknown[] => {
      const items: unknown = JSON.parse(readFileSync(join(FIXTURES, folder, file), "utf8"))
      return Array.isArray(items) ? items : []
    })
    .flatMap((item, i) => {
      const documents = Object.fromEntries(
        Object.entries(record(record(item)["documents"])).map(([name, value]) => [
          name.replace(/^\/+/, ""),
          text(value),
        ]),
      )
      const entry = text(record(item)["entry"]).replace(/^\/+/, "") || Object.keys(documents)[0]
      return entry === undefined ? [] : [{ name: `${folder}#${i}`, documents, entry }]
    })

/** Every file of a folder as a one-document case. */
const folderCases = (folder: string): Documents[] =>
  readdirSync(join(FIXTURES, folder)).map((file) => ({
    name: `${folder}/${file}`,
    documents: { [file]: readFileSync(join(FIXTURES, folder, file), "utf8") },
    entry: file,
  }))

const allCases = (): Documents[] => [
  ...["spectral-rulesets/asyncapi", "spectral-arazzo", "parser-js"].flatMap(suiteCases),
  ...folderCases("native-arazzo/crafted"),
  ...folderCases("native-schema-ports"),
]

const shape = (results: readonly LintResult[]): string[] =>
  results
    .map((result) =>
      JSON.stringify([result.code, result.message, result.path, result.severity, result.source, result.range]),
    )
    .sort()

/** Lints a corpus document from disk (its references read through the bundler). */
const lintFile = async (file: string, ruleset: Ruleset): Promise<LintResult[]> => {
  const parsed = parseDocument(await readFile(file, "utf8"), file)
  const bundled = await bundle(parsed, {
    readFile: (uri) => (/^https?:/i.test(uri) ? Promise.reject(new Error("remote")) : readFile(uri, "utf8")),
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
  })
  return lint(bundled, ruleset, { referenceDiagnostics: "none" })
}

const ARAZZO = join(CORPUS, "../../../fast-linter-test-corpus/arazzo-examples/examples/1.0.0")

const corpusFiles = (): string[] => [
  ...(existsSync(CORPUS) ? readdirSync(CORPUS).filter((name) => name.startsWith("aas-")) : []).map((name) =>
    join(CORPUS, name),
  ),
  ...(existsSync(ARAZZO) ? readdirSync(ARAZZO).map((name) => join(ARAZZO, name)) : []),
]

const differencesOf = (name: string, expected: readonly string[], actual: readonly string[]): string[] =>
  JSON.stringify(expected) === JSON.stringify(actual)
    ? []
    : [
        `${name}\n  - ${expected.filter((r) => !actual.includes(r)).join("\n  - ")}\n  + ${actual.filter((r) => !expected.includes(r)).join("\n  + ")}`,
      ]

/** What the reporters list of a ruleset's rules. */
const summary = (ruleset: Ruleset) =>
  Object.entries(ruleset.rules).map(([name, rule]) => [
    name,
    rule.code,
    rule.description,
    rule.message,
    rule.documentationUrl,
    rule.formats?.map((format) => format.displayName),
  ])

describe("native ports of Spectral's checks with the official JSON Schemas", async () => {
  const { ported, vendor } = await rulesets()

  it("take the Spectral rules' places: same names, texts, formats, in the same order", () => {
    expect(summary(ported)).toEqual(summary(vendor))
    const types = Object.values(ported.rules).map((rule) => rule.type)
    expect(types.filter((type) => type === "native").length).toBe(
      Object.values(vendor.rules).filter((rule) => rule.type === "native").length + 4,
    )
    expect(Object.values(ported.rules).some((rule) => rule.type === "spectral" && rule.resolved)).toBe(false)
  })

  it("give the Spectral rules' results on the vendors' rule tests and the crafted documents", async () => {
    const differences: string[] = []
    let compared = 0
    for (const { name, documents, entry } of allCases()) {
      const expected = shape(await lintDocuments(documents, entry, vendor).catch(() => []))
      const actual = shape(await lintDocuments(documents, entry, ported).catch(() => []))
      compared += expected.length
      differences.push(...differencesOf(name, expected, actual))
    }
    expect(differences).toEqual([])
    expect(compared).toBeGreaterThan(100)
  })

  it.skipIf(!existsSync(CORPUS))(
    "give the Spectral rules' results on the corpus's AsyncAPI and Arazzo documents",
    { timeout: 300_000 },
    async () => {
      const differences: string[] = []
      for (const file of corpusFiles())
        differences.push(
          ...differencesOf(file, shape(await lintFile(file, vendor)), shape(await lintFile(file, ported))),
        )
      expect(differences).toEqual([])
    },
  )
})
