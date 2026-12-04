// `loadRuleset(file)`: Spectral CLI's `getRuleset` without Spectral. A YAML or JSON ruleset is migrated (functions,
// extends, formats) and compiled; a JavaScript or TypeScript ruleset is imported (its `@stoplight/spectral-*` imports
// mapped to `@fast-lint/compat`) and its default export compiled. Errors are Spectral's.

import { extname, resolve } from "node:path"
import { FastLintError, errorMessage, isObject, type Ruleset } from "@fast-lint/core"
import { parseJson, parseYaml } from "@fast-lint/adapters"
import { defaultBuiltins } from "./builtins.ts"
import { compileRuleset, type LoadedRuleset } from "./definition/compile.ts"
import { isNativeConfigFile } from "./discover.ts"
import type { SourceContext } from "./errors.ts"
import { defaultIO, type LoaderIO } from "./io.ts"
import { checkRemote, createLocator, isUrl } from "./migrate/locate.ts"
import { migrate, type MigrationContext } from "./migrate/migrate.ts"
import { isMigratable } from "./migrate/schema.ts"

export interface LoadOptions {
  /** File, package and module access (default: Node's file system, `require.resolve`, `@fast-lint/compat`). */
  readonly io?: Partial<LoaderIO>
  /** Hosts remote (`https:`) YAML/JSON rulesets may be read from, `true` for any host. Default: none (D-06). */
  readonly allowRemote?: boolean | readonly string[]
  /** The rulesets `extends: spectral:oas` and the like name (default: `@fast-lint/rulesets`, loaded on first use). */
  readonly builtins?: Readonly<Record<string, Ruleset>>
  /** Rule members removed before validation, in every rule of every definition (Azure's `rpcGuidelineCode`, …). */
  readonly ignoreRuleProperties?: readonly string[]
}

const BASIC = /\.(json|ya?ml)$/i

const notFound = (error: unknown): FastLintError =>
  new FastLintError("ruleset-not-found", errorMessage(error), { cause: error })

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
  if (!isMigratable(parsed.data)) throw new FastLintError("ruleset-invalid", "Invalid ruleset provided")
  const definition: Record<string, unknown> = {}
  session.inProgress.set(file, definition)
  return Object.assign(definition, await migrate(parsed.data, file, migrationContext(session)))
}

/** `@fast-lint/compat`'s `Ruleset` keeps the definition it was built from under this key. */
const RULESET_DEFINITION = Symbol.for("@fast-lint/compat.ruleset-definition")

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
    throw new FastLintError("ruleset-invalid", `Remote ruleset ${file} is JavaScript: remote code is never run`)
  const definition = await importDefinition(file, session)
  if (!isObject(definition)) throw new FastLintError("ruleset-invalid", "No valid export found")
  return definition
}

/** A native configuration (`fast-lint.yaml`), through its front end loaded on first use. */
const loadNative = async (file: string, io: LoaderIO, options: LoadOptions): Promise<LoadedRuleset> => {
  const { loadNativeConfig } = await import("./native/index.ts")
  return loadNativeConfig(file, { io, builtins: async () => options.builtins ?? (await defaultBuiltins()) })
}

/** Loads the ruleset file `file` (YAML, JSON, JavaScript or TypeScript) as Spectral's CLI does. */
export const loadRuleset = async (file: string, options: LoadOptions = {}): Promise<LoadedRuleset> => {
  const io: LoaderIO = { ...defaultIO, ...options.io }
  const source = isUrl(file) ? file : resolve(file)
  if (isUrl(source)) checkRemote(source, options.allowRemote ?? false)
  else if (isNativeConfigFile(source)) return loadNative(source, io, options)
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
