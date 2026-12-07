// `loadRuleset(file)`: Spectral CLI's `getRuleset` without Spectral. A YAML or JSON ruleset is migrated (functions,
// extends, formats) and compiled; a JavaScript or TypeScript ruleset is imported (its `@stoplight/spectral-*` imports
// mapped to `@api-spec/lint-compat`) and its default export compiled. Errors are Spectral's.

import { extname, resolve } from "node:path"
import { AspecLintError, errorMessage, isObject, type Ruleset } from "@api-spec/lint-core"
import type { Catalog, CompatMode, ImplementationProvider } from "@api-spec/lint-rulesets"
import { parseJson, parseYaml } from "@api-spec/lint-adapters"
import { defaultBuiltins } from "./builtins.ts"
import { compileRuleset, type LoadedRuleset } from "./definition/compile.ts"
import { isNativeConfigFile, isRedoclyConfigFile } from "./discover.ts"
import type { SourceContext } from "./errors.ts"
import type { ConfigReport } from "./layers/report.ts"
import { defaultIO, type LoaderIO } from "./io.ts"
import { checkRemote, createLocator, isUrl } from "./migrate/locate.ts"
import { migrate, type MigrationContext } from "./migrate/migrate.ts"
import { isMigratable } from "./migrate/schema.ts"
import type { NativeLoadOptions } from "./native/index.ts"
import { isVacuumRuleset } from "./vacuum/detect.ts"

/**
 * Options of loading a configuration file (`loadRuleset`, `LintOptions.loader`). One options object (extension point,
 * design §16.4.8): new optional fields are minor, their default keeps the previous behaviour.
 */
export interface LoadOptions {
  /**
   * @internal File, package and module access (default: Node's file system, `require.resolve`, `@api-spec/lint-compat`).
   */
  readonly io?: Partial<LoaderIO>
  /** Hosts remote (`https:`) YAML/JSON rulesets may be read from, `true` for any host. Default: none (D-06). */
  readonly allowRemote?: boolean | readonly string[]
  /**
   * @internal The rulesets `extends: spectral:oas` and the like name (default: `@api-spec/lint-rulesets`, loaded on first
   * use).
   */
  readonly builtins?: Readonly<Record<string, Ruleset>>
  /** Rule members removed before validation, in every rule of every definition (Azure's `rpcGuidelineCode`, …). */
  readonly ignoreRuleProperties?: readonly string[]
  /**
   * @internal The unified rule catalog (default: `@api-spec/lint-rulesets`' `loadCatalog()`, loaded only when a
   * configuration needs it).
   */
  readonly catalog?: Catalog
  /**
   * @internal Implementations of catalog cells besides the Spectral rules (default: `@api-spec/lint-rulesets`'
   * `loadNativeImplementations()`, the native rule ports and parser-js's rules, loaded only when a configuration needs
   * them).
   */
  readonly implementations?: readonly ImplementationProvider[]
  /** `--compat` (D-54, D-66) for merged configurations: each cell's profile and display id under the mode. */
  readonly compat?: CompatMode
}

const BASIC = /\.(json|ya?ml)$/i

const notFound = (error: unknown): AspecLintError =>
  new AspecLintError("ruleset-not-found", errorMessage(error), { cause: error })

interface Session {
  readonly io: LoaderIO
  readonly options: LoadOptions
  readonly files: Set<string>
  readonly inProgress: Map<string, Record<string, unknown>>
  readonly contexts: Map<string, SourceContext>
}

const readText = async (file: string, session: Session): Promise<string> => {
  session.files.add(file)
  try {
    return isUrl(file) ? (await session.io.fetchText(file)).text : await session.io.readFile(file)
  } catch (error) {
    throw notFound(error)
  }
}

/** Reads a YAML or JSON ruleset and migrates it; a file already being migrated (a cycle) gives its object. */
const readRuleset = async (file: string, session: Session): Promise<Record<string, unknown>> => {
  const existing = session.inProgress.get(file)
  if (existing !== undefined) return existing
  const text = await readText(file, session)
  const parsed = extname(file) === ".json" ? parseJson(text, file) : parseYaml(text, file)
  session.contexts.set(file, { source: file, locate: (path) => parsed.locate(path, false)?.range })
  if (!isMigratable(parsed.data)) throw new AspecLintError("ruleset-invalid", "Invalid ruleset provided")
  const definition: Record<string, unknown> = {}
  session.inProgress.set(file, definition)
  return Object.assign(definition, await migrate(parsed.data, file, migrationContext(session)))
}

/** `@api-spec/lint-compat`'s `Ruleset` keeps the definition it was built from under this key. */
const RULESET_DEFINITION = Symbol.for("@api-spec/lint-compat.ruleset-definition")

/** A module's default export; a compat `Ruleset` stands for its definition. */
const importDefinition = async (file: string, session: Session): Promise<unknown> => {
  session.files.add(file)
  const value = await session.io.importModule(file)
  return isObject(value) && RULESET_DEFINITION in value ? Reflect.get(value, RULESET_DEFINITION) : value
}

const migrationContext = (session: Session): MigrationContext => ({
  locator: createLocator({
    io: session.io,
    builtins: async () => session.options.builtins ?? (await defaultBuiltins()),
    allowRemote: session.options.allowRemote ?? false,
  }),
  readRuleset: (file) => readRuleset(file, session),
  importModule: (file) => importDefinition(file, session),
})

const loadDefinition = async (file: string, session: Session): Promise<unknown> => {
  if (BASIC.test(extname(isUrl(file) ? new URL(file).pathname : file))) return readRuleset(file, session)
  if (isUrl(file))
    throw new AspecLintError("ruleset-invalid", `Remote ruleset ${file} is JavaScript: remote code is never run`)
  const definition = await importDefinition(file, session)
  if (!isObject(definition)) throw new AspecLintError("ruleset-invalid", "No valid export found")
  return definition
}

/** The catalog of the options, else `@api-spec/lint-rulesets`' (both loaded on first use). */
export const catalogOf = async (options: LoadOptions): Promise<Catalog> =>
  options.catalog ?? (await (await import("@api-spec/lint-rulesets")).loadCatalog())

/**
 * The implementations of the options, else `@api-spec/lint-rulesets`' native ones (loaded on first use); the GraphQL rules
 * only for configurations that can name them (`aspec-lint.yaml`), not for Redocly and vacuum files.
 */
export const implementationsOf = async (
  options: LoadOptions,
  graphql = true,
): Promise<readonly ImplementationProvider[]> =>
  options.implementations ?? (await (await import("@api-spec/lint-rulesets")).loadNativeImplementations(graphql))

const builtinsOf = async (options: LoadOptions): Promise<Readonly<Record<string, Ruleset>>> =>
  options.builtins ?? (await defaultBuiltins())

/** What the native front end needs of the options (also what loads the vendor files `import:` names). */
export const nativeLoadOptions = (io: LoaderIO, options: LoadOptions): NativeLoadOptions => ({
  io,
  builtins: () => builtinsOf(options),
  loadSpectral: (path) => loadRuleset(path, options),
  catalog: () => catalogOf(options),
  ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
  implementations: () => implementationsOf(options),
  ...(options.compat === undefined ? {} : { compat: options.compat }),
})

/** A native configuration (`fast-lint.yaml`), through its front end loaded on first use. */
const loadNative = async (file: string, io: LoaderIO, options: LoadOptions): Promise<LoadedRuleset> => {
  const { loadNativeConfig } = await import("./native/index.ts")
  return loadNativeConfig(file, nativeLoadOptions(io, options))
}

/** A `redocly.yaml`, through its front end loaded on first use. */
const loadRedocly = async (file: string, io: LoaderIO, options: LoadOptions): Promise<LoadedRuleset> => {
  const { loadRedoclyConfig } = await import("./redocly/index.ts")
  return loadRedoclyConfig(file, {
    io,
    catalog: await catalogOf(options),
    builtins: await builtinsOf(options),
    implementations: await implementationsOf(options, false),
    ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
    ...(options.compat === undefined ? {} : { compat: options.compat }),
  })
}

/** A local YAML or JSON file that is a vacuum ruleset (its `extends` names a vacuum-only set). */
const isVacuumFile = async (file: string, io: LoaderIO): Promise<boolean> => {
  if (!BASIC.test(extname(file))) return false
  let text: string
  try {
    text = await io.readFile(file)
  } catch {
    return false
  }
  // cheap test first: a Spectral ruleset is parsed once, by its own loader
  if (!/vacuum:|-recommended\b/.test(text)) return false
  return isVacuumRuleset((extname(file) === ".json" ? parseJson(text, file) : parseYaml(text, file)).data)
}

/** A vacuum ruleset, through its front end loaded on first use. */
const loadVacuum = async (file: string, io: LoaderIO, options: LoadOptions): Promise<LoadedRuleset> => {
  const { loadVacuumConfig } = await import("./vacuum/index.ts")
  return loadVacuumConfig(file, {
    io,
    catalog: await catalogOf(options),
    builtins: await builtinsOf(options),
    implementations: await implementationsOf(options, false),
    ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
    ...(options.compat === undefined ? {} : { compat: options.compat }),
  })
}

/**
 * Loads the configuration `file`: a Spectral ruleset (YAML, JSON, JavaScript or TypeScript) as Spectral's CLI does, a
 * `fast-lint.yaml`, a `redocly.yaml`, or a vacuum ruleset (a YAML or JSON file that extends a `vacuum:*` set).
 */
export const loadRuleset = async (file: string, options: LoadOptions = {}): Promise<LoadedRuleset> => {
  const io: LoaderIO = { ...defaultIO, ...options.io }
  const source = isUrl(file) ? file : resolve(file)
  if (isUrl(source)) checkRemote(source, options.allowRemote ?? false)
  else if (isNativeConfigFile(source)) return loadNative(source, io, options)
  else if (isRedoclyConfigFile(source)) return loadRedocly(source, io, options)
  else if (await isVacuumFile(source, io)) return loadVacuum(source, io, options)
  const session: Session = { io, options, files: new Set(), inProgress: new Map(), contexts: new Map() }
  const definition = await loadDefinition(source, session)
  const sourceContext = session.contexts.get(source)
  return compileRuleset(definition, {
    source,
    ...(sourceContext === undefined ? {} : { sourceContext }),
    files: [...session.files],
    ...(options.ignoreRuleProperties === undefined ? {} : { ignoreRuleProperties: options.ignoreRuleProperties }),
  })
}

/**
 * Loads vendor configuration files found together (a Spectral ruleset and a `redocly.yaml`, without `fast-lint.yaml`):
 * one file loads as `loadRuleset` does; several merge without an order (D-55).
 */
export const loadVendorFiles = async (files: readonly string[], options: LoadOptions = {}): Promise<LoadedRuleset> => {
  const [only] = files
  if (files.length === 1 && only !== undefined) return loadRuleset(only, options)
  const { loadVendorLayers } = await import("./layers/vendors.ts")
  const io: LoaderIO = { ...defaultIO, ...options.io }
  return loadVendorLayers(
    files.map((file) => resolve(file)),
    {
      io,
      catalog: await catalogOf(options),
      builtins: await builtinsOf(options),
      implementations: await implementationsOf(options, false),
      ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
      ...(options.compat === undefined ? {} : { compat: options.compat }),
      loadSpectral: (file) => loadRuleset(file, options),
    },
  )
}

/** What a loaded configuration sets, per catalog rule and file (`fast-lint config print`). */
export const describeConfiguration = async (
  loaded: LoadedRuleset,
  options: LoadOptions = {},
): Promise<ConfigReport> => {
  const [{ configReport }, { nativeLayerOf }] = await Promise.all([
    import("./layers/report.ts"),
    import("./native/layered.ts"),
  ])
  const catalog = await catalogOf(options)
  return configReport(catalog, loaded, (item) => nativeLayerOf(catalog, item))
}
