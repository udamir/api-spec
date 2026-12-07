// Cells → IR (design 14 §14.2, chapter 13 F3): the cells of each catalog rule with equal settings form a group; each
// group is implemented by the providers (the Spectral rules today, native rules from C4) and becomes IR rules
// restricted to the group's versions. An IR rule's result code is the setting's display id, separate from its name:
// the name is the id the setting was written as (the display id unless `compat` changed it), with `#2`, `#3`, ... for
// further rules of the same name. A vendor rule implementing a setting written in its vendor's ids keeps its own id.

import { setOwn, type Format, type ParserOptions, type Rule, type RuleLocations } from "@api-spec/lint-core"
import { cellKey, plainFacet, twinAliasOf, vendorFacetOf } from "./cells.ts"
import { VENDOR_PROFILES } from "./profiles.ts"
import type {
  Catalog,
  CatalogRule,
  CellSetting,
  CompiledCatalog,
  ImplementationProvider,
  ImplementedRule,
  MissingImplementation,
  Profile,
  Setting,
  Vendor,
  Version,
} from "./types.ts"
import { detectionFormats, orderVersions, restrictFormats, versionFormats } from "./versions.ts"

export interface CatalogCompileOptions {
  readonly catalog: Catalog
  /** The winning setting of each cell (a later setting of the same cell replaces an earlier one; layers merge in C3). */
  readonly settings: readonly CellSetting[]
  /** Tried in order for each group; each covers what it can. */
  readonly implementations: readonly ImplementationProvider[]
}

interface Group {
  readonly rule: CatalogRule
  readonly setting: Setting
  readonly versions: Set<Version>
  readonly facets: Set<string | null>
}

const PARSER_OPTIONS: ParserOptions = { duplicateKeys: 0, incompatibleValues: 0 }

/** The vendor a cell is only for: its vendor-only facet's, or its twin alias's (D-90); undefined for a shared cell. */
const cellVendor = (rule: CatalogRule, facet: string | null): Vendor | undefined => {
  const twin = twinAliasOf(facet)
  if (twin !== undefined) return rule.aliases.filter((alias) => alias.id === twin).map((alias) => alias.vendor)[0]
  return vendorFacetOf(rule, facet)?.facet.vendor
}

/**
 * A vendor-only cell (a vendor-only facet, a twin alias's cell) is set only through its vendor, under the vendor's
 * profile (owner decision 2026-12-04, D-90).
 */
const allowed = (rule: CatalogRule, { cell, setting }: CellSetting): boolean => {
  const vendor = cellVendor(rule, cell.facet)
  if (vendor === undefined) return true
  // a vendor without a profile of its own (vacuum: native, D-54) sets its cells under the profile its ids have
  return setting.origin.vendor === vendor && setting.profile === VENDOR_PROFILES[vendor]
}

/** What a setting changes in an IR rule apart from its ids. */
const effectKey = (setting: Setting): string =>
  JSON.stringify([setting.profile, setting.enabled, setting.severity, setting.options])

const settingKeys = new WeakMap<Setting, string>()

/**
 * Cells with equal settings compile together: everything an implementation or a result depends on (kept per setting
 * object: a preset gives all cells of a rule one setting).
 */
const settingKey = (setting: Setting): string => {
  let key = settingKeys.get(setting)
  if (key === undefined) {
    key = `${effectKey(setting)}\u0000${JSON.stringify([setting.displayId, setting.origin.vendor, setting.origin.alias])}`
    settingKeys.set(setting, key)
  }
  return key
}

const groupsOf = (catalog: Catalog, settings: readonly CellSetting[]): Group[] => {
  const winners = new Map<string, CellSetting>()
  for (const item of settings) winners.set(cellKey(item.cell), item)
  const groups = new Map<string, Group>()
  for (const item of winners.values()) {
    const rule = catalog.rules.get(item.cell.rule)
    if (rule === undefined || !allowed(rule, item)) continue
    const key = `${rule.id}\u0000${settingKey(item.setting)}`
    const group = groups.get(key) ?? { rule, setting: item.setting, versions: new Set(), facets: new Set() }
    group.versions.add(item.cell.version)
    group.facets.add(item.cell.facet)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** The versions an IR rule was emitted for, and the setting it was emitted under. */
interface Emitted {
  readonly versions: Set<Version>
  readonly key: string
}

interface Run {
  readonly providers: readonly ImplementationProvider[]
  readonly emitted: Map<Rule, Emitted>
  readonly notes: string[]
}

/** Keeps the versions of a piece not yet emitted (a composite alias implements several catalog rules with one rule). */
const fresh = (piece: ImplementedRule, group: Group, run: Run): Version[] => {
  const key = effectKey(group.setting)
  const done = run.emitted.get(piece.rule) ?? { versions: new Set<Version>(), key }
  run.emitted.set(piece.rule, done)
  const versions = piece.versions.filter((version) => !done.versions.has(version))
  if (versions.length < piece.versions.length && done.key !== key)
    run.notes.push(
      `"${group.setting.displayId}" also implements "${group.rule.id}", whose different setting is not applied`,
    )
  versions.forEach((version) => done.versions.add(version))
  return versions
}

/**
 * The pieces with each native port in the place of the Spectral rules it replaces (stage T3): a copy of the port for
 * each of them, with its texts, formats, alias and versions (the versions the port serves too), so the compiled
 * ruleset lists the same rules in the same order; a port that replaces none of the pieces stays a rule of its own.
 */
const withPorts = (pieces: readonly ImplementedRule[]): ImplementedRule[] => {
  const ports = pieces.filter((piece) => piece.replaces !== undefined)
  if (ports.length === 0) return [...pieces]
  const used = new Set<ImplementedRule>()
  const out = pieces.flatMap((piece): ImplementedRule[] => {
    if (piece.replaces !== undefined) return [piece]
    const port = ports.find((item) => piece.alias !== undefined && item.replaces?.includes(piece.alias.id) === true)
    const versions = piece.versions.filter((version) => port?.versions.includes(version) === true)
    if (port === undefined || piece.alias === undefined || versions.length === 0) return [piece]
    used.add(port)
    const rest = piece.versions.filter((version) => !versions.includes(version))
    const replaced: ImplementedRule = { rule: portRule(port.rule, piece.rule), versions, alias: piece.alias }
    return rest.length === 0 ? [replaced] : [replaced, { ...piece, versions: rest }]
  })
  return out.filter((piece) => !used.has(piece))
}

/** A port in the place of a Spectral rule: the port's behaviour with the Spectral rule's texts and formats. */
const portRule = (port: Rule, replaced: Rule): Rule => ({
  ...port,
  description: replaced.description,
  message: replaced.message,
  documentationUrl: replaced.documentationUrl,
  formats: replaced.formats,
})

/** What the providers give for a group, and the versions none covers. */
const implement = (group: Group, run: Run): { pieces: ImplementedRule[]; missing: Version[] } => {
  const request = {
    rule: group.rule,
    setting: group.setting,
    versions: orderVersions(group.versions),
    facets: [...new Set([...group.facets].map(plainFacet))],
  }
  const pieces: ImplementedRule[] = []
  const covered = new Set<Version>()
  for (const piece of withPorts(run.providers.flatMap((provider) => provider(request)))) {
    piece.versions.forEach((version) => covered.add(version))
    const versions = fresh(piece, group, run)
    if (versions.length > 0) pieces.push({ ...piece, versions })
  }
  return { pieces, missing: request.versions.filter((version) => !covered.has(version)) }
}

/**
 * The location conventions of a profile (chapter 13 F1, F2, F6): Redocly's and the native profile keep the missing
 * member, key ranges and related locations; the Spectral profile keeps the implementation's (Spectral's by default).
 */
const PROFILE_LOCATIONS: Readonly<Record<Profile, RuleLocations | undefined>> = {
  spectral: undefined,
  redocly: { missingMember: "member", keys: true, related: true },
  native: { missingMember: "member", keys: true, related: true },
  "graphql-eslint": { missingMember: "member", keys: true, related: true },
}

/** The name (before `#2`, ...) and result code of a piece. */
interface Ids {
  readonly name: string
  readonly code: string
}

/**
 * A vendor rule implementing a setting written in its vendor's ids is named by its own id, and coded by it unless
 * `compat` gave the setting another display id (D-63); other pieces are named by the written id (the alias, else the
 * canonical id) and coded by the display id.
 */
const idsOf = (piece: ImplementedRule, { rule, setting }: Group): Ids => {
  const written = setting.origin.alias ?? rule.id
  const own = piece.alias?.vendor === setting.origin.vendor ? piece.alias?.id : undefined
  const code = own === undefined || setting.displayId !== written ? setting.displayId : own
  return { name: own ?? written, code }
}

const irRule = (
  piece: ImplementedRule,
  group: Group,
  ids: Ids,
  name: string,
): Rule & { readonly formats: readonly Format[] } => {
  const base = piece.rule
  const formats = base.formats === null ? versionFormats(piece.versions) : restrictFormats(base.formats, piece.versions)
  return {
    ...base,
    name,
    code: ids.code,
    canonical: group.rule.id,
    severity: group.setting.severity,
    enabled: group.setting.enabled,
    formats,
    ...locationsOf(piece, group.setting),
  }
}

/**
 * A Spectral implementation serving the native profile of a Spectral-only rule keeps Spectral's conventions (its
 * results are Spectral's until a native port replaces it); every other rule gets its profile's.
 */
const locationsOf = (piece: ImplementedRule, setting: Setting): { readonly locations?: RuleLocations } => {
  // a port in a Spectral rule's place keeps the Spectral rule's conventions
  if (piece.rule.type === "spectral" || piece.alias?.vendor === "spectral") return {}
  const openapi = piece.versions.every((version) => version.startsWith("oas"))
  const locations =
    setting.origin.vendor === "vacuum" && openapi ? VACUUM_LOCATIONS : PROFILE_LOCATIONS[setting.profile]
  return locations === undefined ? {} : { locations }
}

/**
 * Settings written in vacuum's ids run the native rules on OpenAPI documents with the closest existing node for a
 * missing member, where vacuum's OpenAPI rules report it (at the object that lacks the member; its AsyncAPI and Arazzo
 * rules report at the member, as the native profile does), so vacuum's ignore files and dashboards keep their places
 * (owner direction 2026-12-04: vacuum's results reproduced by rule and location).
 */
const VACUUM_LOCATIONS: RuleLocations = { missingMember: "closest", keys: true, related: true }

/** The name for the first IR rule of a name, then `#2`, `#3`, ... */
const namer = (): ((name: string) => string) => {
  const counts = new Map<string, number>()
  return (name) => {
    const count = (counts.get(name) ?? 0) + 1
    counts.set(name, count)
    return count === 1 ? name : `${name}#${count}`
  }
}

/** Compiles cell settings to an IR ruleset; groups no provider covers are listed as missing, not compiled. */
export const compileCatalog = ({ catalog, settings, implementations }: CatalogCompileOptions): CompiledCatalog => {
  const rules: Record<string, Rule> = {}
  const formats = new Set<Format>()
  const missing: MissingImplementation[] = []
  const run: Run = { providers: implementations, emitted: new Map(), notes: [] }
  const nameOf = namer()
  for (const group of groupsOf(catalog, settings)) {
    const result = implement(group, run)
    for (const piece of result.pieces) {
      const ids = idsOf(piece, group)
      const name = nameOf(ids.name)
      const rule = irRule(piece, group, ids, name)
      rule.formats.forEach((format) => formats.add(format))
      setOwn(rules, name, rule)
    }
    if (result.missing.length > 0) {
      const { profile, displayId } = group.setting
      missing.push({ rule: group.rule.id, profile, displayId, versions: result.missing })
    }
  }
  return {
    ruleset: { rules, formats: detectionFormats(formats), parserOptions: PARSER_OPTIONS, locationOverrides: [] },
    missing,
    notes: run.notes,
  }
}
