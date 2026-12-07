// vacuum 0.43.0's ignore file (`--ignore-file`, written by `vacuum generate-ignorefile`; `model.IgnoredItems`): rule id
// → list of JSONPaths of results, for whatever document is linted (no file names). Each path becomes an exact
// suppression in every source (`anySource`), its rule id alias-aware through vacuum's ids. vacuum's paths are its
// result paths: `$`, `.name`, `['name']` (quotes escaped with a backslash) and `[0]`.

import { isObject, type JsonPath } from "../../core/index.ts"

/** True for ignore file data in vacuum's format: rule ids mapped to lists (Redocly's maps files to objects). */
export const isVacuumIgnore = (data: unknown): boolean =>
  isObject(data) && Object.keys(data).length > 0 && Object.values(data).every((value) => Array.isArray(value))

const SEGMENT = /^(?:\.([^.[\]]+)|\['((?:[^'\\]|\\.)*)'\]|\["((?:[^"\\]|\\.)*)"\]|\[(\d+)\])/

/** The path of one of vacuum's JSONPaths; undefined for an expression that is not a plain path. */
export const vacuumPath = (expression: string): JsonPath | undefined => {
  if (!expression.startsWith("$")) return undefined
  const path: (string | number)[] = []
  let rest = expression.slice(1)
  while (rest !== "") {
    const match = SEGMENT.exec(rest)
    if (match === null) return undefined
    const [whole, dotted, single, double, index] = match
    if (index !== undefined) path.push(Number(index))
    else path.push(String([dotted, single, double].find((part) => part !== undefined)).replace(/\\(.)/g, "$1"))
    rest = rest.slice(whole.length)
  }
  return path
}

/** One entry of a vacuum ignore file: a rule id and a JSONPath. */
export interface VacuumEntry {
  readonly rule: string
  readonly expression: string
  readonly path: JsonPath
}

/** The entries of vacuum ignore file data, with notes for what is not a rule → list of paths. */
export const vacuumEntries = (data: unknown, notes: string[]): VacuumEntry[] =>
  Object.entries(isObject(data) ? data : {}).flatMap(([rule, paths]) =>
    (Array.isArray(paths) ? paths : []).flatMap((expression: unknown) => {
      const path = typeof expression === "string" ? vacuumPath(expression) : undefined
      if (path !== undefined && typeof expression === "string") return [{ rule, expression, path }]
      notes.push(`rule '${rule}': ${JSON.stringify(expression)} is not a path vacuum writes: ignored`)
      return []
    }),
  )
