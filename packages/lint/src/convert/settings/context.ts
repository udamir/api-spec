// What every step of a conversion reads: the mapping tables, the native catalog (ids, families, presets, default
// severities, option names), the name of a native preset, and file access.

import type { LoaderIO } from "../../config/index.ts"
import type { NativeCatalog } from "../../native/index.ts"
import type { Mapping } from "../mapping/index.ts"
import type { NativePresetName } from "./draft.ts"

/** The native catalog as the converter reads it. */
export interface CatalogFacts {
  /** True for an id of the catalog. */
  has(id: string): boolean
  /** The families an id runs on (empty for an unknown id). */
  familiesOf(id: string): readonly string[]
  /** The ids a native preset holds. */
  presetIds(preset: NativePresetName): ReadonlySet<string>
  /** The default severity of an id (`warn` for an unknown id). */
  severityOf(id: string): string
  /** The option names of an id; undefined for an unknown id. */
  optionsOf(id: string): readonly string[] | undefined
  /** The name `extends` uses for a native preset (`aspec:recommended`). */
  presetName(preset: NativePresetName): string
}

export interface ConvertContext {
  readonly cwd: string
  readonly mapping: Mapping
  readonly catalog: CatalogFacts
  readonly io: LoaderIO
}

/** The facts of a loaded catalog. */
export const catalogFacts = async (catalog: NativeCatalog): Promise<CatalogFacts> => {
  const { defaultSeverity, PRESET_PREFIX, presetsOf } = await import("../../native/index.ts")
  const presets = new Map<string, Set<string>>()
  for (const spec of catalog.specs)
    for (const preset of presetsOf(spec)) presets.set(preset, (presets.get(preset) ?? new Set()).add(spec.id))
  const first = (id: string) => catalog.byId(id)[0]
  return {
    has: (id) => first(id) !== undefined,
    familiesOf: (id) => catalog.byId(id).flatMap((spec) => spec.families),
    presetIds: (preset) => presets.get(preset) ?? new Set(),
    severityOf: (id) => {
      const spec = first(id)
      return spec === undefined ? "warn" : defaultSeverity(spec)
    },
    optionsOf: (id) => {
      const specs = catalog.byId(id)
      return specs.length === 0 ? undefined : [...new Set(specs.flatMap((spec) => Object.keys(spec.options ?? {})))]
    },
    presetName: (preset) => `${PRESET_PREFIX}${preset}`,
  }
}
