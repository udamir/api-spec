// A merged configuration as a `LoadedRuleset`: the layers' views for a document merged and compiled once per
// combination of view keys (a document's `apis`, Spectral overrides and native overrides select views).

import type { Ruleset } from "@api-spec/lint-core"
import type { Catalog, CompatMode, ImplementationProvider } from "@api-spec/lint-rulesets"
import type { LoadedRuleset } from "../definition/compile.ts"
import { compileMerged, type MergedCompilation } from "./compile.ts"
import type { Layer, MergedCell } from "./types.ts"

export interface LayeredOptions {
  readonly catalog: Catalog
  /** Highest precedence first when `ordered`. */
  readonly layers: readonly Layer[]
  readonly ordered: boolean
  readonly builtins: Readonly<Record<string, Ruleset>>
  readonly implementations: readonly ImplementationProvider[]
  /** The file that names the configuration (`fast-lint.yaml`, else the first vendor file). */
  readonly source: string
  /** Notes of loading besides the layers' own. */
  readonly notes?: readonly string[]
  /** `--compat` for the merged cells. */
  readonly compat?: CompatMode | undefined
  /** The protobuf ruleset of the native layer (`fast-lint.yaml` over each module's `buf.yaml`). */
  readonly forProto?: (base: Ruleset, source: string | null) => Ruleset
  /** The ignore files `fast-lint.yaml` names. */
  readonly ignoreFiles?: readonly string[] | undefined
}

/** A merged configuration: every layer of `fast-lint.yaml` and its imports, or vendor files found together. */
export class LayeredRuleset implements LoadedRuleset {
  readonly source: string
  readonly files: readonly string[]
  readonly hasOverrides: boolean
  readonly ruleset: Ruleset
  /** The merge of the document-independent views (what `config print` shows). */
  readonly merged: readonly MergedCell[]
  /** Notes for the user (conflicts, missing implementations, what layers leave out). */
  readonly notes: readonly string[]
  readonly layers: readonly Layer[]
  /** The layers have an order (`fast-lint.yaml` and its imports) rather than being vendor files found together. */
  readonly ordered: boolean
  readonly ignoreFiles?: readonly string[]
  readonly #options: LayeredOptions
  readonly #byKey = new Map<string, Ruleset>()

  constructor(options: LayeredOptions) {
    this.#options = options
    this.layers = options.layers
    this.ordered = options.ordered
    this.source = options.source
    if (options.ignoreFiles !== undefined) this.ignoreFiles = options.ignoreFiles
    this.files = [...new Set(options.layers.flatMap((layer) => layer.files))]
    this.hasOverrides = options.layers.some((layer) => layer.scoped)
    const base = this.#compile(null, [])
    this.ruleset = base.ruleset
    this.merged = base.merged
    this.notes = [...(options.notes ?? []), ...options.layers.flatMap((layer) => layer.notes), ...base.notes]
  }

  forProto(base: Ruleset, source: string | null): Ruleset {
    return this.#options.forProto?.(base, source) ?? base
  }

  forSource(source: string | null, referenced: readonly string[] = []): Ruleset {
    if (source === null || !this.hasOverrides) return this.ruleset
    const views = this.layers.map((layer) => ({ layer: layer.file, view: layer.view(source, referenced) }))
    const key = views.map(({ view }) => view.key).join("\u0000")
    const cached = this.#byKey.get(key)
    if (cached !== undefined) return cached
    const ruleset = this.#merge(views).ruleset
    this.#byKey.set(key, ruleset)
    return ruleset
  }

  #compile(source: string | null, referenced: readonly string[]): MergedCompilation {
    return this.#merge(this.layers.map((layer) => ({ layer: layer.file, view: layer.view(source, referenced) })))
  }

  #merge(views: Parameters<typeof compileMerged>[0]["views"]): MergedCompilation {
    const { catalog, ordered, builtins, implementations, compat } = this.#options
    return compileMerged({ catalog, views, ordered, builtins, implementations, compat })
  }
}
