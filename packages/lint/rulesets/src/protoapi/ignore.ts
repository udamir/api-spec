// buf.yaml `ignore` and `ignore_only`: results in files under the listed paths (relative to the module root, as the
// file keys of a ProtoAPI document are) are dropped. The file of a result is the file of the element it is reported
// on: `files/<path>/…`, or the `file` of the service, message, enum or extension at `services/<fqn>/…` and
// `components/<kind>/<fqn>/…`.

import { isUnder } from "@api-spec/lint-functions"
import { getProp, getString, type FunctionResult, type JsonPath } from "@api-spec/lint-core"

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

/** The results whose file is not under the paths (a result outside files and elements is kept). */
export const kept = (
  results: readonly FunctionResult[],
  document: unknown,
  paths: readonly string[],
): readonly FunctionResult[] =>
  paths.length === 0
    ? results
    : results.filter((result) => {
        const file = fileOfPath(document, result.path ?? [])
        return file === undefined || !isUnder(file, paths)
      })
