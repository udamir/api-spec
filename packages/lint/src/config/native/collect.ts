// Collects a configuration and the files it extends into one ordered list of operations: the built-in rulesets to
// extend, then rule definitions and severity settings in file order (an extended file before the file that extends
// it, `extends` entries in order, each file once).

import { getProp, isPlainObject, type JsonPath, type RuleDefinition } from "../../core/index.ts"
import { located, RulesetValidationError, type SourceContext } from "../errors.ts"
import type { LoaderIO } from "../io.ts"
import { extendsEntry, readConfigFile, type ConfigFile, type ExtendsMode } from "./files.ts"
import { withPath } from "./validate.ts"

/** Where a value is written: for errors. */
export interface Place {
  readonly context: SourceContext
  readonly path: JsonPath
}

export type Operation =
  | {
      readonly kind: "define"
      readonly name: string
      readonly definition: Readonly<Record<string, unknown>>
      readonly place: Place
      /** The file's top-level `formats`: the default of its rules. */
      readonly formats?: unknown
      /** The tree rule a module defines (`module:`), once the module is loaded (`modules.ts`). */
      readonly rule?: RuleDefinition
    }
  | {
      readonly kind: "set"
      readonly name: string
      readonly value: unknown
      readonly place: Place
      /** `{ severity, options }`: the options of a catalog rule. */
      readonly options?: Readonly<Record<string, unknown>>
    }

/** A built-in ruleset or a Spectral ruleset file the configuration extends. */
export interface BuiltinUse {
  /** The built-in name, or the Spectral ruleset's path. */
  readonly name: string
  readonly kind: "builtin" | "ruleset"
  readonly mode: ExtendsMode
  readonly place: Place
}

export interface Collected {
  readonly root: ConfigFile
  /** Built-in and Spectral rulesets, in `extends` order. */
  readonly builtins: BuiltinUse[]
  readonly operations: Operation[]
  /** Every file read. */
  readonly files: string[]
  /** What `extends` entries got wrong. */
  readonly errors: RulesetValidationError[]
}

/** A located validation error at `path` of a file. */
export const errorAt = (place: Place, message: string, code: RulesetValidationError["code"]): RulesetValidationError =>
  located(new RulesetValidationError(code, withPath(place.path, message), place.path.map(String)), place.context)

const listOf = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value]

/** A setting: a severity, `{ severity, options? }`, or ESLint's `[severity, options?]`. */
const setOperation = (name: string, value: unknown, place: Place): Operation => {
  if (Array.isArray(value)) {
    const [severity, options] = value as unknown[]
    return { kind: "set", name, value: severity, place, ...(isPlainObject(options) ? { options } : {}) }
  }
  if (!isPlainObject(value)) return { kind: "set", name, value, place }
  const options = value["options"]
  return { kind: "set", name, value: value["severity"], place, ...(isPlainObject(options) ? { options } : {}) }
}

/**
 * A rule definition (it names targets: `on`, `kinds` or `paths`; is a Redocly configurable rule; or names the module
 * that defines it), not a setting.
 */
export const isDefinition = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isPlainObject(value) &&
  ("on" in value || "kinds" in value || "paths" in value || "dialect" in value || "module" in value)

/** The rule definitions and settings of one file's `rules`, in order (`formats`: the file's default formats). */
export const ruleOperations = (
  rules: unknown,
  context: SourceContext,
  base: JsonPath,
  formats?: unknown,
): Operation[] =>
  Object.entries(isPlainObject(rules) ? rules : {}).map(([name, value]): Operation => {
    const place = { context, path: [...base, name] }
    return isDefinition(value)
      ? { kind: "define", name, definition: value, place, formats }
      : setOperation(name, value, place)
  })

interface Session {
  readonly io: LoaderIO
  readonly seen: Set<string>
  readonly builtins: BuiltinUse[]
  readonly operations: Operation[]
  readonly files: string[]
  readonly errors: RulesetValidationError[]
}

const collectExtends = async (config: ConfigFile, session: Session): Promise<void> => {
  const entries = listOf(getProp(config.data, "extends"))
  const listed = Array.isArray(config.data["extends"])
  for (const [index, entry] of entries.entries()) {
    const place = { context: config.context, path: listed ? ["extends", index] : ["extends"] }
    const resolved = await extendsEntry(entry, config.file, session.io)
    if (resolved.kind === "invalid") session.errors.push(errorAt(place, resolved.message, "invalid-extend-definition"))
    else if (resolved.kind === "builtin") session.builtins.push({ ...resolved, place })
    else if (resolved.kind === "ruleset")
      session.builtins.push({ kind: "ruleset", name: resolved.file, mode: resolved.mode, place })
    else for (const file of resolved.files) if (!session.seen.has(file)) await collectFile(file, false, session)
  }
}

async function collectFile(file: string, root: boolean, session: Session): Promise<ConfigFile> {
  session.seen.add(file)
  session.files.push(file)
  const config = await readConfigFile(file, root, session.io)
  await collectExtends(config, session)
  session.operations.push(...ruleOperations(config.data["rules"], config.context, ["rules"], config.data["formats"]))
  return config
}

/** Reads the configuration `file` and everything it extends. */
export const collect = async (file: string, io: LoaderIO): Promise<Collected> => {
  const session: Session = { io, seen: new Set(), builtins: [], operations: [], files: [], errors: [] }
  const root = await collectFile(file, true, session)
  const { builtins, operations, files, errors } = session
  return { root, builtins, operations, files, errors }
}
