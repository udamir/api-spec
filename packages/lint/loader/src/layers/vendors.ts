// Vendor files found together without a `fast-lint.yaml` (design 14 §14.5 step 2, D-55): each file compiled with its
// own tool's semantics into a layer, the layers merged without an order (a cell several files set differently runs
// the native rule once at the stricter severity).

import { itemAt, type Ruleset } from "@api-spec/lint-core"
import { dialectOfFile, type Catalog, type CompatMode, type ImplementationProvider } from "@api-spec/lint-rulesets"
import type { LoadedRuleset } from "../definition/compile.ts"
import type { LoaderIO } from "../io.ts"
import { readChecked, redoclyLayer } from "../redocly/index.ts"
import { LayeredRuleset } from "./loaded.ts"
import { spectralLayer } from "./spectral.ts"
import type { Layer } from "./types.ts"

export interface VendorLayersOptions {
  readonly io: LoaderIO
  readonly catalog: Catalog
  readonly builtins: Readonly<Record<string, Ruleset>>
  readonly implementations: readonly ImplementationProvider[]
  readonly allowRemote?: boolean | readonly string[]
  readonly compat?: CompatMode | undefined
  /** Loads a Spectral ruleset as today's loader does. */
  readonly loadSpectral: (file: string) => Promise<LoadedRuleset>
}

/** The layer of one vendor file (a Spectral ruleset, or a `redocly.yaml`). */
export const vendorLayer = async (file: string, options: VendorLayersOptions): Promise<Layer> => {
  if (dialectOfFile(file) !== "redocly") return spectralLayer(options.catalog, await options.loadSpectral(file), file)
  const config = await readChecked(file, {
    io: options.io,
    catalog: options.catalog,
    ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
  })
  return redoclyLayer(options.catalog, config)
}

/** The vendor files merged without an order. */
export const loadVendorLayers = async (
  files: readonly string[],
  options: VendorLayersOptions,
): Promise<LayeredRuleset> => {
  const layers: Layer[] = []
  for (const file of files) layers.push(await vendorLayer(file, options))
  return new LayeredRuleset({
    catalog: options.catalog,
    layers,
    ordered: false,
    builtins: options.builtins,
    implementations: options.implementations,
    source: itemAt(files, 0),
    compat: options.compat,
  })
}
