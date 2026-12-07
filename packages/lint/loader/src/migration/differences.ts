// What changes when a vendor's rule runs as the native rule (design chapters 14 §14.2 and 15): the result code, the
// message (aspec lint's wording, D-75), the behaviour the native rule takes where the vendors differ (kept by options
// where the native rule has them), where results are reported, and the format versions the native rule also checks.

import type { CatalogRule, Version } from "@api-spec/lint-rulesets"
import type { NativeRuleImplementation } from "@api-spec/lint-functions/native"
import type { MigrationDialect } from "./types.ts"

/** Alias match classes whose checks are the same as the catalog rule's (design 14 §14.2). */
const SAME_CHECK = new Set(["reference", "same", "name", "port", "own", "same/no-oas2"])

export interface DifferenceInput {
  readonly rule: CatalogRule
  readonly vendorIds: readonly string[]
  readonly dialect: MigrationDialect
  /** The versions the vendor configuration enables the rule for. */
  readonly versions: readonly Version[]
  /** The options written to keep the vendor's behaviour. */
  readonly options: Readonly<Record<string, unknown>>
  readonly implementations: readonly NativeRuleImplementation[]
}

const codeChange = ({ rule, vendorIds }: DifferenceInput): string[] => {
  const others = vendorIds.filter((id) => id !== rule.id)
  return others.length === 0 ? [] : [`result code ${rule.id} (was ${others.join(", ")})`]
}

/** vacuum's results under its ids already have aspec lint's messages (no vacuum message profile, D-54). */
const messageChange = ({ dialect }: DifferenceInput): string[] =>
  dialect === "vacuum" ? [] : ["message in aspec lint's wording"]

const behaviourChange = ({ rule, dialect, options, implementations }: DifferenceInput): string[] => {
  const behaviour = rule.native?.behaviour
  const kept = Object.keys(options)
  const defaults = implementations.find((item) => item.profiles.includes("native"))?.defaults ?? {}
  const lines: string[] = []
  if (kept.length > 0) {
    const native = Object.fromEntries(kept.map((name) => [name, defaults[name] ?? null]))
    lines.push(`options ${JSON.stringify(options)} keep ${dialect}'s behaviour (native: ${JSON.stringify(native)})`)
  } else if (behaviour !== undefined && behaviour !== "common" && behaviour !== dialect)
    lines.push(`behaviour: the native rule follows ${behaviour}`)
  return lines
}

/** vacuum's ids run the native ports on OpenAPI with a missing member at the object that lacks it (rulesets C12). */
const locationChange = ({ dialect, versions, implementations }: DifferenceInput): string[] =>
  dialect === "vacuum" && implementations.length > 0 && versions.some((version) => version.startsWith("oas"))
    ? ["location: a missing member is reported at the member (vacuum: at the OpenAPI object that lacks it)"]
    : []

/** The alias the vendor ids are, when its check is not the catalog rule's (partial, differs, location, new). */
const matchChange = ({ rule, vendorIds, dialect }: DifferenceInput): string[] => {
  const vendor = dialect === "spectral" ? ["spectral", "spectral-owasp", "asyncapi-parser"] : [dialect]
  const aliases = rule.aliases.filter((alias) => vendor.includes(alias.vendor) && vendorIds.includes(alias.id))
  return [...new Set(aliases.map((alias) => alias.match))]
    .filter((match) => !SAME_CHECK.has(match))
    .map((match) => `check: ${match} match of ${dialect}'s rule${rule.pins === null ? "" : ` (${rule.pins})`}`)
}

const versionChange = ({ rule, versions, implementations }: DifferenceInput): string[] => {
  const families = new Set(implementations.flatMap((item) => item.families ?? []))
  const extra = rule.versions.filter((version) => !versions.includes(version))
  const reached = families.size === 0 ? extra : extra.filter((version) => familyOf(version, families))
  return reached.length === 0 ? [] : [`also checks ${reached.join(", ")}`]
}

const FAMILY: Readonly<Record<Version, string>> = {
  oas2: "openapi",
  oas3_0: "openapi",
  oas3_1: "openapi",
  oas3_2: "openapi",
  async2: "asyncapi",
  async3: "asyncapi",
  arazzo1: "arazzo",
  proto: "protoapi",
  graphapi: "graphapi",
}

const familyOf = (version: Version, families: ReadonlySet<string>): boolean => families.has(FAMILY[version])

/** The differences of the native rule against the vendor's, one line each. */
export const differencesOf = (input: DifferenceInput): string[] => [
  ...codeChange(input),
  ...messageChange(input),
  ...behaviourChange(input),
  ...locationChange(input),
  ...matchChange(input),
  ...versionChange(input),
]
