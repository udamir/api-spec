// Spectral 6.17.1 helpers for the differential tests: documents as Spectral parses and resolves them, and the
// `given` expressions of its rulesets grouped as its runner groups them (one nimma instance per group).

import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"

const require = createRequire(import.meta.url)

interface SpectralRule {
  readonly enabled: boolean
  readonly resolved: boolean
  matchesFormat(formats: Set<unknown>): boolean
  getGivenForFormats(formats: Set<unknown>): string[]
}
interface SpectralRuleset {
  readonly formats: Set<(data: unknown, source: string | null) => boolean>
  readonly rules: Record<string, SpectralRule>
}

const core = require("@stoplight/spectral-core") as {
  Document: new (text: string, parser: unknown, source?: string) => { readonly data: unknown }
  Ruleset: new (definition: unknown) => SpectralRuleset
}
const parsers = require("@stoplight/spectral-parsers") as { Yaml: unknown; Json: unknown }
const rulesets = require("@stoplight/spectral-rulesets") as { oas: unknown; asyncapi: unknown }
const resolver = require("@stoplight/spectral-ref-resolver") as { createHttpAndFileResolver: () => unknown }
const inventoryModule = join(dirname(require.resolve("@stoplight/spectral-core")), "documentInventory.js")
const { DocumentInventory } = require(inventoryModule) as {
  DocumentInventory: new (document: unknown, resolver: unknown) => { resolved: unknown; resolve(): Promise<void> }
}

const parserOf = (file: string): unknown => (file.endsWith(".json") ? parsers.Json : parsers.Yaml)

export const spectralDocument = (file: string): { readonly data: unknown } =>
  new core.Document(readFileSync(file, "utf8"), parserOf(file), file)

/** The resolved tree Spectral lints `resolved` rules on. */
export const spectralResolved = async (file: string): Promise<unknown> => {
  const inventory = new DocumentInventory(spectralDocument(file), resolver.createHttpAndFileResolver())
  await inventory.resolve()
  return inventory.resolved
}

const builtIn = {
  oas: new core.Ruleset({ extends: [[rulesets.oas, "all"]] }),
  asyncapi: new core.Ruleset({ extends: [[rulesets.asyncapi, "all"]] }),
}

export interface GivenGroups {
  readonly formats: number
  readonly unresolved: string[]
  readonly resolved: string[]
}

/** The givens Spectral's runner queries for a document, aliases expanded for its formats, per tree. */
export const givensFor = (name: string, data: unknown): GivenGroups => {
  const ruleset = name.startsWith("aas") ? builtIn.asyncapi : builtIn.oas
  const formats = new Set([...ruleset.formats].filter((format) => format(data, null)))
  const groups = { unresolved: new Set<string>(), resolved: new Set<string>() }
  for (const rule of Object.values(ruleset.rules)) {
    if (!rule.enabled || !rule.matchesFormat(formats)) continue
    for (const given of rule.getGivenForFormats(formats)) groups[rule.resolved ? "resolved" : "unresolved"].add(given)
  }
  return { formats: formats.size, unresolved: [...groups.unresolved], resolved: [...groups.resolved] }
}
