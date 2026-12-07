// The catalog data (`data/*.json`, generated from the design's inventory by `scripts/catalog/generate.ts`) read into
// the typed catalog: every member checked, absent optional members given their defaults.

import { itemAt } from "@api-spec/lint-core"
import {
  boolean,
  fail,
  fields,
  list,
  literal,
  nullable,
  object,
  record,
  string,
  type Fields,
  type Reader,
} from "./read.ts"
import type {
  Catalog,
  CatalogAlias,
  CatalogRule,
  Family,
  GraphqlPresetSetting,
  Implementations,
  NativeChoice,
  NotRule,
  RedoclyPreset,
  RedoclyPresetRow,
  Vendor,
  VendorFacet,
} from "./types.ts"
import { VERSIONS } from "./versions.ts"

export const VENDORS: readonly Vendor[] = [
  "spectral",
  "redocly",
  "asyncapi-parser",
  "vacuum",
  "spectral-owasp",
  "buf",
  "api-linter",
  "graphql-eslint",
]

const vendor = literal(VENDORS)
const version = literal(VERSIONS)
const family = literal<Family>(["oas", "aas", "arazzo", "proto", "graphapi", "any"])
const severity = literal(["error", "warn", "info", "hint"] as const)
const presetSeverity = nullable(literal(["error", "warn", "info", "hint", "off"] as const))
const strings = list(string)

const redoclyRow: Reader<RedoclyPresetRow> = (value, path) => {
  const row = list(presetSeverity)(value, path)
  if (row.length !== 5) throw fail(path, "five preset severities")
  return [itemAt(row, 0), itemAt(row, 1), itemAt(row, 2), itemAt(row, 3), itemAt(row, 4)]
}

const spectralDefaults = (value: unknown, path: string): CatalogAlias["spectral"] => {
  const f = fields(value, path)
  return { severity: f.get("severity", severity), recommended: f.get("recommended", boolean) }
}

const vacuumDefaults = (value: unknown, path: string): CatalogAlias["vacuum"] => {
  const f = fields(value, path)
  return {
    severity: f.get("severity", severity),
    recommended: f.get("recommended", boolean),
    presets: f.get("presets", strings),
  }
}

const redoclyPreset = literal<RedoclyPreset>(["minimal", "recommended", "recommended-strict", "all", "spec"])

const presetSeverityName = literal(["error", "warn", "info", "hint", "off"] as const)

/** A graphql-eslint preset setting: a severity, or `[severity, options]`. */
const graphqlSetting: Reader<GraphqlPresetSetting> = (value, path) => {
  const items: readonly unknown[] = Array.isArray(value) ? value : [value]
  return {
    severity: presetSeverityName(items[0], `${path}/0`),
    options: items[1] === undefined ? null : object(items[1], `${path}/1`),
  }
}

const graphqlDefaults = (value: unknown, path: string): CatalogAlias["graphqlEslint"] => ({
  presets: fields(value, path).get("presets", record(string, graphqlSetting)),
})

const vendorDefaults = (
  f: Fields,
): Pick<CatalogAlias, "spectral" | "redocly" | "redoclyOptions" | "vacuum" | "graphqlEslint"> => {
  const spectral = f.opt("spectral", spectralDefaults, undefined)
  const redocly = f.opt("redocly", record(version, redoclyRow), undefined)
  const redoclyOptions = f.opt("redoclyOptions", record(redoclyPreset, object), undefined)
  const vacuum = f.opt("vacuum", vacuumDefaults, undefined)
  const graphqlEslint = f.opt("graphqlEslint", graphqlDefaults, undefined)
  return {
    ...(graphqlEslint === undefined ? {} : { graphqlEslint }),
    ...(spectral === undefined ? {} : { spectral }),
    ...(redocly === undefined ? {} : { redocly }),
    ...(redoclyOptions === undefined ? {} : { redoclyOptions }),
    ...(vacuum === undefined ? {} : { vacuum }),
  }
}

const alias: Reader<CatalogAlias> = (value, path) => {
  const f = fields(value, path)
  return {
    vendor: f.get("vendor", vendor),
    id: f.get("id", string),
    versions: f.get("versions", list(version)),
    facets: f.opt("facets", strings, null),
    composite: f.opt("composite", boolean, false),
    match: f.get("match", string),
    ...vendorDefaults(f),
  }
}

const vendorFacet: Reader<VendorFacet> = (value, path) => {
  const f = fields(value, path)
  return {
    name: f.get("name", string),
    vendor: f.get("vendor", vendor),
    versions: f.get("versions", list(version)),
    summary: f.get("summary", string),
  }
}

const native: Reader<NativeChoice> = (value, path) => {
  const f = fields(value, path)
  return {
    behaviour: f.get("behaviour", string),
    severity: f.get("severity", severity),
    recommended: f.get("recommended", boolean),
  }
}

const implementations: Reader<Implementations> = (value, path) => {
  const f = fields(value, path)
  return {
    spectral: f.get("spectral", boolean),
    native: f.get("native", literal(["none", "write", "poc", "after-1.0", "existing"] as const)),
  }
}

const rule: Reader<CatalogRule> = (value, path) => {
  const f = fields(value, path)
  return {
    id: f.get("id", string),
    families: f.get("families", list(family)),
    versions: f.get("versions", list(version)),
    category: f.get("category", string),
    summary: f.get("summary", string),
    status: f.get("status", literal(["core", "candidate", "pack"] as const)),
    pack: f.opt("pack", string, null),
    aliases: f.get("aliases", list(alias)),
    facets: f.opt("facets", strings, []),
    vendorFacets: f.opt("vendorFacets", list(vendorFacet), []),
    native: f.opt("native", native, null),
    implementations: f.get("implementations", implementations),
    options: f.opt("options", string, null),
    pins: f.opt("pins", string, null),
    categories: f.opt("categories", strings, []),
    note: f.opt("note", string, null),
  }
}

const notRule: Reader<NotRule> = (value, path) => {
  const f = fields(value, path)
  return {
    vendor: f.get("vendor", vendor),
    id: f.get("id", string),
    reason: f.get("reason", string),
  }
}

/** One data file: its rules, and the vendor rules it places elsewhere. */
export interface CatalogPart {
  readonly rules: readonly CatalogRule[]
  readonly notRules: readonly NotRule[]
  readonly outOfScope: readonly NotRule[]
}

/** Reads one catalog data file (`path` names it in errors). */
export const parseCatalogPart = (value: unknown, path = ""): CatalogPart => {
  const f = fields(value, path)
  return {
    rules: f.get("rules", list(rule)),
    notRules: f.opt("notRules", list(notRule), []),
    outOfScope: f.opt("outOfScope", list(notRule), []),
  }
}

/** The catalog of several parts; a rule id defined twice is an error. */
export const catalogOf = (parts: readonly CatalogPart[]): Catalog => {
  const rules = new Map<string, CatalogRule>()
  for (const item of parts.flatMap((part) => part.rules)) {
    if (rules.has(item.id)) throw fail(`rules/${item.id}`, "a rule id defined once")
    rules.set(item.id, item)
  }
  return {
    rules,
    notRules: parts.flatMap((part) => part.notRules),
    outOfScope: parts.flatMap((part) => part.outOfScope),
  }
}
