// spectral-rulesets' `oasPathParam`: path templates and path parameters agree, paths are not equivalent.

import type { FunctionResult, JsonPath, Segment } from "../../../core/index.ts"
import { checked, defineFunction } from "../define/define.ts"
import { isObjectLoose, read } from "./operations.ts"

const PATH_REGEX = /(\{;?\??[a-zA-Z0-9_-]+\*?\})/g
const OPERATION_KEYS: readonly string[] = ["get", "head", "post", "put", "patch", "delete", "options", "trace"]

/** Named path parameters by name, with the path of their definition. */
type Params = Map<string, JsonPath>

const result = (message: string, path: JsonPath): FunctionResult => ({ message, path })

/** Records a named `in: path` parameter; reports a missing `required: true` and a second definition. */
const collect = (param: object, path: Segment[], params: Params, results: FunctionResult[]): void => {
  const name = read(param, "name")
  if (read(param, "in") !== "path" || name === undefined) return
  // oxlint-disable-next-line typescript/no-base-to-string -- Spectral prints the name with a template string
  const text = String(name)
  if (read(param, "required") !== true)
    results.push(result(`Path parameter "${text}" must have "required" property that is set to "true".`, path))
  if (params.has(text)) results.push(result(`Path parameter "${text}" must not be defined multiple times.`, path))
  else params.set(text, path)
}

const collectAll = (parameters: unknown, base: Segment[], results: FunctionResult[]): Params => {
  const params: Params = new Map()
  if (!Array.isArray(parameters)) return params
  parameters.forEach((param: unknown, i) => {
    if (isObjectLoose(param)) collect(param, [...base, "parameters", i], params, results)
  })
  return params
}

/**
 * Template names of a path, reporting names used twice. Spectral reports every repetition with the same message and
 * path, which its de-duplication merges; one result per repeated name is the same output in linear time.
 */
const templateNames = (path: string, results: FunctionResult[]): string[] => {
  const names = new Set<string>()
  const repeated = new Set<string>()
  for (const match of path.matchAll(PATH_REGEX)) {
    const name = match[0].replace(/[{}?*;]/g, "")
    if (!names.has(name)) names.add(name)
    else if (!repeated.has(name)) {
      repeated.add(name)
      results.push(result(`Path "${path}" must not use parameter "{${name}}" multiple times.`, ["paths", path]))
    }
  }
  return [...names]
}

interface PathContext {
  readonly path: string
  readonly names: readonly string[]
  readonly top: Params
  readonly results: FunctionResult[]
}

const checkOperation = (cx: PathContext, op: string, operation: object): void => {
  const operationPath = ["paths", cx.path, op]
  const own = collectAll(read(operation, "parameters"), operationPath, cx.results)
  const defined = new Map([...cx.top, ...own])
  for (const [name, at] of defined)
    if (!cx.names.includes(name)) cx.results.push(result(`Parameter "${name}" must be used in path "${cx.path}".`, at))
  for (const name of cx.names)
    if (!defined.has(name))
      cx.results.push(
        result(`Operation must define parameter "{${name}}" as expected by path "${cx.path}".`, operationPath),
      )
}

const checkPath = (path: string, item: object, unique: Map<string, string>, results: FunctionResult[]): void => {
  const normalized = path.replace(PATH_REGEX, "%")
  const seen = unique.get(normalized)
  if (seen === undefined) unique.set(normalized, path)
  else results.push(result(`Paths "${seen}" and "${path}" must not be equivalent.`, ["paths", path]))
  const names = templateNames(path, results)
  const top = collectAll(read(item, "parameters"), ["paths", path], results)
  const cx: PathContext = { path, names, top, results }
  for (const op of Object.keys(item)) {
    const operation = read(item, op)
    if (isObjectLoose(operation) && OPERATION_KEYS.includes(op)) checkOperation(cx, op, operation)
  }
}

export const oasPathParam = defineFunction(
  { name: "oasPathParam", input: checked<object>({ type: "object" }), options: null },
  (paths) => {
    const results: FunctionResult[] = []
    const unique = new Map<string, string>()
    for (const path of Object.keys(paths)) {
      const item = read(paths, path)
      if (isObjectLoose(item)) checkPath(path, item, unique, results)
    }
    return results
  },
)
