// The native ports of the Spectral and parser-js rules the native presets ran on the resolved tree (performance step
// S3, `@fast-lint/functions/native` group `spectral`) against the implementations they replace: every ported rule
// enabled under its canonical id (the native profile) is compiled twice, with the ports and with the vendor rules
// (Spectral's with fast-lint's wording, parser-js's), and both lint the vendors' rule tests (Spectral's oas, asyncapi
// and Arazzo suites, parser-js's), the crafted documents of the native groups and this step's own reference cases;
// with FAST_LINT_FULL=1 also the reference corpus. The results must be identical: code, message, path, severity,
// source and range.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { LintResult, Ruleset } from "@fast-lint/core"
import { parseDocument } from "@fast-lint/adapters"
import { lint } from "@fast-lint/engine"
import { nativeRules } from "@fast-lint/functions/native"
import { bundle } from "@fast-lint/resolver"
import { describe, expect, it } from "vite-plus/test"
import { arazzoRuleset } from "../src/arazzo/ruleset.ts"
import { asyncApiParserImplementation } from "../src/asyncapi-parser/ruleset.ts"
import { compileCatalog, explicitSettings, spectralImplementation, type Catalog } from "../src/catalog/index.ts"
import { loadNativePreset } from "../src/builtins.ts"
import { asyncApiRuleset, oasRuleset } from "../src/implementations.ts"
import { loadNativeImplementations } from "../src/native.ts"
import { CORPUS, FULL, corpusDocuments } from "./corpus.ts"
import { lintDocuments, theCatalog } from "./native-meta.ts"
import { withPortedWording } from "./native-spectral-wording.ts"

const FIXTURES = join(import.meta.dirname, "fixtures")

const SPECTRAL_PORTS = [
  "info-description",
  "info-summary",
  "info-contact-properties",
  "api-tags",
  "latest-version",
  "default-content-type",
  "api-id-uri",
  "oas2-api-host",
  "oas2-api-schemes",
  "oas2-discriminator",
  "oas2-anyOf",
  "oas2-oneOf",
  "oas2-operation-formData-consume-check",
  "oas3-callbacks-in-callbacks",
  "oas3_1-callbacks-in-webhook",
  "oas3_1-servers-in-webhook",
  "oas3_2-no-deprecated-xml-attribute",
  "server-no-empty-variable",
  "channel-no-empty-parameter",
  "channel-no-query-nor-fragment",
  "channel-parameters",
  "channel-servers",
  "headers-schema-type-object",
  "message-messageId-uniqueness",
  "message-messageId",
  "payload-unsupported-schemaFormat",
  "workflow-workflowId",
  "workflow-description",
  "workflow-summary",
  "step-description",
  "step-stepId",
  "step-operationPath",
]

const spectral = () =>
  spectralImplementation({
    "spectral:oas": oasRuleset,
    "spectral:asyncapi": asyncApiRuleset,
    "spectral:arazzo": arazzoRuleset(),
  })

/** The catalog as it was before the ports: the Spectral implementation serves the native profile. */
const before = (catalog: Catalog): Catalog => ({
  ...catalog,
  rules: new Map(
    [...catalog.rules].map(([id, rule]) => [
      id,
      SPECTRAL_PORTS.includes(id) && rule.implementations.spectral
        ? { ...rule, implementations: { ...rule.implementations, native: "none" as const } }
        : rule,
    ]),
  ),
})

type Dialect = "native" | "vacuum"

/** The ported rules enabled by their canonical ids, or by every vacuum alias they have. */
const settingsOf = (catalog: Catalog, dialect: Dialect) =>
  SPECTRAL_PORTS.flatMap((id) => {
    const ids =
      dialect === "native"
        ? [id]
        : (catalog.rules
            .get(id)
            ?.aliases.filter((alias) => alias.vendor === "vacuum")
            .map((alias) => alias.id) ?? [])
    return ids.flatMap(
      (written) => explicitSettings(catalog, dialect, written, { severity: "warn", layer: "test" }) ?? [],
    )
  })

/** The ported rules compiled with the ports, and with the implementations they replace. */
const rulesets = async (dialect: Dialect): Promise<{ ported: Ruleset; vendor: Ruleset }> => {
  const catalog = await theCatalog()
  const ported = compileCatalog({
    catalog,
    settings: settingsOf(catalog, dialect),
    implementations: [...(await loadNativeImplementations()), spectral()],
  })
  const old = before(catalog)
  const vendor = compileCatalog({
    catalog: old,
    settings: settingsOf(old, dialect),
    implementations: [asyncApiParserImplementation(), withPortedWording(spectral())],
  })
  return { ported: ported.ruleset, vendor: vendor.ruleset }
}

interface Documents {
  readonly name: string
  readonly documents: Readonly<Record<string, string>>
  readonly entry: string
}

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

const text = (value: unknown): string => (typeof value === "string" ? value : "")

/** The cases of a converted vendor suite (documents by path). */
const suiteCases = (folder: string): Documents[] =>
  readdirSync(join(FIXTURES, folder))
    .filter((file) => file.endsWith(".json"))
    .flatMap((file) => list(JSON.parse(readFileSync(join(FIXTURES, folder, file), "utf8"))))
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

/** This step's own cases: several documents each (`---- <name>` separated), the first is the entry. */
const ownCases = (): Documents[] =>
  readdirSync(join(FIXTURES, "native-spectral")).map((file) => {
    const parts = readFileSync(join(FIXTURES, "native-spectral", file), "utf8")
      .split(/^---- (.+)\n/m)
      .slice(1)
    const documents: Record<string, string> = {}
    for (let i = 0; i < parts.length; i += 2) documents[String(parts[i])] = String(parts[i + 1])
    return { name: `native-spectral/${file}`, documents, entry: String(parts[0]) }
  })

const allCases = (): Documents[] => [
  ...["spectral-rulesets/oas", "spectral-rulesets/asyncapi", "spectral-arazzo", "parser-js"].flatMap(suiteCases),
  ...folderCases("native-meta/crafted"),
  ...folderCases("native-arazzo/crafted"),
  ...ownCases(),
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
    readFile: (uri) => readFile(uri, "utf8"),
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
  })
  return lint(bundled, ruleset, { referenceDiagnostics: "none" })
}

/** The Arazzo examples of the test corpus (Arazzo 1.0). */
const ARAZZO = join(CORPUS, "../../../fast-linter-test-corpus/arazzo-examples/examples/1.0.0")

const corpusFiles = (): string[] => [
  // the Stripe split too (747 files): the corpus runs leave it out for Spectral's resolver, which this test does not run
  ...[...corpusDocuments(), "multi/oas-stripe_com/openapi.yaml"].map((name) => join(CORPUS, name)),
  ...(existsSync(ARAZZO) ? readdirSync(ARAZZO).map((name) => join(ARAZZO, name)) : []),
]

describe.each(["native", "vacuum"] as const)("native ports of the resolved-tree rules (%s ids)", async (dialect) => {
  const { ported, vendor } = await rulesets(dialect)

  it("cover every rule that had a Spectral or parser-js implementation on the resolved tree", () => {
    for (const id of SPECTRAL_PORTS) expect(nativeRules[id]?.map((port) => port.profiles)).toContainEqual(["native"])
    expect(Object.values(ported.rules).every((rule) => rule.type === "native")).toBe(true)
    expect(Object.values(vendor.rules).some((rule) => rule.type === "native")).toBe(false)
    expect(Object.keys(ported.rules).length).toBeGreaterThan(dialect === "native" ? 30 : 20)
  })

  it("give the vendor rules' results on the vendors' rule tests and the crafted documents", async () => {
    const differences: string[] = []
    for (const { name, documents, entry } of allCases()) {
      const expected = shape(await lintDocuments(documents, entry, vendor).catch(() => []))
      const actual = shape(await lintDocuments(documents, entry, ported).catch(() => []))
      if (JSON.stringify(expected) !== JSON.stringify(actual))
        differences.push(
          `${name}\n  - ${expected.filter((r) => !actual.includes(r)).join("\n  - ")}\n  + ${actual.filter((r) => !expected.includes(r)).join("\n  + ")}`,
        )
    }
    expect(differences).toEqual([])
  })

  it.runIf(FULL)("give the vendor rules' results on the reference corpus", { timeout: 600_000 }, async () => {
    const differences: string[] = []
    let compared = 0
    for (const file of corpusFiles()) {
      const expected = shape(await lintFile(file, vendor))
      const actual = shape(await lintFile(file, ported))
      compared += expected.length
      if (JSON.stringify(expected) !== JSON.stringify(actual)) differences.push(file)
    }
    expect(differences).toEqual([])
    expect(compared).toBeGreaterThan(0)
  })
})

describe.each(["fast-lint:recommended", "fast-lint:all"])("%s", (name) => {
  it("reads the resolved tree only for the official JSON Schemas of AsyncAPI and Arazzo documents", async () => {
    const { rules } = await loadNativePreset(name)
    const resolved = Object.values(rules).filter((rule) => rule.type === "spectral" && rule.resolved)
    expect(new Set(resolved.map((rule) => rule.canonical))).toEqual(new Set(["document-schema", "payload-schema"]))
    const formats = resolved.flatMap((rule) => (rule.formats ?? []).map((format) => format.displayName))
    expect(formats.every((format) => format.startsWith("AsyncAPI") || format.startsWith("Arazzo"))).toBe(true)
  })
})
