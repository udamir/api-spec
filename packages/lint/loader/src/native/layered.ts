// `aspec-lint.yaml` as the top layer (design 14 §14.5): settings naming catalog rules its IR does not have (canonical
// ids, unambiguous vendor ids, D-65) and the vendor files of `import:` (`.spectral.*`, `redocly.yaml`), each compiled
// with its own tool's semantics into a layer. Precedence: `aspec-lint.yaml`, then the imports, a later import above an
// earlier one. Loaded on first use by the native front end.

import { dirname, resolve } from "node:path"
import { errorMessage, AspecLintError, getProp, isPlainObject, type Ruleset } from "@aspec/lint-core"
import { dialectOfFile, resolveRuleId, type Catalog, type Dialect } from "@aspec/lint-rulesets"
import type { LoadedRuleset } from "../definition/compile.ts"
import { aggregated, type RulesetValidationError } from "../errors.ts"
import { irView } from "../layers/ir.ts"
import { LayeredRuleset } from "../layers/loaded.ts"
import { spectralLayer } from "../layers/spectral.ts"
import type { Layer, LayerView } from "../layers/types.ts"
import { isUrl } from "../migrate/locate.ts"
import { readChecked, redoclyLayer } from "../redocly/index.ts"
import type { Scopes } from "./apis.ts"
import { unknownRule } from "./build.ts"
import { errorAt, type Collected, type Operation, type Place } from "./collect.ts"
import { NativeRuleset, type NativeLoadOptions } from "./index.ts"

export interface LayeredNativeInput {
  readonly collected: Collected
  readonly ruleset: Ruleset
  readonly scopes: Scopes
  /** Settings the IR has no rule for. */
  readonly unknown: readonly Operation[]
  readonly errors: RulesetValidationError[]
  readonly options: NativeLoadOptions
}

/** The error of a setting no catalog id resolves (or that names rules ambiguously). */
const resolutionError = (catalog: Catalog, operation: Operation): RulesetValidationError | undefined => {
  try {
    return resolveRuleId(catalog, "native", operation.name) === undefined ? unknownRule(operation) : undefined
  } catch (error) {
    /* v8 ignore next -- resolveRuleId throws AspecLintError only */
    if (!(error instanceof AspecLintError)) throw error
    return unknownRule(operation, error.message)
  }
}

/** The layer of a native configuration (any `LoadedRuleset` that is one), for `config print`. */
export const nativeLayerOf = (catalog: Catalog, loaded: LoadedRuleset): Layer | undefined =>
  loaded instanceof NativeRuleset ? nativeLayer(catalog, loaded) : undefined

/**
 * The formats the native layer brings: none without IR rules, so a `aspec-lint.yaml` that only imports vendor files
 * lints as they do (no `unrecognized-format` for documents a Spectral ruleset without formats lints); only its rules'
 * formats when every rule is a declarative rule with formats (what `aspec lint convert` writes beside the import of
 * the vendor file, whose formats stay the registered ones); else every format declarative rules can see.
 */
const ownFormats = (view: LayerView): LayerView["formats"] => {
  const rules = Object.values(view.rules)
  if (rules.length === 0) return []
  const declared = rules.map((rule) => (rule.type === "native" && rule.canonical === undefined ? rule.formats : null))
  if (declared.some((formats) => formats === null)) return view.formats
  return [...new Set(declared.flatMap((formats) => formats ?? []))]
}

/**
 * What the native layer brings of its own: parser options only when the file writes them (Redocly's parser options
 * stay), formats as `ownFormats` says.
 */
const ownView = (native: NativeRuleset, view: LayerView): LayerView => ({
  ...view,
  formats: ownFormats(view),
  parserOptions: native.ownParserOptions ? view.parserOptions : undefined,
})

/** The layer of the native configuration. */
const nativeLayer = (catalog: Catalog, native: NativeRuleset): Layer => {
  const views = new Map<string, LayerView>()
  return {
    file: native.source,
    dialect: "native",
    files: native.files,
    notes: [],
    scoped: native.hasOverrides,
    view(source) {
      const parts = native.parts(source)
      const known = views.get(parts.key)
      if (known !== undefined) return known
      const view = ownView(native, irView({ catalog, layer: native.source, dialect: "native", ...parts }))
      views.set(parts.key, view)
      return view
    },
  }
}

/** One `import:` entry: a file and its dialect (written, or known from the file name). */
export const importOf = (
  entry: unknown,
  file: string,
): { readonly file: string; readonly dialect: Dialect | undefined } => {
  const written = isPlainObject(entry) ? String(entry["file"]) : String(entry)
  const path = isUrl(written) ? written : resolve(dirname(file), written)
  const dialect = isPlainObject(entry) ? getProp(entry, "dialect") : undefined
  const named = dialect === "spectral" || dialect === "redocly" || dialect === "vacuum" ? dialect : undefined
  return { file: path, dialect: named ?? dialectOfFile(path) }
}

/** The errors a failed import load stands for, at the entry. */
export const importErrors = (error: unknown, place: Place): RulesetValidationError[] => {
  const inner = aggregated(error) ?? [error]
  return inner.map((item) => errorAt(place, errorMessage(item), "invalid-extend-definition"))
}

const importLayer = async (entry: unknown, catalog: Catalog, input: LayeredNativeInput) => {
  const { options, collected } = input
  const { file, dialect } = importOf(entry, collected.root.file)
  if (dialect === "spectral") return spectralLayer(catalog, await options.loadSpectral(file), file)
  if (dialect === "redocly") {
    const config = await readChecked(file, {
      io: options.io,
      catalog,
      ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
    })
    return redoclyLayer(catalog, config)
  }
  if (dialect === "vacuum") {
    const { loadVacuumLayer } = await import("../vacuum/index.ts")
    return loadVacuumLayer(file, {
      io: options.io,
      catalog,
      ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
    })
  }
  throw new Error(
    dialect === undefined
      ? `cannot tell the configuration kind of ${file}: write { file, dialect: spectral | redocly | vacuum }`
      : `${dialect} configurations cannot be imported yet`,
  )
}

/** The layers of `import:`, in the list's order. */
const importLayers = async (catalog: Catalog, input: LayeredNativeInput): Promise<Layer[]> => {
  const list = input.collected.root.data["import"]
  const layers: Layer[] = []
  for (const [index, entry] of (Array.isArray(list) ? list : []).entries()) {
    const place = { context: input.collected.root.context, path: ["import", index] }
    try {
      layers.push(await importLayer(entry, catalog, input))
    } catch (error) {
      input.errors.push(...importErrors(error, place))
    }
  }
  return layers
}

/** The protobuf rules a catalog id or alias names (their canonical ids are the protoapi rules' names). */
const protoNamesOf =
  (catalog: Catalog) =>
  (name: string): readonly string[] => {
    try {
      const resolution = resolveRuleId(catalog, "native", name)
      return (resolution?.targets ?? [])
        .filter(({ rule }) => rule.versions.includes("proto"))
        .map(({ rule }) => rule.id)
    } catch {
      return []
    }
  }

/** The configuration merged with its catalog settings and imports. */
export const layeredNative = async (input: LayeredNativeInput): Promise<LayeredRuleset> => {
  const { collected, options, errors } = input
  const catalog = await options.catalog()
  for (const operation of input.unknown) {
    const error = resolutionError(catalog, operation)
    if (error !== undefined) errors.push(error)
  }
  const imports = await importLayers(catalog, input)
  if (errors.length > 0) throw new AggregateError(errors, `Invalid aspec lint configuration ${collected.root.file}`)
  const native = new NativeRuleset(collected, input.ruleset, input.scopes, protoNamesOf(catalog))
  return new LayeredRuleset({
    catalog,
    layers: [nativeLayer(catalog, native), ...imports.toReversed()],
    ordered: true,
    builtins: await options.builtins(),
    implementations: await options.implementations(),
    source: collected.root.file,
    compat: options.compat,
    forProto: (base, source) => native.forProto(base, source),
    ignoreFiles: native.ignoreFiles,
  })
}
