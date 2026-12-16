// Loads a Spectral configuration with Spectral's own packages: a ruleset file through its bundler (extends, custom
// functions, JavaScript and TypeScript rulesets), or presets and ruleset files extended by an `aspec-lint.yaml` with
// their modes and severity settings. Remote rulesets and remote documents are refused. A vacuum ruleset loads as the
// Spectral ruleset it is: `vacuum:*` extends are refused, members Spectral's schema rejects are dropped. A ruleset file
// extended with its rules off drops its `vacuum:*` extends instead of refusing them: no setting can turn on a rule of
// vacuum's built-in sets (Spectral does not define them), so none of their rules could run.

import { dirname, extname, join, resolve } from "node:path"
import { Agent } from "node:https"
import { AspecLintError, codePointCompare, getProp, isPlainObject } from "../../core/index.ts"
import { parseYaml } from "../../parse/index.ts"
import type { ExtendsMode, ToolConfig, ToolIO, ToolRuleSetting } from "../contract.ts"
import { loadPackages, type ToolPackage } from "../io.ts"

export const SPECTRAL_PACKAGES: readonly ToolPackage[] = [
  { name: "@stoplight/spectral-core", majors: [1] },
  { name: "@stoplight/spectral-parsers", majors: [1] },
  { name: "@stoplight/spectral-ref-resolver", majors: [1] },
  {
    name: "@stoplight/spectral-ruleset-bundler",
    specifier: "@stoplight/spectral-ruleset-bundler/with-loader",
    majors: [1],
  },
  { name: "@stoplight/spectral-rulesets", majors: [1] },
]

/** The preset aliases and the export of the rulesets package each names. */
export const PRESETS: Readonly<Record<string, string>> = {
  "spectral:oas": "oas",
  "spectral:asyncapi": "asyncapi",
  "spectral:arazzo": "arazzo",
}

/** What the runner uses of Spectral's packages (typed from their declarations, read through `Reflect`). */
export interface SpectralModules {
  readonly Spectral: new (options: { resolver: unknown }) => SpectralInstance
  readonly Document: new (text: string, parser: unknown, source?: string) => unknown
  readonly Ruleset: new (definition: unknown, context: { severity: ExtendsMode; source: string }) => SpectralRuleset
  readonly Yaml: unknown
  readonly createHttpAndFileResolver: (options: { agent: Agent }) => unknown
  readonly bundleAndLoadRuleset: (file: string, io: unknown) => Promise<SpectralRuleset>
  readonly presets: Readonly<Record<string, unknown>>
}

export interface SpectralInstance {
  setRuleset(ruleset: SpectralRuleset): void
  run(document: unknown, options: { ignoreUnknownFormat: boolean }): Promise<unknown[]>
}

export interface SpectralRuleset {
  readonly rules: Readonly<Record<string, unknown>>
  readonly definition: unknown
}

/** A module's exports: CommonJS packages expose them on `default`. */
const exportsOf = (module: unknown): unknown => getProp(module, "default") ?? module

const member = (module: unknown, name: string): never => {
  const value: unknown = getProp(module, name) ?? getProp(exportsOf(module), name)
  if (value === undefined) throw new AspecLintError("internal", `the Spectral package has no export ${name}`)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- shapes from the packages' type declarations
  return value as never
}

/** Imports Spectral's packages (rejects with `vendor-missing` when one is not installed). */
export const importSpectral = async (origin: string, io: ToolIO) => {
  const { modules, versions } = await loadPackages("spectral", origin, SPECTRAL_PACKAGES, io)
  const [core, parsers, resolver, bundler, rulesets] = modules
  const spectral: SpectralModules = {
    Spectral: member(core, "Spectral"),
    Document: member(core, "Document"),
    Ruleset: member(core, "Ruleset"),
    Yaml: member(parsers, "Yaml"),
    createHttpAndFileResolver: member(resolver, "createHttpAndFileResolver"),
    bundleAndLoadRuleset: member(bundler, "bundleAndLoadRuleset"),
    presets: Object.fromEntries(Object.values(PRESETS).map((name) => [name, member(rulesets, name)])),
  }
  return { spectral, versions }
}

/** An HTTPS agent that opens no connection: remote references fail as unresolvable. */
class NoRemoteAgent extends Agent {
  override createConnection(): never {
    throw new Error("remote documents are not read")
  }
}

/** The reference resolver of a run: local files only. */
export const localResolver = (spectral: SpectralModules): unknown =>
  spectral.createHttpAndFileResolver({ agent: new NoRemoteAgent() })

/** Members Spectral's ruleset schema accepts at the top of a ruleset and in a rule. */
const RULESET_MEMBERS = new Set([
  "aliases",
  "description",
  "documentationUrl",
  "extends",
  "formats",
  "functions",
  "functionsDir",
  "overrides",
  "parserOptions",
  "rules",
])
const RULE_MEMBERS = new Set([
  "description",
  "documentationUrl",
  "extensions",
  "formats",
  "given",
  "message",
  "recommended",
  "resolved",
  "severity",
  "then",
  "type",
])

/** Members that mark a rule written for vacuum (its catalogue metadata). */
const VACUUM_RULE_MEMBERS = ["category", "howToFix", "id"]

const extendsNames = (data: unknown): string[] =>
  [getProp(data, "extends")].flat(2).filter((entry): entry is string => typeof entry === "string")

const isVacuumSet = (entry: unknown): boolean =>
  [entry].flat().some((name) => typeof name === "string" && name.startsWith("vacuum:"))

/** Refuses a ruleset that extends vacuum's built-in rule sets. */
const refuseVacuumSets = (file: string, data: unknown): void => {
  const vacuum = extendsNames(data).filter((name) => name.startsWith("vacuum:"))
  if (vacuum.length > 0)
    throw new AspecLintError(
      "ruleset-invalid",
      `${file} extends ${vacuum.join(", ")}: vacuum's built-in rule sets are not supported; run vacuum itself or remove them`,
    )
}

/** A ruleset without its `vacuum:*` extends. */
const withoutVacuumSets = (data: unknown): unknown => {
  if (!isPlainObject(data)) return data
  const entries = [data["extends"]].flat()
  return entries.some(isVacuumSet) ? { ...data, extends: entries.filter((entry) => !isVacuumSet(entry)) } : data
}

type Mapping = Readonly<Record<string, unknown>>

/** A vacuum ruleset and its rules (rules that carry vacuum's metadata); undefined for any other ruleset. */
const vacuumRuleset = (data: unknown): { readonly data: Mapping; readonly rules: Mapping } | undefined => {
  if (!isPlainObject(data)) return undefined
  const rules = data["rules"]
  return isPlainObject(rules) &&
    Object.values(rules).some((rule) => isPlainObject(rule) && VACUUM_RULE_MEMBERS.some((name) => name in rule))
    ? { data, rules }
    : undefined
}

const pick = (value: Mapping, keep: ReadonlySet<string>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([key]) => keep.has(key)))

/** A vacuum ruleset as the Spectral ruleset it holds (JSON text, which Spectral's YAML reader accepts). */
const asSpectralText = ({ data, rules }: { readonly data: Mapping; readonly rules: Mapping }): string =>
  JSON.stringify({
    ...pick(data, RULESET_MEMBERS),
    rules: Object.fromEntries(
      Object.entries(rules).map(([name, rule]) => [name, isPlainObject(rule) ? pick(rule, RULE_MEMBERS) : rule]),
    ),
  })

const YAML_OR_JSON = /^\.(?:ya?ml|json)$/i

/** What a ruleset file's loading read: the files, in order, and the function modules its rulesets name. */
export interface Reads {
  readonly files: Set<string>
  /** The ruleset is extended with its rules off: its `vacuum:*` extends are dropped instead of refused. */
  readonly off?: boolean
}

/** The function modules a YAML or JSON ruleset names (`functions` in `functionsDir`). */
const functionFiles = (file: string, data: unknown): string[] => {
  const functions = getProp(data, "functions")
  if (!Array.isArray(functions)) return []
  const directory = getProp(data, "functionsDir")
  const base = join(dirname(file), typeof directory === "string" ? directory : "functions")
  return functions.filter((name) => typeof name === "string").map((name) => join(base, `${name}.js`))
}

/** The file system the bundler reads: records every file and reads a vacuum ruleset as its Spectral part. */
const recordingFs = (io: ToolIO, reads: Reads) => ({
  promises: {
    readFile: async (path: unknown): Promise<string> => {
      const file = String(path)
      reads.files.add(file)
      const text = await io.readFile(file)
      if (!YAML_OR_JSON.test(extname(file))) return text
      const parsed = parseYaml(text, file).data
      for (const module of functionFiles(file, parsed)) reads.files.add(module)
      const data = reads.off === true ? withoutVacuumSets(parsed) : parsed
      refuseVacuumSets(file, data)
      const vacuum = vacuumRuleset(data)
      if (vacuum !== undefined) return asSpectralText(vacuum)
      return data === parsed ? text : JSON.stringify(data)
    },
  },
})

const refuseRemote = (url: unknown): Promise<never> =>
  Promise.reject(new Error(`remote rulesets are not read: ${String(url)}`))

/** What the bundler reads with: the recording file system, and a fetch that refuses every remote ruleset. */
export const bundlerIO = (io: ToolIO, reads: Reads) => ({ fs: recordingFs(io, reads), fetch: refuseRemote })

/** Loads a ruleset file with the bundler. */
const loadFile = (spectral: SpectralModules, file: string, io: ToolIO, reads: Reads): Promise<SpectralRuleset> =>
  spectral.bundleAndLoadRuleset(resolve(file), bundlerIO(io, reads))

/** The reads of a ruleset file extended with a mode (`off`: its `vacuum:*` extends dropped). */
const readsOf = (mode: ExtendsMode, reads: Reads): Reads => (mode === "off" ? { files: reads.files, off: true } : reads)

/** Spectral's severity of a setting (`off`, names and numbers pass through). */
const severityOf = (setting: ToolRuleSetting): unknown => setting.severity

/** The loaded ruleset of a configuration, the files it was read from and the settings that name its rules. */
export interface LoadedSpectral {
  readonly ruleset: SpectralRuleset
  readonly files: readonly string[]
  readonly claimed: ReadonlySet<string>
}

/** Loads the ruleset a configuration describes. */
export const loadSpectralRuleset = async (
  spectral: SpectralModules,
  config: ToolConfig,
  io: ToolIO,
): Promise<LoadedSpectral> => {
  const reads: Reads = { files: new Set() }
  if (config.file !== undefined) {
    const ruleset = await loadFile(spectral, config.file, io, reads)
    return { ruleset, files: [...reads.files].sort(codePointCompare), claimed: new Set() }
  }
  const entries: unknown[] = []
  for (const entry of config.extends ?? []) {
    if (entry.kind === "file") {
      entries.push([(await loadFile(spectral, entry.file, io, readsOf(entry.mode, reads))).definition, entry.mode])
      continue
    }
    const preset = PRESETS[entry.name]
    if (preset === undefined) throw new AspecLintError("ruleset-not-found", `Unknown Spectral ruleset ${entry.name}`)
    entries.push([spectral.presets[preset], entry.mode])
  }
  const base = new spectral.Ruleset({ extends: entries }, { severity: "recommended", source: config.origin })
  const own = (config.rules ?? []).filter((setting) => Object.hasOwn(base.rules, setting.name))
  // the settings join the same extends (extending the loaded ruleset again would apply its mode to every rule in it)
  const ruleset =
    own.length === 0
      ? base
      : new spectral.Ruleset(
          { extends: entries, rules: Object.fromEntries(own.map((s) => [s.name, severityOf(s)])) },
          { severity: "recommended", source: config.origin },
        )
  return {
    ruleset,
    files: [...reads.files].sort(codePointCompare),
    claimed: new Set(own.map((setting) => setting.name)),
  }
}
