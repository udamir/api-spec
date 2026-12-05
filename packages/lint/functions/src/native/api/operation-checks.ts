// Operation parameters and success responses (C4b). `operation-parameters`: native Spectral's three facets on the
// operations of `paths` (`oasOpParams`); Redocly's `operation-parameters-unique` (facet `unique`) on the parameter
// lists of every path item and operation. `operation-success-response`: native Spectral's codes (options `codes`,
// `allowDefault`); Redocly's `operation-2xx-response` (`Paths > Responses`, webhooks with `validateWebhooks`).
// Redocly 2.87.0 `rules/common/operation-parameters-unique.ts`, `operation-2xx-response.ts` (MIT, see NOTICE).

import { getArray, getProp, type ModelNode } from "@aspec/lint-core"
import { quote } from "../messages.ts"
import { isPathsOperation } from "./operations.ts"
import { facetOn, implementation, isRedocly, keysOf, option, printed, resolved, stringsOption } from "./support.ts"
import type { NativeRuleRequest, Reports, RuleBody } from "./types.ts"
import { underPaths, underWebhooks } from "./tree/nav.ts"

/** A parameter that repeats the `name` and `in` of an earlier one. */
const duplicate = (param: unknown): string =>
  `Parameter ${quote(getProp(param, "name"))} in ${quote(getProp(param, "in"))} is not unique`

/** The resolved parameters of a list with their index (unresolvable references left out, as Redocly's walk does). */
const parametersOf = (node: { readonly value: unknown }, root: unknown): { value: unknown; index: number }[] =>
  (getArray(node.value, "parameters") ?? []).flatMap((value, index) => {
    const target = resolved(root, value)
    return target === undefined ? [] : [{ value: target, index }]
  })

const paramId = (value: unknown): string => `${printed(getProp(value, "in"))}___${printed(getProp(value, "name"))}`

/** Redocly: repeats of `in` + `name` in the parameters of a path item or of an operation. */
export const redoclyUnique = (
  node: { readonly value: unknown; readonly kind: string },
  context: Reports,
  root: unknown,
): void => {
  const seen = new Set<string>()
  const pathItem = node.kind === "oas:PathItem"
  for (const { value, index } of parametersOf(node, root)) {
    const id = paramId(value)
    if (seen.has(id))
      context.report({
        message: pathItem
          ? `Paths must have unique \`name\` + \`in\` parameters.\nRepeats of \`in:${printed(getProp(value, "in"))}\` + \`name:${printed(getProp(value, "name"))}\`.`
          : `Operations must have unique \`name\` + \`in\` parameters. Repeats of \`in:${printed(getProp(value, "in"))}\` + \`name:${printed(getProp(value, "name"))}\`.`,
        path: ["parameters", index],
      })
    seen.add(id)
  }
}

interface Counts {
  readonly duplicates: { readonly index: number; readonly param: unknown }[]
  readonly body: number[]
  formData: boolean
}

/** Spectral runs on the resolved document: a `$ref` counts as its target, an unresolvable one not at all. */
const countParameters = (node: { readonly value: unknown }, root: unknown): Counts => {
  const counts: Counts = { duplicates: [], body: [], formData: false }
  const seen = new Set<string>()
  for (const { value: param, index } of parametersOf(node, root)) {
    if (typeof param !== "object" || param === null) continue
    const location = getProp(param, "in")
    const fingerprint = `${printed(location)}-${printed(getProp(param, "name"))}`
    if (seen.has(fingerprint)) counts.duplicates.push({ index, param })
    seen.add(fingerprint)
    if (location === "body") counts.body.push(index)
    counts.formData ||= location === "formData"
  }
  return counts
}

/** Spectral's `oasOpParams` on the parameters of an operation of `paths`, by facet. */
export const spectralParameters = (
  node: { readonly value: unknown },
  context: Reports,
  request: NativeRuleRequest,
  root: unknown,
): void => {
  if ((getArray(node.value, "parameters")?.length ?? 0) < 2) return
  const { duplicates, body, formData } = countParameters(node, root)
  if (facetOn(request, "unique"))
    for (const { index, param } of duplicates)
      context.report({ message: duplicate(param), path: ["parameters", index] })
  if (body.length > 0 && formData && facetOn(request, "body-formdata"))
    context.report({
      message: 'Operation has both "body" and "formData" parameters',
      path: ["parameters"],
    })
  if (facetOn(request, "single-body")) singleBody(context, body)
}

const singleBody = (context: Reports, body: readonly number[]): void => {
  for (const index of body.slice(1))
    context.report({
      message: 'Operation has more than one "body" parameter',
      path: ["parameters", index],
    })
}

const parametersBody = (request: NativeRuleRequest): RuleBody => ({
  on: ["oas:PathItem", "oas:Operation"],
  check: (node, context) => {
    if (isRedocly(request)) redoclyUnique(node, context, context.root)
    else if (node.kind === "oas:Operation" && isPathsOperation(node))
      spectralParameters(node, context, request, context.root)
  },
})

/** A response code in a code range (`2xx`: Spectral's numeric test, and `2XX` in OpenAPI 3). */
const inRange = (code: string, range: string, oas3: boolean): boolean => {
  const digit = Number(range[0])
  if (oas3 && code === `${digit}XX`) return true
  const number = Number(code)
  return number >= digit * 100 && number < digit * 100 + 100
}

const NATIVE_CODES: readonly string[] = ["2xx", "3xx"]

/** Spectral's `oasOpSuccessResponse` with the native options: `codes` (default 2xx and 3xx), `allowDefault`. */
export const nativeSuccess = (
  node: { readonly value: unknown },
  context: Reports,
  request: NativeRuleRequest,
  root: unknown,
): void => {
  const responses = getProp(node.value, "responses")
  if (responses === undefined) return
  const codes = stringsOption(request, "codes") ?? NATIVE_CODES
  const oas3 = getProp(root, "openapi") !== undefined
  const keys = keysOf(responses)
  if (option(request, "allowDefault") === true && keys.includes("default")) return
  if (keys.some((key) => codes.some((range) => inRange(key, range, oas3)))) return
  context.report({
    message: `Operation has no ${codes.join(" or ")} response`,
    path: ["responses"],
    onKey: true,
  })
}

/** Redocly's `Paths > Responses` and, with `validateWebhooks`, `WebhooksMap > Responses`. */
const inRedoclyScope = (node: ModelNode, request: NativeRuleRequest): boolean =>
  underPaths(node) || (underWebhooks(node) && option(request, "validateWebhooks") === true)

export const REDOCLY_SUCCESS = "Operation must have at least one `2XX` response."

/** Redocly's `validateResponseCodes` for `2XX` on the codes of a responses object. */
export const hasRedoclySuccess = (responses: unknown, request: NativeRuleRequest): boolean => {
  const allowDefault = option(request, "disallowDefault") !== true
  return keysOf(responses).some((code) => (allowDefault && code === "default") || /^2[0-9Xx]{2}$/.test(code))
}

const redoclySuccess = (node: ModelNode, context: Reports, request: NativeRuleRequest): void => {
  if (inRedoclyScope(node, request) && !hasRedoclySuccess(node.value, request))
    context.report({ message: REDOCLY_SUCCESS, onKey: true })
}

const successBody = (request: NativeRuleRequest): RuleBody => ({
  on: isRedocly(request) ? ["oas:Responses", "oas:Operation"] : ["oas:Operation"],
  check: (node, context) => {
    // Redocly walks `responses: null` as a Responses object without codes; the model makes no node of it
    if (isRedocly(request) && node.kind === "oas:Operation") {
      if (getProp(node.value, "responses") === null && inRedoclyScope(node, request))
        context.report({ message: REDOCLY_SUCCESS, path: ["responses"], onKey: true })
    } else if (isRedocly(request)) redoclySuccess(node, context, request)
    else if (isPathsOperation(node)) nativeSuccess(node, context, request, context.root)
  },
})

export const OPERATION_CHECK_RULES = {
  "operation-parameters": implementation("operation-parameters", "operation-parameters-unique", parametersBody),
  "operation-success-response": implementation("operation-success-response", "operation-2xx-response", successBody, {
    codes: [...NATIVE_CODES],
    allowDefault: false,
    validateWebhooks: false,
    disallowDefault: false,
  }),
}
