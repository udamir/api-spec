// A Spectral ruleset (`.spectral.*`, or one named in `import:`) as a layer: the ruleset as today's loader compiles it
// (Spectral semantics, overrides per document), its rules seen as catalog cells by their Spectral ids.

import type { Ruleset } from "@api-spec/lint-core"
import type { Catalog } from "@api-spec/lint-rulesets"
import type { LoadedRuleset } from "../definition/compile.ts"
import { irView } from "./ir.ts"
import type { Layer, LayerView } from "./types.ts"

let nextKey = 1

/** The layer of a loaded Spectral ruleset. */
export const spectralLayer = (catalog: Catalog, loaded: LoadedRuleset, file: string): Layer => {
  const views = new WeakMap<Ruleset, LayerView>()
  return {
    file,
    dialect: "spectral",
    files: loaded.files.length > 0 ? loaded.files : [file],
    notes: [],
    scoped: loaded.hasOverrides,
    view(source, referenced) {
      const ruleset = source === null || !loaded.hasOverrides ? loaded.ruleset : loaded.forSource(source, referenced)
      const known = views.get(ruleset)
      if (known !== undefined) return known
      const explicit = loaded.explicitRules?.(source) ?? new Set(Object.keys(ruleset.rules))
      const view = irView({ catalog, layer: file, dialect: "spectral", ruleset, explicit, key: String(nextKey++) })
      views.set(ruleset, view)
      return view
    },
  }
}
