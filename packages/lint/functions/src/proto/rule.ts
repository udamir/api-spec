// The plumbing shared by the buf lint functions: options, the files that are linted, result paths and buf's
// message formatting. Each function takes the ProtoAPI document root as input (`given: "$"`).

import { AspecLintError, getProp, isObject } from "@api-spec/lint-core"
import type { DocumentView, FunctionContext, FunctionResult, JsonPath, RuleFunction } from "@api-spec/lint-core"
import { protoIndex } from "./model.ts"
import type { ProtoElement, ProtoFile, ProtoIndex } from "./model.ts"

/** The buf lint options (`buf.yaml` lint keys, camel-cased) plus the files to lint. */
export interface BufLintOptions {
  /** `enum_zero_value_suffix` (default `_UNSPECIFIED`). */
  readonly enumZeroValueSuffix?: string
  /** `service_suffix` (default `Service`). */
  readonly serviceSuffix?: string
  readonly rpcAllowSameRequestResponse?: boolean
  readonly rpcAllowGoogleProtobufEmptyRequests?: boolean
  readonly rpcAllowGoogleProtobufEmptyResponses?: boolean
  /** Comment lines that do not count as documentation for the COMMENT rules (default `["buf:lint:ignore"]`). */
  readonly commentExcludes?: readonly string[]
  /** Import paths of the files to lint (buf's non-import files); default: every file not marked `bundled`. */
  readonly files?: readonly string[]
}

export interface ResolvedOptions {
  readonly enumZeroValueSuffix: string
  readonly serviceSuffix: string
  readonly rpcAllowSameRequestResponse: boolean
  readonly rpcAllowGoogleProtobufEmptyRequests: boolean
  readonly rpcAllowGoogleProtobufEmptyResponses: boolean
  readonly commentExcludes: readonly string[]
}

/** What a check sees: the index, the options, the linted files and where results go. */
export interface RuleScope {
  readonly index: ProtoIndex
  readonly options: ResolvedOptions
  /** Import paths of the linted files. */
  readonly own: ReadonlySet<string>
  readonly document: DocumentView | undefined
  readonly prefix: JsonPath
  readonly results: FunctionResult[]
}

export type ProtoCheck = (scope: RuleScope) => void

const isStringList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((item: unknown) => typeof item === "string")

const STRING: readonly [(value: unknown) => boolean, string] = [(value) => typeof value === "string", "a string"]
const BOOLEAN: readonly [(value: unknown) => boolean, string] = [(value) => typeof value === "boolean", "a boolean"]
const LIST: readonly [(value: unknown) => boolean, string] = [isStringList, "an array of strings"]

/** Each option with its value check and the type named in errors. */
const OPTION_TYPES: ReadonlyMap<string, readonly [(value: unknown) => boolean, string]> = new Map([
  ["enumZeroValueSuffix", STRING],
  ["serviceSuffix", STRING],
  ["rpcAllowSameRequestResponse", BOOLEAN],
  ["rpcAllowGoogleProtobufEmptyRequests", BOOLEAN],
  ["rpcAllowGoogleProtobufEmptyResponses", BOOLEAN],
  ["commentExcludes", LIST],
  ["files", LIST],
])

const invalid = (message: string): AspecLintError => new AspecLintError("ruleset-invalid", message)

/** Checks buf lint function options; throws a `ruleset-invalid` error. */
export const validateBufOptions = (options: unknown): void => {
  if (options === null || options === undefined) return
  if (!isObject(options)) throw invalid("buf lint options must be an object")
  for (const [key, value] of Object.entries(options)) {
    const type = OPTION_TYPES.get(key)
    if (type === undefined) throw invalid(`"${key}" is not a buf lint option`)
    if (!type[0](value)) throw invalid(`"${key}" must be ${type[1]}`)
  }
}

const stringOption = (options: unknown, key: string, fallback: string): string => {
  const value = getProp(options, key)
  return typeof value === "string" && value !== "" ? value : fallback
}

const listOption = (options: unknown, key: string): readonly string[] | undefined => {
  const value = getProp(options, key)
  return Array.isArray(value) ? value.filter((item: unknown): item is string => typeof item === "string") : undefined
}

/** The options with buf's defaults (an empty suffix means the default, as in `bufcheckopt`). */
export const resolveOptions = (options: unknown): ResolvedOptions => ({
  enumZeroValueSuffix: stringOption(options, "enumZeroValueSuffix", "_UNSPECIFIED"),
  serviceSuffix: stringOption(options, "serviceSuffix", "Service"),
  rpcAllowSameRequestResponse: getProp(options, "rpcAllowSameRequestResponse") === true,
  rpcAllowGoogleProtobufEmptyRequests: getProp(options, "rpcAllowGoogleProtobufEmptyRequests") === true,
  rpcAllowGoogleProtobufEmptyResponses: getProp(options, "rpcAllowGoogleProtobufEmptyResponses") === true,
  commentExcludes: listOption(options, "commentExcludes") ?? ["buf:lint:ignore"],
})

const ownFiles = (index: ProtoIndex, options: unknown): Set<string> => {
  const listed = listOption(options, "files")
  if (listed !== undefined) return new Set(listed)
  return new Set(index.files.filter((file) => !file.bundled).map((file) => file.name))
}

/** Where a check runs: the document view (for locations) and the path of the root. */
interface Where {
  readonly document: DocumentView | undefined
  readonly prefix: JsonPath
}

/** Runs a check on a ProtoAPI document root. */
const runCheck = (check: ProtoCheck, input: unknown, options: unknown, where: Where): FunctionResult[] => {
  const index = protoIndex(input)
  const results: FunctionResult[] = []
  check({ index, options: resolveOptions(options), own: ownFiles(index, options), ...where, results })
  return results
}

const checks = new WeakMap<RuleFunction, ProtoCheck>()

/**
 * Runs a buf rule function on a ProtoAPI document root with a document view (the v1 native rule of a buf rule, the
 * oracle of its tree-rule port); no results for a function that is not a buf rule's.
 */
export const runBufFunction = (
  fn: RuleFunction,
  input: unknown,
  options: unknown,
  document: DocumentView | undefined,
): FunctionResult[] => {
  const check = checks.get(fn)
  return check === undefined ? [] : runCheck(check, input, options, { document, prefix: [] })
}

/** Wraps a check as a rule function (Spectral's contract) over the ProtoAPI document root, named `name`. */
export const bufFunction = (name: string, check: ProtoCheck): RuleFunction => {
  const run = (input: unknown, options: unknown, context?: FunctionContext): FunctionResult[] =>
    runCheck(check, input, options, { document: context?.document, prefix: context?.path ?? [] })
  checks.set(run, check)
  // the export name, which the IR's `functionName` and rule-error messages show
  Object.defineProperty(run, "name", { value: name })
  return Object.assign(run, { validator: validateBufOptions })
}

/** Adds a result at a ProtoAPI path. */
export const report = (scope: RuleScope, path: JsonPath, message: string): void => {
  scope.results.push({ message, path: scope.prefix.length === 0 ? path : [...scope.prefix, ...path] })
}

/** The linted files, in document order. */
export const ownFileList = (scope: RuleScope): ProtoFile[] =>
  scope.index.files.filter((file) => scope.own.has(file.name))

/** The elements declared in linted files. */
export const owned = <T extends ProtoElement>(scope: RuleScope, elements: readonly T[]): T[] =>
  elements.filter((element) => scope.own.has(element.file))

const ESCAPES: Readonly<Record<string, string>> = {
  '"': '\\"',
  "\\": "\\\\",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
  "\u0007": "\\a",
  "\b": "\\b",
  "\f": "\\f",
  "\v": "\\v",
}

const escapeRune = (c: string): string => {
  const known = ESCAPES[c]
  if (known !== undefined) return known
  if (c === " " || /^[\p{L}\p{M}\p{N}\p{P}\p{S}]$/u.test(c)) return c
  const code = Number(c.codePointAt(0))
  if (code < 0x80) return `\\x${code.toString(16).padStart(2, "0")}`
  return code > 0xffff ? `\\U${code.toString(16).padStart(8, "0")}` : `\\u${code.toString(16).padStart(4, "0")}`
}

/** Printable ASCII without `"` and `\\`: runes `%q` keeps as they are (letters, digits, punctuation, symbols, space). */
const PLAIN = /^[\x20\x21\x23-\x5b\x5d-\x7e]*$/

/** Go's `%q` of a string (`strconv.Quote`): double quotes, Go escapes for non-printable runes. */
export const quote = (s: string): string => {
  if (PLAIN.test(s)) return `"${s}"`
  let out = '"'
  for (const c of s) out += escapeRune(c)
  return `${out}"`
}

/** Go's `path.Dir` of a slash-separated relative path (`a.proto` → `.`). */
export const dirOf = (path: string): string => {
  const at = path.lastIndexOf("/")
  return at <= 0 ? (at === 0 ? "/" : ".") : path.slice(0, at)
}
