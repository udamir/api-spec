// `path-params` (C4b). Natively Spectral's `oasPathParam` on `paths` (facets `undefined`, `unused`, `not-required`,
// `duplicate`; equivalent paths are `no-identical-paths`). Redocly's `path-parameters-defined` (and its deprecated
// `path-params-defined`): every path item's template against the path parameters of the path item and of each of its
// operations, a parameter reached through `$ref` reported at its definition with `from` its referencing site.
// Redocly 2.87.0 `rules/common/path-params-defined.ts` (MIT, see NOTICE); spectral-rulesets 1.23.1 `oasPathParam`
// (Apache-2.0, see NOTICE).

import { getArray, getProp, isObjectLike, type JsonPath, type ModelNode } from "@aspec/lint-core"
import { notUnique, quote } from "../messages.ts"
import { documentNode, reportAt } from "./schemas.ts"
import {
  facetOn,
  implementation,
  isRedocly,
  keysOf,
  pathItemOperations,
  printed,
  resolved,
  resolveRef,
  siteKey,
} from "./support.ts"
import type { NativeRuleRequest, Reports, RuleBody } from "./types.ts"
import { seenSet } from "./walk.ts"

const TEMPLATE = /\{([a-zA-Z0-9_.-]+)\}+/g

/** A path parameter of a list: its value, where it is defined, and the `$ref` site it was reached through. */
interface PathParameter {
  readonly name: string
  readonly path: JsonPath
  readonly site: JsonPath | undefined
}

/** The `in: path` parameters with a name of a path item's or an operation's `parameters`. */
const pathParameters = (value: unknown, base: JsonPath, root: unknown): PathParameter[] =>
  (getArray(value, "parameters") ?? []).flatMap((item, index): PathParameter[] => {
    const site = [...base, "parameters", index]
    const target = getProp(item, "$ref") === undefined ? { value: item, path: site } : resolveRef(root, item)
    const name = getProp(target?.value, "name")
    if (target === undefined || getProp(target.value, "in") !== "path" || !name) return []
    return [{ name: printed(name), path: target.path, site: target.path === site ? undefined : site }]
  })

/** A report at an absolute path, optionally on the key and `from` the `$ref` site a value was reached through. */
export interface Placed {
  readonly message: string
  readonly at: JsonPath
  readonly onKey?: boolean
  readonly from?: JsonPath
}

/** A parameter not in the template: at its `name`, `from` the `$ref` it was reached through. */
const checkUsed = (report: (placed: Placed) => void, template: Template, parameter: PathParameter): string => {
  if (!template.names.has(parameter.name))
    report({
      message: `Path parameter \`${parameter.name}\` is not used in the path \`${template.path}\`.`,
      at: [...parameter.path, "name"],
      ...(parameter.site === undefined ? {} : { from: parameter.site }),
    })
  return parameter.name
}

interface Template {
  readonly path: string
  readonly names: Set<string>
}

const MAX_DEPTH_MESSAGE =
  "Maximum callback nesting depth (2) reached. Path parameter validation is limited beyond this depth to prevent infinite recursion."

const callbackDepth = (node: ModelNode): number => {
  let depth = 0
  for (let parent = node.parent(); parent !== undefined; parent = parent.parent())
    if (parent.kind === "oas:Callback") depth++
  return depth
}

/** A path item as Redocly's `path-parameters-defined` sees it: its key at its referencing site, its callback depth. */
export interface PathItemSite {
  readonly key: unknown
  readonly value: unknown
  readonly path: JsonPath
  readonly depth: number
}

/** Redocly: the path item's own path parameters, then each operation's against the template. */
export const redoclyPathItem = (item: PathItemSite, root: unknown, report: (placed: Placed) => void): void => {
  const path = String(item.key)
  const template: Template = {
    path,
    names: new Set([...path.matchAll(TEMPLATE)].map((match) => match.slice(1, 2).join(""))),
  }
  const used = (parameter: PathParameter): string => checkUsed(report, template, parameter)
  const defined = new Set(pathParameters(item.value, item.path, root).map(used))
  for (const operation of pathItemOperations(item.value, item.path)) {
    const own = new Set(pathParameters(operation.value, operation.path, root).map(used))
    for (const name of template.names)
      if (!defined.has(name) && !own.has(name))
        report({
          message: `The operation does not define the path parameter \`{${name}}\` expected by path \`${path}\`.`,
          at: [...operation.path, "parameters"],
          onKey: true,
        })
    if (item.depth >= 2) report({ message: MAX_DEPTH_MESSAGE, at: operation.path })
  }
}

const redoclyBody = (): RuleBody<ReturnType<typeof seenSet>> => ({
  on: ["oas:PathItem"],
  create: seenSet,
  check: (node, context, seen) => {
    if (!seen.first(node.value)) return
    const item = { key: siteKey(node), value: node.value, path: node.path, depth: callbackDepth(node) }
    redoclyPathItem(item, context.root, ({ message, at, onKey, from }) =>
      reportAt(context, node, {
        message,
        path: at,
        ...(onKey === undefined ? {} : { onKey }),
        ...(from === undefined ? {} : { from: { at: documentNode(node), path: from } }),
      }),
    )
  },
})

// ---------------------------------------------------------------- Spectral's `oasPathParam` (native)

const SPECTRAL_TEMPLATE = /(\{;?\??[a-zA-Z0-9_-]+\*?\})/g
const OPERATION_KEYS: readonly string[] = ["get", "head", "post", "put", "patch", "delete", "options", "trace"]

interface Run {
  readonly request: NativeRuleRequest
  readonly context: Reports
  readonly root: unknown
}

const report = (run: Run, facet: string, message: string, path: JsonPath): void => {
  if (facetOn(run.request, facet)) run.context.report({ message, path })
}

/** Named `in: path` parameters of a list by name, with their paths; reports a missing `required` and repeats. */
const collect = (run: Run, list: unknown, base: JsonPath): Map<string, JsonPath> => {
  const params = new Map<string, JsonPath>()
  ;(Array.isArray(list) ? (list as unknown[]) : []).forEach((item, index) => {
    const param = resolved(run.root, item)
    const name = getProp(param, "name")
    if (!isObjectLike(param) || getProp(param, "in") !== "path" || name === undefined) return
    const text = printed(name)
    const at = [...base, "parameters", index]
    if (getProp(param, "required") !== true)
      report(run, "not-required", `Path parameter ${quote(text)} is not required`, at)
    if (params.has(text)) report(run, "duplicate", notUnique("Path parameter", text), at)
    else params.set(text, at)
  })
  return params
}

const templateNames = (run: Run, path: string): string[] => {
  const names: string[] = []
  for (const match of path.matchAll(SPECTRAL_TEMPLATE)) {
    const name = match[0].replace(/[{}?*;]/g, "")
    if (names.includes(name))
      report(run, "duplicate", `Path ${quote(path)} uses parameter ${quote(`{${name}}`)} more than once`, [path])
    else names.push(name)
  }
  return names
}

const checkSpectralPath = (run: Run, path: string, item: unknown): void => {
  const names = templateNames(run, path)
  const top = collect(run, getProp(item, "parameters"), [path])
  for (const method of keysOf(item).filter((key) => OPERATION_KEYS.includes(key))) {
    const operation = getProp(item, method)
    if (!isObjectLike(operation)) continue
    const defined = new Map([...top, ...collect(run, getProp(operation, "parameters"), [path, method])])
    for (const [name, at] of defined)
      if (!names.includes(name))
        report(run, "unused", `Path parameter ${quote(name)} is not used in path ${quote(path)}`, at)
    for (const name of names)
      if (!defined.has(name))
        report(
          run,
          "undefined",
          `Path parameter ${quote(name)} of path ${quote(path)} is not defined in the operation`,
          [path, method],
        )
  }
}

/** Spectral's `oasPathParam` on the path items of a `paths` object (reports below it). */
export const spectralPaths = (request: NativeRuleRequest, paths: unknown, root: unknown, context: Reports): void => {
  const run: Run = { request, context, root }
  for (const path of keysOf(paths)) {
    const item = resolved(root, getProp(paths, path))
    if (isObjectLike(item)) checkSpectralPath(run, path, item)
  }
}

const nativeBody = (request: NativeRuleRequest): RuleBody => ({
  on: ["oas:Paths"],
  check: (node, context) => spectralPaths(request, node.value, context.root, context),
})

export const PATH_PARAMS_RULES = {
  "path-params": implementation("path-params", "path-parameters-defined", (request) =>
    isRedocly(request) ? redoclyBody() : nativeBody(request),
  ),
}
