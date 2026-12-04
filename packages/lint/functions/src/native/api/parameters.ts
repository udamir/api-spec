// Parameters (C4b): `boolean-parameter-prefixes`, `array-parameter-serialization`,
// `spec-no-invalid-parameter-combinations` and `spec-querystring-parameters` (Redocly's rules; natively Redocly's
// behaviour without its `x-webhooks` facet). Redocly 2.87.0 `rules/oas{2,3}/boolean-parameter-prefixes.ts`,
// `rules/oas3/{array-parameter-serialization,spec-no-invalid-parameter-combinations,spec-querystring-parameters}.ts`
// (MIT, see NOTICE).

import { getArray, getProp, type JsonPath, type ModelNode, type NativeRuleContext } from "@fast-lint/core"
import { reportAt } from "./schemas.ts"
import { implementation, oasVersion, printed, resolved, resolveRef, stringsOption } from "./support.ts"
import type { NativeRuleRequest, RuleBody } from "./types.ts"
import { nearest, seenSet } from "./walk.ts"

const prefixesText = (prefixes: readonly string[]): string => {
  const wrapped = prefixes.map((prefix) => `\`${prefix}\``)
  return wrapped.length === 1 ? wrapped.join("") : `${wrapped.slice(0, -1).join(", ")} or ${wrapped.slice(-1).join("")}`
}

const booleanPrefixesBody = (request: NativeRuleRequest): RuleBody => {
  const prefixes = stringsOption(request, "prefixes") ?? ["is", "has"]
  const pattern = new RegExp(`^(${prefixes.join("|")})[A-Z-_]`)
  const report = (context: NativeRuleContext, parameter: ModelNode): void => {
    const name = printed(getProp(parameter.value, "name"))
    if (!pattern.test(name))
      context.report({
        message: `Boolean parameter \`${name}\` should have ${prefixesText(prefixes)} prefix.`,
        at: parameter,
        path: ["name"],
      })
  }
  return {
    on: ["oas:Parameter", "oas:Schema"],
    check: (node, context) => {
      if (getProp(node.value, "type") !== "boolean") return
      // 2.0: the parameter's own `type`; 3.x: the first schema level of a parameter (`Parameter > Schema`)
      const oas2 = oasVersion(context.root) === "oas2"
      const parameter = oas2 ? node : nearest(node, "oas:Parameter", ["oas:Schema"])
      if (parameter !== undefined && (node.kind === "oas:Parameter") === oas2) report(context, parameter)
    },
  }
}

/** Redocly's array test: `type: array`, or `items`/`prefixItems`. */
const isArraySchema = (schema: unknown): boolean =>
  getProp(schema, "type") === "array" || Boolean(getProp(schema, "items")) || Boolean(getProp(schema, "prefixItems"))

const arraySerializationBody = (request: NativeRuleRequest): RuleBody<ReturnType<typeof seenSet>> => {
  const locations = stringsOption(request, "in")
  return {
    on: ["oas:Parameter"],
    create: seenSet,
    check: (node, context, seen) => {
      if (!seen.first(node.value) || getProp(node.value, "schema") === undefined) return
      const location = getProp(node.value, "in")
      if (
        isArraySchema(resolved(context.root, getProp(node.value, "schema"))) &&
        (getProp(node.value, "style") === undefined || getProp(node.value, "explode") === undefined) &&
        (locations === undefined || (Boolean(location) && locations.includes(printed(location))))
      )
        context.report({
          message: `Parameter \`${printed(getProp(node.value, "name"))}\` should have \`style\` and \`explode \` fields`,
        })
    },
  }
}

const EXCLUSIVE = [
  ["schema", "content"],
  ["example", "examples"],
] as const

/** A path parameter is required and its name has no braces. */
const pathParameter = (node: ModelNode, context: NativeRuleContext): void => {
  const required = getProp(node.value, "required")
  if (required !== true)
    context.report({
      message: "A path parameter must have `required: true`.",
      ...(required === undefined ? {} : { path: ["required"] }),
    })
  if (/[{}]/.test(printed(getProp(node.value, "name"))))
    context.report({ message: "The `name` of a path parameter must not contain `{` or `}`.", path: ["name"] })
}

const combinationsBody = (): RuleBody<ReturnType<typeof seenSet>> => ({
  on: ["oas:Parameter", "oas:Header"],
  create: seenSet,
  check: (node, context, seen) => {
    if (!seen.first(node.value)) return
    const object = node.kind === "oas:Parameter" ? "Parameter" : "Header"
    for (const [field, other] of EXCLUSIVE)
      if (getProp(node.value, field) !== undefined && getProp(node.value, other) !== undefined)
        context.report({
          message: `The \`${field}\` and \`${other}\` fields of a ${object} Object are mutually exclusive.`,
          path: [field],
          onKey: true,
        })
    if (object === "Parameter" && getProp(node.value, "in") === "path") pathParameter(node, context)
  },
})

// ---------------------------------------------------------------- spec-querystring-parameters

const QUERYSTRING_DOCS = "Parameters with `in: querystring`"
const SCHEMA_FIELDS = ["schema", "style", "explode", "allowReserved"] as const

/** A parameter of a list, resolved, with where it is defined. */
interface ListParameter {
  readonly in: unknown
  readonly path: JsonPath
}

const listParameters = (root: unknown, value: unknown, base: JsonPath): ListParameter[] =>
  (getArray(value, "parameters") ?? []).flatMap((item, index) => {
    const site = [...base, "parameters", index]
    const target = getProp(item, "$ref") === undefined ? { value: item, path: site } : resolveRef(root, item)
    return target === undefined ? [] : [{ in: getProp(target.value, "in"), path: target.path }]
  })

/** Where the first `query` and `querystring` parameter of a parameter set are (path item, then operation). */
interface QueryState {
  query: JsonPath | undefined
  querystring: JsonPath | undefined
}

const mixed = (context: NativeRuleContext, node: ModelNode, parameter: ListParameter, state: QueryState): void => {
  if (parameter.in === "query") {
    if (state.querystring !== undefined)
      reportAt(context, node, {
        message: `Parameters with \`in: query\` cannot be used together with \`in: querystring\` in the same operation/path parameter set.`,
        path: parameter.path,
      })
    state.query ??= parameter.path
  } else if (parameter.in === "querystring") {
    if (state.query !== undefined)
      reportAt(context, node, {
        message: `${QUERYSTRING_DOCS} cannot be used together with \`in: query\` in the same operation/path parameter set.`,
        path: parameter.path,
      })
    state.querystring ??= parameter.path
  }
}

const multiple = (context: NativeRuleContext, node: ModelNode, count: number, path: JsonPath): void => {
  if (count > 1)
    reportAt(context, node, {
      message: `${QUERYSTRING_DOCS} should be defined only once per path/operation parameter set.`,
      path: [...path, "parameters"],
    })
}

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"]

const count = (list: readonly ListParameter[]): number => list.filter((item) => item.in === "querystring").length

const pathItemQuerystring = (node: ModelNode, context: NativeRuleContext): void => {
  const own = listParameters(context.root, node.value, node.path)
  multiple(context, node, count(own), node.path)
  const pathState: QueryState = { query: undefined, querystring: undefined }
  for (const parameter of own) mixed(context, node, parameter, pathState)
  const operations = [
    ...METHODS.map((method) => [method]),
    ...Object.keys(getProp(node.value, "additionalOperations") ?? {}).map((name) => ["additionalOperations", name]),
  ]
  for (const key of operations) {
    const operation = key.reduce<unknown>((value, segment) => getProp(value, segment), node.value)
    if (operation === undefined) continue
    const path = [...node.path, ...key]
    const list = listParameters(context.root, operation, path)
    multiple(context, node, count(own) + count(list), path)
    const state = { ...pathState }
    for (const parameter of list) mixed(context, node, parameter, state)
  }
}

const querystringBody = (): RuleBody<ReturnType<typeof seenSet>> => ({
  on: ["oas:Parameter", "oas:PathItem"],
  create: seenSet,
  check: (node, context, seen) => {
    if (!seen.first(node.value)) return
    if (node.kind === "oas:PathItem") {
      pathItemQuerystring(node, context)
      return
    }
    if (getProp(node.value, "in") !== "querystring") return
    if (getProp(node.value, "content") === undefined)
      context.report({ message: `${QUERYSTRING_DOCS} must use the \`content\` field.` })
    for (const field of SCHEMA_FIELDS)
      if (getProp(node.value, field) !== undefined)
        context.report({
          message: `The \`${field}\` field must not be used with \`in: querystring\`.`,
          path: [field],
          onKey: true,
        })
  },
})

export const PARAMETER_RULES = {
  "boolean-parameter-prefixes": implementation(
    "boolean-parameter-prefixes",
    "boolean-parameter-prefixes",
    booleanPrefixesBody,
  ),
  "array-parameter-serialization": implementation(
    "array-parameter-serialization",
    "array-parameter-serialization",
    arraySerializationBody,
  ),
  "spec-no-invalid-parameter-combinations": implementation(
    "spec-no-invalid-parameter-combinations",
    "spec-no-invalid-parameter-combinations",
    combinationsBody,
  ),
  "spec-querystring-parameters": implementation(
    "spec-querystring-parameters",
    "spec-querystring-parameters",
    querystringBody,
  ),
}
