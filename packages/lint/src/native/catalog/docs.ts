// What a rule page shows of a rule of the native catalog: one entry per id (its specs merged: families, versions,
// presets, options and examples of every spec of the id), in id order.

import { codePointCompare } from "../../core/index.ts"
import { FAMILIES, FAMILY_VERSIONS } from "./families.ts"
import { PRESET_NAMES, presetsOf, type PresetName } from "./presets.ts"
import type { NativeCatalog } from "./registry.ts"
import type { NativeCategory, NativePack, NativeRuleSpec, OptionDeclaration, RuleExample } from "./types.ts"

/** One option of a rule page. */
export interface RuleOptionDoc extends OptionDeclaration {
  readonly name: string
}

/** The data of one rule page. */
export interface RuleDoc {
  readonly id: string
  readonly category: NativeCategory
  readonly summary: string
  readonly pack: NativePack | undefined
  /** The families of every spec of the id, in catalog order. */
  readonly families: readonly string[]
  /** The catalog versions the rule runs on, family by family. */
  readonly versions: readonly string[]
  /** The presets that run the rule (on some family), in preset order. */
  readonly presets: readonly PresetName[]
  /** The options of every spec of the id, each name once (the first declaration), in code-point order. */
  readonly options: readonly RuleOptionDoc[]
  /** The examples of every spec, each with its family. */
  readonly examples: readonly RuleExample[]
}

const versionsOf = (spec: NativeRuleSpec): readonly string[] =>
  spec.versions ?? spec.families.flatMap((family) => FAMILY_VERSIONS[family] ?? [])

const optionsOf = (specs: readonly NativeRuleSpec[]): RuleOptionDoc[] => {
  const options = new Map<string, OptionDeclaration>()
  for (const spec of specs)
    for (const [name, declaration] of Object.entries(spec.options ?? {}))
      if (!options.has(name)) options.set(name, declaration)
  return [...options]
    .sort(([a], [b]) => codePointCompare(a, b))
    .map(([name, declaration]) => ({ name, ...declaration }))
}

const docOf = (specs: readonly [NativeRuleSpec, ...NativeRuleSpec[]]): RuleDoc => {
  const [first] = specs
  const families = FAMILIES.filter((family) => specs.some((spec) => spec.families.includes(family)))
  const presets = PRESET_NAMES.filter((preset) => specs.some((spec) => presetsOf(spec).includes(preset)))
  return {
    id: first.id,
    category: first.category,
    summary: first.summary,
    pack: first.pack,
    families,
    versions: [...new Set(specs.flatMap(versionsOf))],
    presets,
    options: optionsOf(specs),
    examples: specs.flatMap((spec) =>
      spec.examples.map((example) => ({ ...example, family: example.family ?? spec.families[0] ?? "" })),
    ),
  }
}

/** The page data of every rule of the catalog, in id order. */
export const ruleDocs = (catalog: NativeCatalog): RuleDoc[] => {
  const ids = [...new Set(catalog.specs.map((spec) => spec.id))]
  return ids.flatMap((id) => {
    const [first, ...rest] = catalog.byId(id)
    return first === undefined ? [] : [docOf([first, ...rest])]
  })
}
