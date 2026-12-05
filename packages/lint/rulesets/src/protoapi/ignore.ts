// buf.yaml `ignore` and `ignore_only`: results in files under the listed paths (relative to the module root, as the
// file keys of a ProtoAPI document are) are dropped. The file of a result is the file of the element it is reported
// on: `files/<path>/…`, or the `file` of the service, message, enum or extension at `services/<fqn>/…` and
// `components/<kind>/<fqn>/…`.

import {
  getProp,
  getString,
  type FunctionOutput,
  type FunctionResult,
  type JsonPath,
  type RuleFunction,
} from "@aspec/lint-core"

const ELEMENT_KINDS = new Set(["messages", "enums", "extensions"])

const fileAt = (document: unknown, keys: readonly string[]): string | undefined =>
  getString(
    keys.reduce((node: unknown, key) => getProp(node, key), document),
    "file",
  )

/** The file a result path belongs to, or undefined for a path outside files and elements. */
export const fileOfPath = (document: unknown, path: JsonPath): string | undefined => {
  const [first, second, third] = path.map(String)
  if (second === undefined) return undefined
  if (first === "files") return second
  if (first === "services") return fileAt(document, ["services", second])
  if (first !== "components" || !ELEMENT_KINDS.has(second) || third === undefined) return undefined
  return fileAt(document, ["components", second, third])
}

/** buf's path match: the file itself or a file below a directory; `.` is the whole module. */
export const isUnder = (file: string, paths: readonly string[]): boolean =>
  paths.some((path) => path === "." || file === path || file.startsWith(`${path}/`))

const isResults = (output: FunctionOutput): output is readonly FunctionResult[] => Array.isArray(output)

const keep = (output: FunctionOutput, document: unknown, paths: readonly string[], base: JsonPath): FunctionOutput => {
  if (!isResults(output)) return output
  return output.filter((result) => {
    const file = fileOfPath(document, result.path ?? base)
    return file === undefined || !isUnder(file, paths)
  })
}

/** `fn` without the results in files under `paths`; `fn` itself when there are none. */
export const ignoring = (fn: RuleFunction, paths: readonly string[]): RuleFunction => {
  if (paths.length === 0) return fn
  const filtered: RuleFunction = (input, options, context) => {
    const output = fn(input, options, context)
    return output instanceof Promise
      ? output.then((results) => keep(results, input, paths, context.path))
      : keep(output, input, paths, context.path)
  }
  Object.defineProperty(filtered, "name", { value: fn.name })
  if (fn.validator !== undefined) filtered.validator = fn.validator
  return filtered
}
