// A layer view from a compiled ruleset (a Spectral ruleset, or a `fast-lint.yaml` with what it extends): every IR rule
// whose name is a catalog id of the layer's dialect becomes the cell settings of that catalog rule, implemented by the
// layer's own IR rule (so a redefined rule replaces the catalog rule where its layer wins, design 14 §14.5 step 5);
// every other rule is a custom rule. Settings are explicit for the names the file's own `rules` (or overrides) set.

import { AspecLintError, type Rule, type Ruleset } from "@api-spec/lint-core"
import {
  cellKey,
  explicitSettings,
  formatVersions,
  resolveRuleId,
  targetSetting,
  targetSettings,
  type Catalog,
  type CellSetting,
  type Dialect,
  type Resolution,
} from "@api-spec/lint-rulesets"
import type { LayerView } from "./types.ts"

/** A setting by catalog id that the IR has no rule for (`fast-lint.yaml` `rules: { tag-description: warn }`). */
export interface CatalogSetting {
  readonly id: string
  readonly value: unknown
  /** Native options of the catalog rule (`{ severity, options }`). */
  readonly options?: Readonly<Record<string, unknown>> | undefined
}

export interface IrViewInput {
  readonly catalog: Catalog
  /** The configuration file. */
  readonly layer: string
  /** How the names of rules of `type: "native"` resolve (Spectral rules always resolve through Spectral's table). */
  readonly dialect: Dialect
  readonly ruleset: Ruleset
  /** Names the file's own `rules` or matching overrides set. */
  readonly explicit: ReadonlySet<string>
  readonly key: string
  readonly settings?: readonly CatalogSetting[]
}

/** The resolution of a name; undefined for a custom rule (an ambiguous native id is a custom rule's name too). */
const resolve = (catalog: Catalog, dialect: Dialect, name: string): Resolution | undefined => {
  try {
    return resolveRuleId(catalog, dialect, name)
  } catch (error) {
    /* v8 ignore next -- resolveRuleId throws AspecLintError only */
    if (!(error instanceof AspecLintError)) throw error
    return undefined
  }
}

/** The cell settings of one IR rule written as `name`, on the versions its formats reach. */
const ruleCells = (input: IrViewInput, rule: Rule, resolution: Resolution): CellSetting[] => {
  const strength = input.explicit.has(rule.name) ? "explicit" : "preset"
  const versions = rule.formats === null ? undefined : formatVersions(rule.formats)
  return resolution.targets.flatMap((target) => {
    const base = targetSetting(target, { severity: rule.severity, strength, layer: input.layer })
    const setting = { ...base, enabled: rule.enabled !== false && base.enabled }
    return targetSettings(target, setting, versions)
  })
}

/** The view of a compiled ruleset. */
export const irView = (input: IrViewInput): LayerView => {
  const cells = new Map<string, CellSetting>()
  const custom: string[] = []
  const add = (items: readonly CellSetting[]): void => {
    for (const item of items) cells.set(cellKey(item.cell), item)
  }
  for (const rule of Object.values(input.ruleset.rules)) {
    const dialect = rule.type === "spectral" ? "spectral" : input.dialect
    const resolution = resolve(input.catalog, dialect, rule.name)
    if (resolution === undefined) custom.push(rule.name)
    else add(ruleCells(input, rule, resolution))
  }
  for (const { id, value, options } of input.settings ?? [])
    add(
      explicitSettings(input.catalog, input.dialect, id, {
        severity: value,
        layer: input.layer,
        ...(options === undefined ? {} : { options }),
      }) ?? [],
    )
  return {
    key: input.key,
    cells: [...cells.values()],
    rules: input.ruleset.rules,
    custom,
    formats: input.ruleset.formats,
    locationOverrides: input.ruleset.locationOverrides,
    parserOptions: input.ruleset.parserOptions,
  }
}
