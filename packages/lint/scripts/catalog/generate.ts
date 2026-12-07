// Brings the unified rule catalog into the repository (design 14 §14.2, §14.6; roadmap stage C0): reads the design's
// generated inventory `catalog/unified-rules.yaml` and writes the catalog data of `@api-spec/lint-rulesets`
// (`packages/rulesets/src/catalog/data/{api,proto}.json`, and `spectral-presets.json`, the `spectral:*` presets
// compiled from `api.json`, see `spectral-presets.ts`) and the pinned vendor rule lists the coverage check reads
// (`packages/rulesets/test/fixtures/catalog/vendor-rules.json`).
//
// Usage: node --conditions=source scripts/catalog/generate.ts [<design directory>]
//   (default: ../fast-linter-design; the vendor lists come from its catalog/tools/data and from
//   ../redocly-compat-analysis/results/catalog.json, as catalog/tools/gen.mjs reads them)
//
// The design's generator (catalog/tools/gen.mjs) places every vendor rule; `scripts/catalog/check.ts` repeats its
// coverage check on the repository's copy in `pnpm verify`.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { parse } from "@stoplight/yaml"
import { ARAZZO_DEFINITION } from "../../rulesets/src/arazzo/definition.ts"
import { ASYNCAPI_DEFINITION } from "../../rulesets/src/asyncapi/definition.ts"
import { ASYNCAPI_PARSER_DEFINITION } from "../../rulesets/src/asyncapi-parser/definition.ts"
import { OAS_DEFINITION } from "../../rulesets/src/oas/definition.ts"
import type { RuleDefinition } from "../../rulesets/src/types.ts"
import { formatVersions } from "../../rulesets/src/catalog/versions.ts"
import { PRESETS_FILE, spectralPresetsData } from "./spectral-presets.ts"
import { ROUTES_FILE, spectralRoutesData } from "./spectral-routes.ts"
import { VENDOR_FACETS } from "./vendor-facets.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const GH = resolve(ROOT, "../../..")
export const DATA_DIR = join(ROOT, "rulesets/src/catalog/data")
export const VENDOR_FILE = join(ROOT, "rulesets/test/fixtures/catalog/vendor-rules.json")
export const DEFAULT_DESIGN = join(GH, "fast-linter-design")

type Json = Record<string, unknown>

const VENDOR_NAMES = new Set([
  "spectral",
  "redocly",
  "asyncapi-parser",
  "vacuum",
  "spectral-owasp",
  "buf",
  "api-linter",
  "graphql-eslint",
])
const API_VERSIONS = ["oas2", "oas3_0", "oas3_1", "oas3_2", "async2", "async3", "arazzo1"] as const
const FAMILY_VERSIONS: Record<string, readonly string[]> = {
  oas: ["oas2", "oas3_0", "oas3_1", "oas3_2"],
  aas: ["async2", "async3"],
  arazzo: ["arazzo1"],
  any: API_VERSIONS,
  proto: ["proto"],
}
const SCOPE_VERSIONS: Record<string, readonly string[]> = {
  ...FAMILY_VERSIONS,
  oas2: ["oas2"],
  oas3: ["oas3_0", "oas3_1", "oas3_2"],
  oas3_0: ["oas3_0"],
  oas3_1: ["oas3_1"],
  oas3_2: ["oas3_2"],
  aas2: ["async2"],
  aas3: ["async3"],
}
const VACUUM_FORMAT_VERSIONS: Record<string, readonly string[]> = {
  oas2: ["oas2"],
  oas3: ["oas3_0", "oas3_1", "oas3_2"],
  oas3_0: ["oas3_0"],
  oas3_1: ["oas3_1"],
  oas3_2: ["oas3_2"],
  asyncapi3: ["async3"],
  asyncapi3_0: ["async3"],
  asyncapi3_1: ["async3"],
  arazzo: ["arazzo1"],
  arazzo1_0: ["arazzo1"],
  arazzo1_1: ["arazzo1"],
}
const REDOCLY_SECTIONS = new Set<string>(API_VERSIONS)

/**
 * Redocly's preset sections as catalog versions: fast-lint's `arazzo1` is Arazzo 1.0 and 1.1, so Redocly's `arazzo1_1`
 * section is the `arazzo1` row of a rule that has no `arazzo1` section (the 1.1-only rules; every rule both sections
 * list has the same severities in both). Other sections fast-lint does not lint are left out.
 */
const redoclySections = (presets: unknown): [string, unknown][] => {
  if (presets === null || typeof presets !== "object" || Array.isArray(presets)) return []
  const entries = Object.entries(presets)
  const hasArazzo1 = entries.some(([section]) => section === "arazzo1")
  return entries.flatMap(([section, row]): [string, unknown][] => {
    if (section === "arazzo1_1" && !hasArazzo1) return [["arazzo1", row]]
    return REDOCLY_SECTIONS.has(section) ? [[section, row]] : []
  })
}

const ordered = (versions: Iterable<string>): string[] => {
  const set = new Set(versions)
  return [...API_VERSIONS, "proto"].filter((version) => set.has(version))
}
const intersect = (a: readonly string[], b: readonly string[]): string[] => ordered(a.filter((v) => b.includes(v)))

// ------------------------------------------------------------------ vendor sources

interface Sources {
  readonly spectralVersions: Map<string, string[]>
  readonly spectralDefaults: Map<string, { severity: string; recommended: boolean }>
  /** The defaults of parser-js's own rules (`ASYNCAPI_PARSER_DEFINITION`). */
  readonly parserDefaults: Map<string, { severity: string; recommended: boolean }>
  readonly vacuum: Map<string, { formats: string[]; family: string | undefined }>
  readonly vendorRules: Record<string, unknown>
}

const SEVERITY_NAMES = ["error", "warn", "info", "hint"]
const severityName = (value: unknown): string =>
  typeof value === "number" ? (SEVERITY_NAMES[value] ?? "warn") : typeof value === "string" ? value : "warn"

const spectralFrom = (
  definition: { formats: readonly unknown[]; rules: Record<string, RuleDefinition> },
  into: Sources,
): void => {
  for (const [name, rule] of Object.entries(definition.rules)) {
    const formats = (rule.formats ?? definition.formats) as Parameters<typeof formatVersions>[0]
    into.spectralVersions.set(name, [...formatVersions(formats)])
    into.spectralDefaults.set(name, { severity: severityName(rule.severity), recommended: rule.recommended !== false })
  }
}

/** `const NAME = [...]` of the design's gen.mjs (the parser-js and Spectral Arazzo rule lists). */
const genList = (text: string, name: string): string[] => {
  const match = new RegExp(`const ${name} = (\\[[^\\]]*\\])`).exec(text)
  if (match?.[1] === undefined) throw new Error(`gen.mjs has no ${name}`)
  return JSON.parse(match[1]) as string[]
}

const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"))

const readSources = (design: string): Sources => {
  const tools = join(design, "catalog/tools")
  const sources: Sources = {
    spectralVersions: new Map(),
    spectralDefaults: new Map(),
    parserDefaults: new Map(),
    vacuum: new Map(),
    vendorRules: {},
  }
  spectralFrom(OAS_DEFINITION, sources)
  spectralFrom(ASYNCAPI_DEFINITION, sources)
  spectralFrom(ARAZZO_DEFINITION, sources)
  for (const [name, rule] of Object.entries(ASYNCAPI_PARSER_DEFINITION.rules))
    sources.parserDefaults.set(name, { severity: severityName(rule.severity), recommended: rule.recommended !== false })
  const arazzo = Object.keys(ARAZZO_DEFINITION.rules)
  const vacuum = read(join(tools, "data/vacuum.json")) as { id: string; formats?: string[]; family?: string }[]
  for (const rule of vacuum) sources.vacuum.set(rule.id, { formats: rule.formats ?? [], family: rule.family })
  const redocly = read(join(GH, "redocly-compat-analysis/results/catalog.json")) as {
    rows: { rule: string; family: string; match: string }[]
  }
  const gen = readFileSync(join(tools, "gen.mjs"), "utf8")
  const spectral = read(join(tools, "data/spectral.json")) as Record<string, { name: string; aliases?: string[] }[]>
  sources.vendorRules["spectral"] = [...(spectral["oas"] ?? []), ...(spectral["asyncapi"] ?? [])]
    .map((r) => r.name)
    .concat(genList(gen, "ARAZZO_SPECTRAL"))
  if (arazzo.join() !== genList(gen, "ARAZZO_SPECTRAL").join())
    console.warn("note: spectral:arazzo's rules differ from gen.mjs")
  sources.vendorRules["redocly"] = {
    inScope: [...new Set(redocly.rows.filter((r) => r.match !== "n/a").map((r) => r.rule))].sort(),
    outOfScope: redocly.rows.filter((r) => r.match === "n/a").map((r) => `${r.rule}@${r.family}`),
  }
  sources.vendorRules["asyncapi-parser"] = genList(gen, "PARSERJS")
  sources.vendorRules["vacuum"] = vacuum.map((r) => r.id)
  sources.vendorRules["spectral-owasp"] = read(join(tools, "data/spectral-owasp.json"))
  sources.vendorRules["buf"] = (spectral["protoapi"] ?? []).map((r) => r.aliases?.[0]).concat("PROTOVALIDATE")
  sources.vendorRules["api-linter"] = (read(join(tools, "data/apilinter.json")) as { id: string }[]).map((r) => r.id)
  const graphqlEslint = read(join(tools, "data/graphql-eslint.json")) as { rules: { id: string }[] }
  sources.vendorRules["graphql-eslint"] = graphqlEslint.rules.map((r) => `@graphql-eslint/${r.id}`)
  return sources
}

// ------------------------------------------------------------------ aliases

const vacuumVersions = (id: string, sources: Sources, ruleVersions: readonly string[]): string[] => {
  // vacuum's JSON Schema document mode lints standalone JSON Schema files, which fast-lint does not: no API cells
  if (sources.vacuum.get(id)?.family === "json-schema") return []
  const formats = sources.vacuum.get(id)?.formats ?? []
  const versions = ordered(formats.flatMap((format) => VACUUM_FORMAT_VERSIONS[format] ?? []))
  const own = intersect(versions, ruleVersions)
  return own.length > 0 ? own : [...ruleVersions]
}

const parserVersions = (id: string): readonly string[] => {
  if (id.startsWith("asyncapi2-")) return ["async2"]
  if (id.startsWith("asyncapi3-")) return ["async3"]
  return ["async2", "async3"]
}

const scopeVersions = (scope: unknown): string[] | undefined =>
  Array.isArray(scope) ? ordered(scope.flatMap((token) => SCOPE_VERSIONS[String(token)] ?? [])) : undefined

const aliasVersions = (alias: Json, sources: Sources, ruleVersions: readonly string[]): string[] => {
  const id = String(alias["id"])
  const scoped = scopeVersions(alias["scope"])
  switch (alias["vendor"]) {
    case "spectral":
      return intersect(sources.spectralVersions.get(id) ?? scoped ?? ruleVersions, ruleVersions)
    case "redocly": {
      const sections = redoclySections(alias["presets"]).map(([section]) => section)
      if (sections.length > 0) return intersect(scoped ?? ordered(sections), ruleVersions)
      const families = (alias["families"] as string[] | undefined) ?? []
      const fromFamilies = ordered(
        families.flatMap((family) => FAMILY_VERSIONS[family === "any" ? "any" : family] ?? []),
      )
      return intersect(scoped ?? (fromFamilies.length > 0 ? fromFamilies : ruleVersions), ruleVersions)
    }
    case "asyncapi-parser":
      return intersect(scoped ?? parserVersions(id), ruleVersions)
    case "vacuum":
      return intersect(scoped ?? vacuumVersions(id, sources, ruleVersions), ruleVersions)
    default:
      return intersect(scoped ?? ruleVersions, ruleVersions)
  }
}

const redoclyRows = (presets: unknown, versions: readonly string[]): Json | undefined => {
  const rows: Json = {}
  for (const [section, row] of redoclySections(presets)) {
    if (!versions.includes(section)) continue
    rows[section] = String(row)
      .split("/")
      .map((cell) => (cell === "-" ? null : cell))
  }
  return Object.keys(rows).length > 0 ? rows : undefined
}

const aliasJson = (alias: Json, sources: Sources, ruleVersions: readonly string[]): Json => {
  const vendor = String(alias["vendor"])
  if (!VENDOR_NAMES.has(vendor)) throw new Error(`unknown vendor ${vendor}`)
  const id = String(alias["id"])
  const versions = aliasVersions(alias, sources, ruleVersions)
  const out: Json = { vendor, id, versions }
  if (Array.isArray(alias["facets"])) out["facets"] = alias["facets"].map(facetName)
  if (alias["composite"] === true) out["composite"] = true
  out["match"] = typeof alias["match"] === "string" ? alias["match"] : "reference"
  // Spectral's defaults for the rules of its rulesets (`invalid-ref` is an engine diagnostic, D-20: no defaults)
  if (vendor === "spectral" && sources.spectralDefaults.has(id)) out["spectral"] = sources.spectralDefaults.get(id)
  if (vendor === "redocly") {
    const rows = redoclyRows(alias["presets"], versions)
    if (rows !== undefined) out["redocly"] = rows
    if (alias["presetOptions"] !== undefined) out["redoclyOptions"] = alias["presetOptions"]
  }
  if (vendor === "asyncapi-parser" && sources.parserDefaults.has(id)) out["spectral"] = sources.parserDefaults.get(id)
  if (vendor === "vacuum" && Array.isArray(alias["presets"]))
    out["vacuum"] = {
      severity: String(alias["severity"]),
      recommended: alias["recommended"] === true,
      presets: alias["presets"].map(String),
    }
  return out
}

// ------------------------------------------------------------------ rules

const NATIVE_WORK: [RegExp, string][] = [
  [/^native: after 1\.0/, "after-1.0"],
  [/^native: productize PoC/, "poc"],
  [/^native: write/, "write"],
  // a Spectral rule fast-lint ported natively (performance step S3): its native profile is the port
  [/^native: written/, "write"],
  [/^existing$/, "existing"],
]

const nativeState = (work: unknown): string => {
  for (const item of Array.isArray(work) ? work.map(String) : [])
    for (const [pattern, state] of NATIVE_WORK) if (pattern.test(item)) return state
  return "none"
}

const SIMPLE_FACETS = /^[a-z0-9-]+(?:, [a-z0-9-]+)*$/

/** A facet as text (YAML reads `[3.0]` as a number). */
const facetName = (facet: unknown): string =>
  typeof facet === "number" && Number.isInteger(facet) ? facet.toFixed(1) : String(facet)

const ruleFacets = (rule: Json, aliases: Json[]): string[] => {
  const fromAliases = [
    ...new Set(aliases.flatMap((alias) => ((alias["facets"] as unknown[] | undefined) ?? []).map(facetName))),
  ]
  const text = typeof rule["facets"] === "string" ? rule["facets"] : ""
  const written = SIMPLE_FACETS.test(text) ? text.split(", ") : []
  return [...new Set([...written, ...fromAliases])]
}

const statusOf = (rule: Json): { status: string; pack?: string } => {
  if (rule["status"] === "candidate") return { status: "candidate" }
  if (rule["status"] === "pack") return { status: "pack", pack: "security" }
  return { status: "core" }
}

const optional = (key: string, value: unknown): Json =>
  value === undefined || value === null || (Array.isArray(value) && value.length === 0) ? {} : { [key]: value }

const versionsOf = (alias: Json): string[] => alias["versions"] as string[]

/**
 * parser-js's defaults per alias: its own rules' from their definition; a parser-js copy of a Spectral rule (the same
 * check, renamed) has the defaults of the Spectral alias it shares versions with.
 */
const withParserDefaults = (aliases: Json[]): Json[] =>
  aliases.map((alias) => {
    if (alias["vendor"] !== "asyncapi-parser" || alias["spectral"] !== undefined) return alias
    const copied = aliases.find(
      (other) =>
        other["vendor"] === "spectral" &&
        other["spectral"] !== undefined &&
        versionsOf(other).some((version) => versionsOf(alias).includes(version)),
    )
    return copied === undefined ? alias : { ...alias, spectral: copied["spectral"] }
  })

const apiRule = (rule: Json, sources: Sources): Json => {
  const id = String(rule["id"])
  const families = (rule["families"] as string[]).map(String)
  const familyVersions = ordered(families.flatMap((family) => FAMILY_VERSIONS[family] ?? []))
  const raw = (rule["aliases"] as Json[]) ?? []
  const aliases = withParserDefaults(raw.map((alias) => aliasJson(alias, sources, familyVersions)))
  const covered = ordered(aliases.flatMap((alias) => alias["versions"] as string[]))
  const native = rule["native"] as Json | undefined
  return {
    id,
    families,
    versions: covered.length > 0 ? covered : familyVersions,
    category: String(rule["category"]),
    summary: String(rule["summary"]),
    ...statusOf(rule),
    aliases,
    ...optional("facets", ruleFacets(rule, raw)),
    ...optional(
      "vendorFacets",
      VENDOR_FACETS.filter((facet) => facet.rules.includes(id)).map(({ name, vendor, versions, summary }) => ({
        name,
        vendor,
        versions,
        summary,
      })),
    ),
    ...optional(
      "native",
      native === undefined
        ? undefined
        : {
            behaviour: String(native["behaviour"]),
            severity: String(native["severity"]),
            recommended: native["recommended"] === true,
          },
    ),
    implementations: {
      spectral: aliases.some((alias) => alias["vendor"] === "spectral"),
      native: nativeState(rule["work"]),
    },
    ...optional("options", typeof rule["options"] === "string" ? rule["options"] : undefined),
    ...optional("pins", typeof rule["pins"] === "string" ? rule["pins"] : undefined),
    ...optional("note", typeof rule["note"] === "string" ? rule["note"] : undefined),
  }
}

const protoRule = (rule: Json): Json => ({
  id: String(rule["id"]),
  families: ["proto"],
  versions: ["proto"],
  category: "protobuf",
  summary: typeof rule["summary"] === "string" ? rule["summary"] : "",
  status: "core",
  aliases: ((rule["aliases"] as Json[]) ?? []).map((alias) => ({
    vendor: String(alias["vendor"]),
    id: String(alias["id"]),
    versions: ["proto"],
    ...(alias["composite"] === true ? { composite: true } : {}),
    match: String(alias["match"]),
  })),
  implementations: { spectral: false, native: nativeState(rule["work"]) === "existing" ? "existing" : "write" },
  ...optional("categories", rule["categories"]),
})

const aipRule = (rule: Json): Json => ({
  id: String(rule["id"]),
  families: ["proto"],
  versions: ["proto"],
  category: "aip",
  summary: typeof rule["summary"] === "string" ? rule["summary"] : "",
  status: "pack",
  pack: "aip",
  aliases: [{ vendor: "api-linter", id: String(rule["alias"]), versions: ["proto"], match: "reference" }],
  implementations: { spectral: false, native: "write" },
})

/**
 * A graphql-eslint schema rule (stage TG): GraphAPI only, its canonical id graphql-eslint's name and its alias the
 * ESLint-qualified `@graphql-eslint/<name>` with the plugin's schema presets.
 */
const graphqlRule = (rule: Json): Json => ({
  id: String(rule["id"]),
  families: ["graphapi"],
  versions: ["graphapi"],
  category: String(rule["category"]),
  summary: String(rule["summary"]),
  status: "core",
  aliases: [
    {
      vendor: "graphql-eslint",
      id: `@graphql-eslint/${String(rule["id"])}`,
      versions: ["graphapi"],
      match: "reference",
      graphqlEslint: { presets: rule["presets"] },
    },
  ],
  native: rule["native"],
  implementations: { spectral: false, native: "existing" },
})

const notRule = (entry: Json): Json => ({
  vendor: String(entry["vendor"]),
  id: String(entry["id"]),
  reason: String(entry["reason"] ?? entry["family"]),
})

// ------------------------------------------------------------------ output

/** The repository's catalog data from the design's inventory. */
export const generate = (
  design: string,
): { api: Json; proto: Json; graphql: Json; presets: Json; routes: Json; vendors: Json } => {
  const yamlFile = join(design, "catalog/unified-rules.yaml")
  const inventory = parse<Json>(readFileSync(yamlFile, "utf8"))
  const sources = readSources(design)
  const header = {
    version: inventory["version"],
    date: inventory["date"],
    source: "fast-linter-design catalog/unified-rules.yaml (generated by scripts/catalog/generate.ts; do not edit)",
  }
  const api = {
    ...header,
    rules: (inventory["rules"] as Json[]).map((rule) => apiRule(rule, sources)),
    notRules: (inventory["not_rules"] as Json[]).map(notRule),
    outOfScope: (inventory["out_of_scope"] as Json[]).map(notRule),
  }
  const proto = {
    ...header,
    rules: [...(inventory["protoapi"] as Json[]).map(protoRule), ...(inventory["aip"] as Json[]).map(aipRule)],
  }
  const graphql = { ...header, rules: ((inventory["graphql"] as Json[] | undefined) ?? []).map(graphqlRule) }
  return {
    api,
    proto,
    graphql,
    presets: spectralPresetsData(api),
    routes: spectralRoutesData(),
    vendors: { ...header, vendors: sources.vendorRules },
  }
}

const compact = (value: unknown, depth: number): boolean =>
  value === null ||
  typeof value !== "object" ||
  depth >= 4 ||
  (Array.isArray(value) && value.every((item) => typeof item !== "object"))

const pretty = (value: unknown, depth: number): string => {
  if (compact(value, depth)) return JSON.stringify(value)
  const pad = " ".repeat(depth + 1)
  const end = " ".repeat(depth)
  if (Array.isArray(value)) return `[\n${value.map((item) => pad + pretty(item, depth + 1)).join(",\n")}\n${end}]`
  const entries = Object.entries(value as Json).map(
    ([key, item]) => `${pad}${JSON.stringify(key)}: ${pretty(item, depth + 1)}`,
  )
  return `{\n${entries.join(",\n")}\n${end}}`
}

/** JSON with one alias, preset row or list per line (readable diffs when the design's inventory changes). */
export const serialize = (value: unknown): string => `${pretty(value, 0)}\n`

const main = (): void => {
  const design = resolve(process.argv[2] ?? DEFAULT_DESIGN)
  const { api, proto, graphql, presets, routes, vendors } = generate(design)
  mkdirSync(DATA_DIR, { recursive: true })
  mkdirSync(dirname(VENDOR_FILE), { recursive: true })
  writeFileSync(join(DATA_DIR, "api.json"), serialize(api))
  writeFileSync(join(DATA_DIR, "proto.json"), serialize(proto))
  writeFileSync(join(DATA_DIR, "graphql.json"), serialize(graphql))
  writeFileSync(join(DATA_DIR, PRESETS_FILE), serialize(presets))
  writeFileSync(join(DATA_DIR, ROUTES_FILE), serialize(routes))
  writeFileSync(VENDOR_FILE, serialize(vendors))
  console.log(
    `catalog: ${(api["rules"] as unknown[]).length} API rules, ${(proto["rules"] as unknown[]).length} protobuf rules written to ${DATA_DIR}`,
  )
}

if (import.meta.main) main()
