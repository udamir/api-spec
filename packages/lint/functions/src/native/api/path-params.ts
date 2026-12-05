// `path-params` (C4b). Natively Spectral's `oasPathParam` on `paths` (facets `undefined`, `unused`, `not-required`,
// `duplicate`; equivalent paths are `no-identical-paths`). Redocly's `path-parameters-defined` (and its deprecated
// `path-params-defined`): every path item's template against the path parameters of the path item and of each of its
// operations, a parameter reached through `$ref` reported at its definition with `from` its referencing site.
// Redocly 2.87.0 `rules/common/path-params-defined.ts` (MIT, see NOTICE); spectral-rulesets 1.23.1 `oasPathParam`
// (Apache-2.0, see NOTICE).

import {
  getArray,
  getProp,
  isObjectLike,
  type JsonPath,
  type ModelNode,
  type NativeRuleContext,
} from "@aspec/lint-core"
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
import type { NativeRuleRequest, RuleBody } from "./types.ts"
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

/** A parameter not in the template: at its `name`, `from` the `$ref` it was reached through. */
const checkUsed = (
  node: ModelNode,
  context: NativeRuleContext,
  template: Template,
  parameter: PathParameter,
): string => {
  if (!template.names.has(parameter.name))
    reportAt(context, node, {
      message: `Path parameter \`${parameter.name}\` is not used in the path \`${template.path}\`.`,
      path: [...parameter.path, "name"],
      ...(parameter.site === undefined ? {} : { from: { at: documentNode(node), path: parameter.site } }),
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

/** Redocly: the path item's own path parameters, then each operation's against the template. */
const redoclyPathItem = (node: ModelNode, context: NativeRuleContext): void => {
  const path = String(siteKey(node))
  const template: Template = {
    path,
    names: new Set([...path.matchAll(TEMPLATE)].map((match) => match.slice(1, 2).join(""))),
  }
  const used = (parameter: PathParameter): string => checkUsed(node, context, template, parameter)
  const defined = new Set(pathParameters(node.value, node.path, context.root).map(used))
  const depth = callbackDepth(node)
  for (const operation of pathItemOperations(node.value, node.path)) {
    const own = new Set(pathParameters(operation.value, operation.path, context.root).map(used))
    for (const name of template.names)
      if (!defined.has(name) && !own.has(name))
        reportAt(context, node, {
          message: `The operation does not define the path parameter \`{${name}}\` expected by path \`${path}\`.`,
          path: [...operation.path, "parameters"],
          onKey: true,
        })
    if (depth >= 2) reportAt(context, node, { message: MAX_DEPTH_MESSAGE, path: operation.path })
  }
}

const redoclyBody = (): RuleBody<ReturnType<typeof seenSet>> => ({
  on: ["oas:PathItem"],
  create: seenSet,
  check: (node, context, seen) => {
    if (seen.first(node.value)) redoclyPathItem(node, context)
  },
})

// ---------------------------------------------------------------- Spectral's `oasPathParam` (native)

const SPECTRAL_TEMPLATE = /(\{;?\??[a-zA-Z0-9_-]+\*?\})/g
const OPERATION_KEYS: readonly string[] = ["get", "head", "post", "put", "patch", "delete", "options", "trace"]

interface Run {
  readonly request: NativeRuleRequest
  readonly context: NativeRuleContext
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

const nativeBody = (request: NativeRuleRequest): RuleBody => ({
  on: ["oas:Paths"],
  check: (node, context) => {
    const run: Run = { request, context, root: context.root }
    for (const path of keysOf(node.value)) {
      const item = resolved(context.root, getProp(node.value, path))
      if (isObjectLike(item)) checkSpectralPath(run, path, item)
    }
  },
})

export const PATH_PARAMS_RULES = {
  "path-params": implementation("path-params", "path-parameters-defined", (request) =>
    isRedocly(request) ? redoclyBody() : nativeBody(request),
  ),
}
