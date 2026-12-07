// The `redocly.yaml` front end (design 13 §13.2, 14 §14.5): the configuration read as Redocly resolves it, compiled to a
// layer of catalog cells under the Redocly profile, with `apis.<alias>.root` scoping (a document that is an API's root
// takes that API's merged configuration). Loaded through `import()` by `loadRuleset`, never at startup.

import { relative } from "node:path"
import { errorMessage, type Format, type Ruleset } from "@api-spec/lint-core"
import { REDOCLY_VERSION_FORMATS } from "@api-spec/lint-functions/assert"
import type { Catalog, CompatMode, ImplementationProvider } from "@api-spec/lint-rulesets"
import { RulesetValidationError } from "../errors.ts"
import type { LoaderIO } from "../io.ts"
import { LayeredRuleset } from "../layers/loaded.ts"
import type { Layer, LayerView } from "../layers/types.ts"
import { isRedoclySeverity, redoclyCells, settingParts, type RedoclyCells } from "./cells.ts"
import { compileConfigurable, type ConfigurableRules } from "./configurable.ts"
import { LINTED_VERSIONS, rulesFor, type Governance } from "./governance.ts"
import type { RedoclyPlugin } from "./plugins.ts"
import { readRedoclyConfig, type RedoclyApi, type RedoclyConfig } from "./read.ts"

export { mergeExtends, rulesFor, type Governance } from "./governance.ts"
export { readRedoclyConfig, type RedoclyApi, type RedoclyConfig } from "./read.ts"
export { redoclyPreset, REDOCLY_PRESETS } from "./presets.ts"

export interface RedoclyLoadOptions {
  readonly io: LoaderIO
  readonly catalog: Catalog
  readonly allowRemote?: boolean | readonly string[]
}

/** What the configuration enables that fast-lint cannot run, as errors (`ctx` names the place). */
const governanceErrors = (governance: Governance, plugins: readonly RedoclyPlugin[], where: string): string[] =>
  LINTED_VERSIONS.flatMap((version) =>
    Object.entries(rulesFor(governance, version)).flatMap(([id, value]) => {
      const { severity, options } = settingParts(value)
      if (!isRedoclySeverity(severity)) return [`${where}${id}: invalid severity "${severity}" (error, warn or off)`]
      const slash = id.indexOf("/")
      const plugin = plugins.find((item) => item.id === id.slice(0, slash))
      if (severity !== "off" && plugin?.rules.has(id.slice(slash + 1)) === true)
        return [`${where}${id}: plugin rules need Redocly's visitor API, which aspec lint does not run`]
      return id.startsWith("rule/") ? assertionErrors(options["assertions"], plugins) : []
    }),
  )

/** Redocly's checks of custom assertion functions (`group-assertion-rules.ts`). */
const assertionErrors = (assertions: unknown, plugins: readonly RedoclyPlugin[]): string[] =>
  Object.keys(typeof assertions === "object" && assertions !== null ? assertions : {}).flatMap((field) => {
    const [id, fn] = field.split("/")
    if (id === undefined || id === "" || fn === undefined || fn === "") return []
    const plugin = plugins.find((item) => item.id === id)
    if (plugin === undefined) return [`Plugin ${id} isn't found.`]
    return Object.hasOwn(plugin.assertions, fn)
      ? []
      : [`Plugin ${id} doesn't export assertions function with name ${fn}.`]
  })

/** Redocly's errors of configurable rule definitions (a misused assertion, a missing `type` or `assertions`). */
const definitionErrors = (catalog: Catalog, governance: Governance, plugins: readonly RedoclyPlugin[]): string[] => {
  try {
    compileConfigurable(redoclyCells({ catalog, governance, own: [], layer: "" }).configurable, plugins)
    return []
  } catch (error) {
    return [errorMessage(error)]
  }
}

const checkConfig = (config: RedoclyConfig, catalog: Catalog): void => {
  const messages = [
    ...governanceErrors(config.governance, config.plugins, ""),
    ...config.apis.flatMap((api) => governanceErrors(api.governance, config.plugins, `apis.${api.alias}: `)),
  ]
  if (messages.length === 0)
    messages.push(
      ...[config.governance, ...config.apis.map((api) => api.governance)].flatMap((governance) =>
        definitionErrors(catalog, governance, config.plugins),
      ),
    )
  const unique = [...new Set(messages)]
  if (unique.length > 0)
    throw new AggregateError(
      unique.map(
        (message) => new RulesetValidationError("invalid-rule-definition", message, [], { source: config.file }),
      ),
      `Invalid Redocly configuration ${config.file}`,
    )
}

const noteOf = (cells: RedoclyCells, configurable: ConfigurableRules): string[] => {
  const notes: string[] = [...configurable.notes]
  if (cells.unknown.length > 0) notes.push(`unknown Redocly rules (not run): ${cells.unknown.join(", ")}`)
  return notes
}

/** Every version Redocly lints: a document of one is never "unrecognized" under a Redocly configuration. */
const REDOCLY_FORMATS: readonly Format[] = Object.values(REDOCLY_VERSION_FORMATS)

const REDOCLY_PARSER_OPTIONS = { duplicateKeys: 0, incompatibleValues: -1 } as const

const view = (key: string, cells: RedoclyCells, configurable: ConfigurableRules): LayerView => ({
  key,
  cells: [...cells.cells.values()],
  rules: configurable.rules,
  custom: Object.keys(configurable.rules),
  formats: [...new Set([...configurable.formats, ...REDOCLY_FORMATS])],
  locationOverrides: [],
  // Redocly reports neither Spectral's incompatible-value parser diagnostic (a number as a mapping key) nor its
  // `invalid-ref` diagnostics (D-54): unresolved references are `no-unresolved-refs`'
  parserOptions: REDOCLY_PARSER_OPTIONS,
  diagnostics: "redocly",
})

/** The layer of a Redocly configuration. */
export const redoclyLayer = (catalog: Catalog, config: RedoclyConfig): Layer => {
  const root = redoclyCells({ catalog, governance: config.governance, own: config.own, layer: config.file })
  const rootRules = compileConfigurable(root.configurable, config.plugins)
  const rootView = view("root", root, rootRules)
  const apiViews = new Map<RedoclyApi, LayerView>()
  const apiView = (api: RedoclyApi): LayerView => {
    let known = apiViews.get(api)
    if (known === undefined) {
      const cells = redoclyCells({ catalog, governance: api.governance, own: api.own, layer: config.file })
      known = view(`api:${api.alias}`, cells, compileConfigurable(cells.configurable, config.plugins))
      apiViews.set(api, known)
    }
    return known
  }
  return {
    file: config.file,
    dialect: "redocly",
    files: config.files,
    notes: noteOf(root, rootRules),
    scoped: config.apis.some((api) => api.root !== undefined),
    view(source) {
      const api =
        source === null
          ? undefined
          : config.apis.find((item) => item.root !== undefined && relative(item.root, source) === "")
      return api === undefined ? rootView : apiView(api)
    },
  }
}

/** Reads a `redocly.yaml` and checks what fast-lint cannot run. */
export const readChecked = async (file: string, options: RedoclyLoadOptions): Promise<RedoclyConfig> => {
  const config = await readRedoclyConfig(file, options)
  checkConfig(config, options.catalog)
  return config
}

/** Loads a `redocly.yaml` as a ruleset (one layer). */
export const loadRedoclyConfig = async (
  file: string,
  options: RedoclyLoadOptions & {
    readonly builtins: Readonly<Record<string, Ruleset>>
    readonly implementations: readonly ImplementationProvider[]
    readonly compat?: CompatMode | undefined
  },
): Promise<LayeredRuleset> => {
  const config = await readChecked(file, options)
  const layer = redoclyLayer(options.catalog, config)
  return new LayeredRuleset({
    catalog: options.catalog,
    layers: [layer],
    ordered: true,
    builtins: options.builtins,
    implementations: options.implementations,
    source: file,
    compat: options.compat,
  })
}
