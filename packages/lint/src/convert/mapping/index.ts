// The mapping tables (one JSON file per tool, data only): each rule id of a tool with the native rules of the same
// intent and how faithfully they match, each preset with the native preset it starts from and the API types it covers;
// and the node types of configurable rules with their native kinds. Loaded once, checked for shape, and checked
// against the native catalog (every native id and option must exist there).

import { codePointCompare } from "../../core/index.ts"
import type { Reason } from "../types.ts"
import bufTable from "./buf.json" with { type: "json" }
import pluginTable from "./graphql-eslint.json" with { type: "json" }
import nodeTypes from "./redocly-types.json" with { type: "json" }
import assertionTable from "./redocly.json" with { type: "json" }
import rulesetTable from "./spectral.json" with { type: "json" }
import { TOOLS, type Tool } from "./tools.ts"

export type Fidelity = "same" | "similar" | "none"

/** One rule of a tool. */
export interface MappedRule {
  readonly id: string
  /** The native rule ids of the same intent; empty: none. */
  readonly native: readonly string[]
  readonly fidelity: Fidelity
  /** The tool's option → the native option of the same meaning (options without an entry are reported). */
  readonly options?: Readonly<Record<string, string>>
  /** The reason the rule does not convert, when it is not `no-native-equivalent`. */
  readonly reason?: Reason
  readonly note?: string
  /** The presets the rule is part of (`<preset>#recommended`: part of the preset's recommended selection too). */
  readonly presets?: readonly string[]
}

/** A preset of a tool. */
export interface MappedPreset {
  readonly id: string
  /** The native preset the conversion starts from (absent: by the extends mode). */
  readonly native?: "spec" | "recommended" | "all"
  /** The API types the preset's rules check: the native rules outside them are not turned off. */
  readonly families: readonly string[]
  /** The preset whose members this one has (absent: its own). */
  readonly members?: string
  readonly reason?: Reason
  readonly note?: string
}

export interface ToolTable {
  readonly presets: readonly MappedPreset[]
  readonly rules: readonly MappedRule[]
}

/** The tables, by tool. */
export interface Mapping {
  readonly tables: Readonly<Record<Tool, ToolTable>>
  /** The native kinds of a configurable rule's node type; undefined for a type the table does not map. */
  kindsOf(type: string): readonly string[] | undefined
  rule(tool: Tool, id: string): MappedRule | undefined
  preset(tool: Tool, id: string): MappedPreset | undefined
  /** The rules a preset selects (`all`: every member, `recommended`: its recommended members), in table order. */
  members(tool: Tool, preset: MappedPreset, mode: "recommended" | "all"): readonly MappedRule[]
}

const FIDELITIES: ReadonlySet<string> = new Set(["same", "similar", "none"])

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string")

/** The shape problems of one table entry. */
const ruleProblems = (entry: MappedRule): string[] => {
  const problems: string[] = []
  if (!FIDELITIES.has(entry.fidelity)) problems.push(`has the fidelity "${entry.fidelity}"`)
  if ((entry.fidelity === "none") !== (entry.native.length === 0))
    problems.push(`has the fidelity "${entry.fidelity}" with ${String(entry.native.length)} native ids`)
  if (!isStringList(entry.native)) problems.push("has native ids that are not strings")
  return problems
}

/** The shape problems of the tables: entry shapes, duplicate ids, presets that rules name but the table lacks. */
export const tableProblems = (tables: Readonly<Record<string, ToolTable>>): string[] => {
  const problems: string[] = []
  for (const [tool, table] of Object.entries(tables)) {
    const presets = new Set(table.presets.map((preset) => preset.id))
    const seen = new Set<string>()
    for (const entry of table.rules) {
      if (seen.has(entry.id)) problems.push(`${tool} "${entry.id}" is listed twice`)
      seen.add(entry.id)
      problems.push(...ruleProblems(entry).map((problem) => `${tool} "${entry.id}" ${problem}`))
      for (const preset of entry.presets ?? [])
        if (!presets.has(preset.replace(/#recommended$/, "")))
          problems.push(`${tool} "${entry.id}" names the unknown preset "${preset}"`)
    }
    for (const preset of table.presets)
      if (preset.members !== undefined && !presets.has(preset.members))
        problems.push(`${tool} preset "${preset.id}" takes the members of the unknown preset "${preset.members}"`)
  }
  return problems
}

/** What a catalog check needs of the native catalog: the ids and the options of each id. */
export interface CatalogView {
  /** The option names of an id; undefined for an unknown id. */
  optionsOf(id: string): readonly string[] | undefined
}

/** The native ids and options one entry names that the catalog lacks. */
const entryProblems = (tool: string, entry: MappedRule, catalog: CatalogView): string[] =>
  entry.native.flatMap((id) => {
    const options = catalog.optionsOf(id)
    if (options === undefined) return [`${tool} ${entry.id} → ${id}: no such native rule`]
    return Object.values(entry.options ?? {})
      .filter((option) => !options.includes(option))
      .map((option) => `${tool} ${entry.id} → ${id}: no native option "${option}"`)
  })

/** The native ids and options the tables name that the catalog lacks, as `<tool> <id> → <native id>` lines. */
export const catalogProblems = (mapping: Mapping, catalog: CatalogView, extra: readonly string[] = []): string[] => {
  const problems = new Set<string>(extra)
  for (const tool of TOOLS)
    for (const entry of mapping.tables[tool].rules)
      for (const line of entryProblems(tool, entry, catalog)) problems.add(line)
  return [...problems].sort(codePointCompare)
}

/** The tables as `Mapping`. */
export const buildMapping = (
  tables: Readonly<Record<Tool, ToolTable>>,
  types: Readonly<Record<string, readonly string[]>>,
): Mapping => {
  const rules = new Map<string, MappedRule>()
  const presets = new Map<string, MappedPreset>()
  for (const tool of TOOLS) {
    for (const entry of tables[tool].rules) rules.set(`${tool}\0${entry.id}`, entry)
    for (const entry of tables[tool].presets) presets.set(`${tool}\0${entry.id}`, entry)
  }
  return {
    tables,
    kindsOf: (type) => (Object.hasOwn(types, type) ? types[type] : undefined),
    rule: (tool, id) => rules.get(`${tool}\0${id}`),
    preset: (tool, id) => presets.get(`${tool}\0${id}`),
    members: (tool, preset, mode) => {
      const name = preset.members ?? preset.id
      const tag = mode === "all" ? name : `${name}#recommended`
      const recommendedTagged = tables[tool].rules.some((entry) => entry.presets?.includes(`${name}#recommended`))
      const wanted = mode === "recommended" && !recommendedTagged ? name : tag
      return tables[tool].rules.filter((entry) => entry.presets?.includes(wanted) === true)
    },
  }
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the JSON tables, checked by `tableProblems`
const TABLES = {
  spectral: rulesetTable,
  redocly: assertionTable,
  "graphql-eslint": pluginTable,
  buf: bufTable,
} as unknown as Readonly<Record<Tool, ToolTable>>

/** The mapping tables of the package. */
export const MAPPING: Mapping = buildMapping(TABLES, nodeTypes.types)
