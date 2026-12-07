// A small catalog for the unit tests of `src/catalog/`: one rule of each shape (shared, composite, Spectral-only,
// Redocly-only, vendor-only facet, candidate, pack, protobuf), and Spectral IR rules for the Spectral provider.

import type { Format, Ruleset, SpectralRule } from "../../src/core/index.ts"
import { aas2, oas2, oas3 } from "../../src/model/index.ts"
import { catalogOf, parseCatalogPart } from "../../src/rules/catalog/parse.ts"
import type { Catalog } from "../../src/rules/catalog/types.ts"

const row = (minimal: string | null, recommended: string | null) => [minimal, recommended, "error", "error", null]

export const FIXTURE_DATA = {
  rules: [
    {
      id: "tag-description",
      families: ["oas", "aas"],
      versions: ["oas2", "oas3_0", "oas3_1", "oas3_2", "async2"],
      category: "docs",
      summary: "Tags have a description.",
      status: "core",
      aliases: [
        {
          vendor: "spectral",
          id: "tag-description",
          versions: ["oas2", "oas3_0", "oas3_1", "oas3_2"],
          match: "reference",
          spectral: { severity: "warn", recommended: true },
        },
        {
          vendor: "spectral",
          id: "asyncapi-tag-description",
          versions: ["async2"],
          match: "reference",
          spectral: { severity: "info", recommended: false },
        },
        {
          vendor: "redocly",
          id: "tag-description",
          versions: ["oas2", "oas3_0", "async2"],
          match: "partial",
          redocly: { oas2: row("off", "warn"), oas3_0: row(null, "warn"), async2: row("warn", null) },
        },
        {
          vendor: "vacuum",
          id: "tag-description",
          versions: ["oas3_0"],
          match: "same",
          vacuum: { severity: "hint", recommended: true, presets: ["oas#recommended", "oas#all"] },
        },
      ],
      vendorFacets: [{ name: "x-webhooks", vendor: "redocly", versions: ["oas3_0"], summary: "x-webhooks" }],
      native: { behaviour: "redocly", severity: "warn", recommended: true },
      implementations: { spectral: true, native: "write" },
      options: "scope (root|all)",
      pins: "spectral {scope:root}; redocly {scope:all}",
    },
    {
      id: "path-params",
      families: ["oas"],
      versions: ["oas2", "oas3_0"],
      category: "paths",
      summary: "Path parameters are defined.",
      status: "core",
      aliases: [
        {
          vendor: "spectral",
          id: "path-params",
          versions: ["oas2", "oas3_0"],
          facets: ["undefined", "unused"],
          composite: true,
          match: "reference",
          spectral: { severity: "error", recommended: true },
        },
        { vendor: "vacuum", id: "dup", versions: ["oas3_0"], match: "name" },
      ],
      facets: ["undefined", "unused"],
      native: { behaviour: "spectral", severity: "error", recommended: true },
      implementations: { spectral: true, native: "write" },
    },
    {
      id: "no-identical-paths",
      families: ["oas"],
      versions: ["oas2", "oas3_0"],
      category: "paths",
      summary: "No equivalent paths.",
      status: "core",
      aliases: [
        {
          vendor: "spectral",
          id: "path-params",
          versions: ["oas2", "oas3_0"],
          facets: ["equivalent"],
          composite: true,
          match: "reference",
          spectral: { severity: "error", recommended: true },
        },
        { vendor: "redocly", id: "no-identical-paths", versions: ["oas2", "oas3_0"], match: "same" },
      ],
      facets: ["equivalent"],
      native: { behaviour: "common", severity: "error", recommended: false },
      implementations: { spectral: true, native: "write" },
    },
    {
      id: "spectral-only",
      families: ["oas"],
      versions: ["oas2", "oas3_0"],
      category: "docs",
      summary: "A Spectral-only check.",
      status: "core",
      aliases: [
        {
          vendor: "spectral",
          id: "dup",
          versions: ["oas2", "oas3_0"],
          match: "reference",
          spectral: { severity: "hint", recommended: false },
        },
        { vendor: "spectral", id: "invalid-ref", versions: ["oas2"], match: "reference" },
      ],
      implementations: { spectral: true, native: "none" },
    },
    {
      id: "redocly-only",
      families: ["oas"],
      versions: ["oas3_0"],
      category: "docs",
      summary: "A Redocly-only check.",
      status: "core",
      aliases: [{ vendor: "redocly", id: "redocly-only", versions: ["oas3_0"], match: "new" }],
      implementations: { spectral: false, native: "write" },
      note: "no preset",
    },
    {
      id: "candidate",
      families: ["oas"],
      versions: ["oas3_0"],
      category: "docs",
      summary: "A vacuum-only candidate.",
      status: "candidate",
      aliases: [
        {
          vendor: "vacuum",
          id: "candidate",
          versions: ["oas3_0"],
          match: "own",
          vacuum: { severity: "error", recommended: false, presets: ["oas#all"] },
        },
      ],
      implementations: { spectral: false, native: "after-1.0" },
    },
    {
      id: "owasp-rule",
      families: ["oas"],
      versions: ["oas3_0"],
      category: "security",
      summary: "An OWASP check.",
      status: "pack",
      pack: "security",
      aliases: [
        {
          vendor: "vacuum",
          id: "owasp-rule",
          versions: ["oas3_0"],
          match: "own",
          vacuum: { severity: "warn", recommended: true, presets: ["owasp"] },
        },
      ],
      implementations: { spectral: false, native: "write" },
    },
  ],
  notRules: [{ vendor: "vacuum", id: "json-schema-valid", reason: "JSON Schema mode" }],
  outOfScope: [{ vendor: "redocly", id: "type-description", reason: "graphql" }],
}

export const PROTO_DATA = {
  rules: [
    {
      id: "protoapi-field-lower-snake-case",
      families: ["proto"],
      versions: ["proto"],
      category: "protobuf",
      summary: "",
      status: "core",
      aliases: [{ vendor: "buf", id: "FIELD_LOWER_SNAKE_CASE", versions: ["proto"], match: "reference" }],
      implementations: { spectral: false, native: "existing" },
      categories: ["BASIC"],
    },
  ],
}

export const fixtureCatalog = (): Catalog =>
  catalogOf([parseCatalogPart(FIXTURE_DATA, "api"), parseCatalogPart(PROTO_DATA, "proto")])

const spectral = (name: string, formats: readonly Format[] | null): SpectralRule => ({
  type: "spectral",
  name,
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats,
  documentationUrl: null,
  given: [{ formats: null, expressions: ["$"] }],
  // oxlint-disable-next-line unicorn/no-thenable -- the IR names the clauses `then`, as Spectral does
  then: [],
  resolved: true,
})

const ruleset = (rules: SpectralRule[]): Ruleset => ({
  rules: Object.fromEntries(rules.map((rule) => [rule.name, rule])),
  formats: [],
  parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
  locationOverrides: [],
})

/** Spectral IR rules of the fixture's Spectral aliases (`invalid-ref` has none: an engine diagnostic). */
export const fixtureRulesets = (): Record<string, Ruleset> => {
  return {
    "spectral:oas": ruleset([
      spectral("tag-description", [oas2, oas3]),
      spectral("path-params", [oas2, oas3]),
      spectral("dup", null),
    ]),
    "spectral:asyncapi": ruleset([spectral("asyncapi-tag-description", [aas2])]),
  }
}
