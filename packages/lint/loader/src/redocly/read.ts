// Reads a `redocly.yaml` as Redocly CLI 2.87.0 resolves it for `lint` (design 13 §13.2; `config/config-resolvers.ts`,
// `bundle-extends.ts`, `utils.ts`): plugins first, then `extends` entries in order (built-in presets, plugin presets
// `<id>/<name>`, local files, remote files from allowed hosts) merged before the file's own sections, and each
// `apis.<alias>` block (its own `extends` bundled the same way) merged over the root. Without `extends` a file is taken
// as written (no `recommended` default once a `redocly.yaml` exists).

import { dirname, extname, resolve } from "node:path"
import { errorMessage, isPlainObject, type JsonObject, type JsonPath } from "@api-spec/lint-core"
import { parseYaml } from "@api-spec/lint-adapters"
import type { Catalog } from "@api-spec/lint-rulesets"
import { located, RulesetValidationError, type RulesetValidationErrorCode, type SourceContext } from "../errors.ts"
import type { LoaderIO } from "../io.ts"
import { isUrl } from "../migrate/locate.ts"
import { mergeExtends, sectionsOf, type Governance } from "./governance.ts"
import { loadPlugins, type RedoclyPlugin } from "./plugins.ts"
import { isRedoclyPreset, redoclyPreset } from "./presets.ts"

/** One API of `apis`: its entry document and its merged configuration. */
export interface RedoclyApi {
  readonly alias: string
  /** The entry document (absolute), when `root` is given. */
  readonly root: string | undefined
  readonly governance: Governance
  /** The sections the root file and the API block write themselves (their settings are explicit, D-55). */
  readonly own: readonly Governance[]
}

export interface RedoclyConfig {
  readonly file: string
  /** The merged configuration of the root (no API). */
  readonly governance: Governance
  readonly own: readonly Governance[]
  readonly apis: readonly RedoclyApi[]
  readonly plugins: readonly RedoclyPlugin[]
  /** Every file read. */
  readonly files: readonly string[]
}

export interface RedoclyReadOptions {
  readonly io: LoaderIO
  readonly catalog: Catalog
  /** Hosts remote configurations may be read from, `true` for any (D-06); default none. */
  readonly allowRemote?: boolean | readonly string[]
}

interface Session extends RedoclyReadOptions {
  readonly files: string[]
  readonly plugins: RedoclyPlugin[]
  readonly errors: RulesetValidationError[]
}

interface Place {
  readonly context: SourceContext
  readonly path: JsonPath
}

const PROCESSORS =
  /^(?:(?:oas2|oas3_0|oas3_1|oas3_2|async2|async3|arazzo1|arazzo1_1|overlay1|openrpc1)Preprocessors|preprocessors)$/

/** Built-in presets of Redocly that configure no lint rule (`diff-recommended`: the `diff` command's rules). */
const NON_LINT_PRESETS: ReadonlySet<string> = new Set(["diff-recommended"])

const errorAt = (place: Place, message: string, code: RulesetValidationErrorCode = "generic-validation-error") =>
  located(new RulesetValidationError(code, message, place.path.map(String)), place.context)

const hostAllowed = (url: string, allowRemote: RedoclyReadOptions["allowRemote"]): boolean =>
  allowRemote === true || (Array.isArray(allowRemote) && allowRemote.includes(new URL(url).host))

interface Parsed {
  readonly data: JsonObject
  readonly context: SourceContext
}

const parseText = (text: string, file: string): Parsed => {
  const parsed = parseYaml(text, file)
  const context: SourceContext = { source: file, locate: (path) => parsed.locate(path, false)?.range }
  const syntax = parsed.diagnostics.find((diagnostic) => diagnostic.severity === 0)
  if (syntax !== undefined) throw new AggregateError([errorAt({ context, path: [] }, syntax.message)])
  if (!isPlainObject(parsed.data))
    throw new AggregateError([errorAt({ context, path: [] }, "a Redocly configuration must be an object")])
  return { data: parsed.data, context }
}

/** Reads and parses a configuration file (a URL only from an allowed host). */
const readConfig = async (file: string, from: Place | undefined, session: Session): Promise<Parsed | undefined> => {
  session.files.push(file)
  try {
    if (!isUrl(file)) return parseText(await session.io.readFile(file), file)
    if (!hostAllowed(file, session.allowRemote))
      throw new Error(`remote configuration ${file} is not read: its host is not allowed (allowRemote)`)
    return parseText((await session.io.fetchText(file)).text, file)
  } catch (error) {
    if (error instanceof AggregateError) throw error
    const message = `Could not read configuration ${file}: ${errorMessage(error)}`
    if (from === undefined)
      throw new AggregateError([new RulesetValidationError("generic-validation-error", message, [])], "", {
        cause: error,
      })
    session.errors.push(errorAt(from, message, "invalid-extend-definition"))
    return undefined
  }
}

/** Configured preprocessors change the document before linting: fast-lint has no such stage (design 13 §13.2). */
const checkProcessors = (node: JsonObject, place: Place, session: Session): void => {
  for (const [key, value] of Object.entries(node)) {
    if (!PROCESSORS.test(key) || !isPlainObject(value)) continue
    for (const [name, setting] of Object.entries(value))
      if (setting !== "off")
        session.errors.push(
          errorAt(
            { ...place, path: [...place.path, key, name] },
            `preprocessor "${name}" changes the document before linting, which aspec lint does not do: remove it or set it to off`,
          ),
        )
  }
}

/** A preset name: a built-in configuration, or `<plugin id>/<config name>`. */
const presetOf = (name: string, place: Place, session: Session): Governance | undefined => {
  const slash = name.indexOf("/")
  if (slash < 0) {
    if (isRedoclyPreset(name)) return redoclyPreset(session.catalog, name)
    if (NON_LINT_PRESETS.has(name)) return {}
    session.errors.push(
      errorAt(place, `Invalid config ${name}: there is no such built-in config.`, "invalid-extend-definition"),
    )
    return undefined
  }
  const [id, config] = [name.slice(0, slash), name.slice(slash + 1)]
  const plugin = session.plugins.find((item) => item.id === id)
  const preset = plugin !== undefined && Object.hasOwn(plugin.configs, config) ? plugin.configs[config] : undefined
  if (preset !== undefined) return preset
  const message =
    plugin === undefined
      ? `Invalid config ${name}: plugin ${id} is not included.`
      : `Invalid config ${name}: plugin ${id} doesn't export config with name ${config}.`
  session.errors.push(errorAt(place, message, "invalid-extend-definition"))
  return undefined
}

const isPresetName = (item: string): boolean => !isUrl(item) && extname(item) === ""

/** Where a node is: its file and its place in the file. */
interface At {
  readonly file: string
  readonly place: Place
}

/** One `extends` entry as governance. */
const extension = async (item: string, { file, place }: At, session: Session, stack: Set<string>) => {
  if (isPresetName(item)) return presetOf(item, place, session)
  const target = isUrl(item) ? item : isUrl(file) ? new URL(item, file).href : resolve(dirname(file), item)
  if (stack.has(target)) return undefined
  const parsed = await readConfig(target, place, session)
  return parsed === undefined ? undefined : bundleFile(target, parsed, session, stack)
}

/** The sections of a node with its `extends` merged before them (`bundleExtends`). */
const bundleNode = async (node: JsonObject, { file, place }: At, session: Session, stack: Set<string>) => {
  checkProcessors(node, place, session)
  const own = sectionsOf(node)
  const list = node["extends"]
  if (list === undefined || list === null) return own
  if (!Array.isArray(list) || list.some((item) => typeof item !== "string")) {
    session.errors.push(
      errorAt(
        { ...place, path: [...place.path, "extends"] },
        "Configuration format not detected in extends: values must be strings.",
        "invalid-extend-definition",
      ),
    )
    return own
  }
  const extended: Governance[] = []
  for (const [index, item] of list.entries()) {
    if (typeof item !== "string" || item === "") continue
    const at = { ...place, path: [...place.path, "extends", index] }
    const governance = await extension(item, { file, place: at }, session, stack)
    if (governance !== undefined) extended.push(governance)
  }
  return mergeExtends([...extended, own])
}

/** A configuration file: its plugins loaded, then its root node bundled. */
async function bundleFile(file: string, parsed: Parsed, session: Session, stack: Set<string>): Promise<Governance> {
  await addPlugins(parsed, file, session)
  const at = { file, place: { context: parsed.context, path: [] } }
  return bundleNode(parsed.data, at, session, new Set([...stack, file]))
}

const addPlugins = async (parsed: Parsed, file: string, session: Session): Promise<void> => {
  try {
    for (const plugin of await loadPlugins(parsed.data["plugins"], file, session.io))
      if (!session.plugins.some((known) => known.id === plugin.id && known.file === plugin.file))
        session.plugins.push(plugin)
  } catch (error) {
    session.errors.push(errorAt({ context: parsed.context, path: ["plugins"] }, errorMessage(error)))
  }
}

const apisOf = async (parsed: Parsed, root: Governance, file: string, session: Session): Promise<RedoclyApi[]> => {
  const apis = parsed.data["apis"]
  const own = sectionsOf(parsed.data)
  const result: RedoclyApi[] = []
  for (const [alias, api] of Object.entries(isPlainObject(apis) ? apis : {})) {
    if (!isPlainObject(api)) continue
    const place = { context: parsed.context, path: ["apis", alias] }
    const bundled = await bundleNode(api, { file, place }, session, new Set([file]))
    const entry = api["root"]
    result.push({
      alias,
      root: typeof entry === "string" ? resolve(dirname(file), entry) : undefined,
      governance: mergeExtends([root, bundled]),
      own: [own, sectionsOf(api)],
    })
  }
  return result
}

/** Reads a `redocly.yaml`; throws an `AggregateError` of located validation errors. */
export const readRedoclyConfig = async (file: string, options: RedoclyReadOptions): Promise<RedoclyConfig> => {
  const session: Session = { ...options, files: [], plugins: [], errors: [] }
  const parsed = await readConfig(file, undefined, session)
  /* v8 ignore next -- readConfig throws for the root file */
  if (parsed === undefined) throw new Error(`Could not read ${file}`)
  const governance = await bundleFile(file, parsed, session, new Set())
  const apis = await apisOf(parsed, governance, file, session)
  if (session.errors.length > 0) throw new AggregateError(session.errors, `Invalid Redocly configuration ${file}`)
  return {
    file,
    governance,
    own: [sectionsOf(parsed.data)],
    apis,
    plugins: session.plugins,
    files: session.files,
  }
}
