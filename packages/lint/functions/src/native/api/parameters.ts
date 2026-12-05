// Parameters (C4b): `boolean-parameter-prefixes`, `array-parameter-serialization`,
// `spec-no-invalid-parameter-combinations` and `spec-querystring-parameters` (Redocly's rules; natively Redocly's
// behaviour without its `x-webhooks` facet). Redocly 2.87.0 `rules/oas{2,3}/boolean-parameter-prefixes.ts`,
// `rules/oas3/{array-parameter-serialization,spec-no-invalid-parameter-combinations,spec-querystring-parameters}.ts`
// (MIT, see NOTICE).

import { getArray, getProp, type JsonPath, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
import { missing, notAllowed, quote, quoteList } from "../messages.ts"
import { reportAt } from "./schemas.ts"
import { implementation, isRedocly, oasVersion, printed, resolved, resolveRef, stringsOption } from "./support.ts"
import type { NativeRuleRequest, Reports, RuleBody } from "./types.ts"
import { seenSet } from "./walk.ts"
import { nearest } from "./tree/nav.ts"

const prefixesText = (prefixes: readonly string[]): string => {
  const wrapped = prefixes.map((prefix) => `\`${prefix}\``)
  return wrapped.length === 1 ? wrapped.join("") : `${wrapped.slice(0, -1).join(", ")} or ${wrapped.slice(-1).join("")}`
}

/** The message for a boolean parameter whose name has none of the `prefixes`; undefined when it has one. */
export const unprefixed = (request: NativeRuleRequest): ((parameter: unknown) => string | undefined) => {
  const prefixes = stringsOption(request, "prefixes") ?? ["is", "has"]
  const pattern = new RegExp(`^(${prefixes.join("|")})[A-Z-_]`)
  return (parameter) => {
    const name = printed(getProp(parameter, "name"))
    if (pattern.test(name)) return undefined
    return isRedocly(request)
      ? `Boolean parameter \`${name}\` should have ${prefixesText(prefixes)} prefix.`
      : `Boolean parameter ${quote(getProp(parameter, "name"))} does not start with ${quoteList(prefixes)}`
  }
}

const booleanPrefixesBody = (request: NativeRuleRequest): RuleBody => {
  const problem = unprefixed(request)
  const report = (context: NativeRuleContext, parameter: ModelNode): void => {
    const message = problem(parameter.value)
    if (message !== undefined) context.report({ message, at: parameter, path: ["name"] })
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

/** The message for an array parameter without `style` or `explode` (in the configured locations), else undefined. */
export const arrayProblem = (
  request: NativeRuleRequest,
): ((parameter: unknown, root: unknown) => string | undefined) => {
  const locations = stringsOption(request, "in")
  return (parameter, root) => {
    if (getProp(parameter, "schema") === undefined) return undefined
    const location = getProp(parameter, "in")
    if (
      !isArraySchema(resolved(root, getProp(parameter, "schema"))) ||
      (getProp(parameter, "style") !== undefined && getProp(parameter, "explode") !== undefined) ||
      (locations !== undefined && (!location || !locations.includes(printed(location))))
    )
      return undefined
    return isRedocly(request)
      ? `Parameter \`${printed(getProp(parameter, "name"))}\` should have \`style\` and \`explode \` fields`
      : `Array parameter ${quote(getProp(parameter, "name"))} does not set both "style" and "explode"`
  }
}

const arraySerializationBody = (request: NativeRuleRequest): RuleBody<ReturnType<typeof seenSet>> => {
  const problem = arrayProblem(request)
  return {
    on: ["oas:Parameter"],
    create: seenSet,
    check: (node, context, seen) => {
      if (!seen.first(node.value)) return
      const message = problem(node.value, context.root)
      if (message !== undefined) context.report({ message })
    },
  }
}

const EXCLUSIVE = [
  ["schema", "content"],
  ["example", "examples"],
] as const

/** The messages of `spec-no-invalid-parameter-combinations` by profile. */
interface CombinationMessages {
  readonly exclusive: (field: string, other: string, object: string) => string
  readonly notRequired: (name: unknown) => string
  readonly braces: (name: unknown) => string
}

const COMBINATIONS: Readonly<Record<"redocly" | "native", CombinationMessages>> = {
  redocly: {
    exclusive: (field, other, object) =>
      `The \`${field}\` and \`${other}\` fields of a ${object} Object are mutually exclusive.`,
    notRequired: () => "A path parameter must have `required: true`.",
    braces: () => "The `name` of a path parameter must not contain `{` or `}`.",
  },
  native: {
    exclusive: (field, other, object) => `${object} has both ${quote(field)} and ${quote(other)}`,
    notRequired: (name) => `Path parameter ${quote(name)} is not required`,
    braces: (name) => `Path parameter name ${quote(name)} contains "{" or "}"`,
  },
}

/** A path parameter is required and its name has no braces. */
const pathParameter = (node: { readonly value: unknown }, context: Reports, messages: CombinationMessages): void => {
  const required = getProp(node.value, "required")
  const name = getProp(node.value, "name")
  if (required !== true)
    context.report({
      message: messages.notRequired(name),
      ...(required === undefined ? {} : { path: ["required"] }),
    })
  if (/[{}]/.test(printed(name))) context.report({ message: messages.braces(name), path: ["name"] })
}

/** `spec-no-invalid-parameter-combinations` on a parameter or header (reports below it). */
export const combinations =
  (request: NativeRuleRequest) =>
  (node: { readonly value: unknown; readonly kind: string }, context: Reports): void => {
    const messages = COMBINATIONS[isRedocly(request) ? "redocly" : "native"]
    const object = node.kind === "oas:Parameter" ? "Parameter" : "Header"
    for (const [field, other] of EXCLUSIVE)
      if (getProp(node.value, field) !== undefined && getProp(node.value, other) !== undefined)
        context.report({ message: messages.exclusive(field, other, object), path: [field], onKey: true })
    if (object === "Parameter" && getProp(node.value, "in") === "path") pathParameter(node, context, messages)
  }

const combinationsBody = (request: NativeRuleRequest): RuleBody<ReturnType<typeof seenSet>> => {
  const check = combinations(request)
  return {
    on: ["oas:Parameter", "oas:Header"],
    create: seenSet,
    check: (node, context, seen) => {
      if (seen.first(node.value)) check(node, context)
    },
  }
}

// ---------------------------------------------------------------- spec-querystring-parameters

const QUERYSTRING_DOCS = "Parameters with `in: querystring`"

/** The messages of `spec-querystring-parameters` by profile. */
interface QuerystringMessages {
  readonly queryAfter: string
  readonly querystringAfter: string
  readonly multiple: string
  readonly content: string
  readonly field: (field: string) => string
}

const QUERYSTRING: Readonly<Record<"redocly" | "native", QuerystringMessages>> = {
  redocly: {
    queryAfter: `Parameters with \`in: query\` cannot be used together with \`in: querystring\` in the same operation/path parameter set.`,
    querystringAfter: `${QUERYSTRING_DOCS} cannot be used together with \`in: query\` in the same operation/path parameter set.`,
    multiple: `${QUERYSTRING_DOCS} should be defined only once per path/operation parameter set.`,
    content: `${QUERYSTRING_DOCS} must use the \`content\` field.`,
    field: (field) => `The \`${field}\` field must not be used with \`in: querystring\`.`,
  },
  native: {
    queryAfter: notAllowed('Parameter in "query"', 'with a parameter in "querystring" of the same parameter set'),
    querystringAfter: notAllowed('Parameter in "querystring"', 'with a parameter in "query" of the same parameter set'),
    multiple: 'Parameter set has more than one parameter in "querystring"',
    content: missing('Parameter in "querystring"', "content"),
    field: (field) => notAllowed(quote(field), 'in a parameter in "querystring"'),
  },
}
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

/** The checked path item, where its reports go (absolute paths) and the messages of the request's profile. */
interface Site {
  readonly report: (message: string, at: JsonPath) => void
  readonly node: { readonly value: unknown; readonly path: JsonPath }
  readonly root: unknown
  readonly messages: QuerystringMessages
}

const mixed = ({ report, messages }: Site, parameter: ListParameter, state: QueryState): void => {
  if (parameter.in === "query") {
    if (state.querystring !== undefined) report(messages.queryAfter, parameter.path)
    state.query ??= parameter.path
  } else if (parameter.in === "querystring") {
    if (state.query !== undefined) report(messages.querystringAfter, parameter.path)
    state.querystring ??= parameter.path
  }
}

const multiple = ({ report, messages }: Site, count: number, path: JsonPath): void => {
  if (count > 1) report(messages.multiple, [...path, "parameters"])
}

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"]

const count = (list: readonly ListParameter[]): number => list.filter((item) => item.in === "querystring").length

const pathItemQuerystring = (site: Site): void => {
  const { node, root } = site
  const own = listParameters(root, node.value, node.path)
  multiple(site, count(own), node.path)
  const pathState: QueryState = { query: undefined, querystring: undefined }
  for (const parameter of own) mixed(site, parameter, pathState)
  const operations = [
    ...METHODS.map((method) => [method]),
    ...Object.keys(getProp(node.value, "additionalOperations") ?? {}).map((name) => ["additionalOperations", name]),
  ]
  for (const key of operations) {
    const operation = key.reduce<unknown>((value, segment) => getProp(value, segment), node.value)
    if (operation === undefined) continue
    const path = [...node.path, ...key]
    const list = listParameters(root, operation, path)
    multiple(site, count(own) + count(list), path)
    const state = { ...pathState }
    for (const parameter of list) mixed(site, parameter, state)
  }
}

/** `spec-querystring-parameters` on a path item (`report`: absolute paths) or a parameter (reports below it). */
export const querystring =
  (request: NativeRuleRequest) =>
  (
    node: { readonly value: unknown; readonly path: JsonPath; readonly kind: string },
    root: unknown,
    reports: Reports & { readonly at: (message: string, at: JsonPath) => void },
  ): void => {
    const messages = QUERYSTRING[isRedocly(request) ? "redocly" : "native"]
    if (node.kind === "oas:PathItem") {
      pathItemQuerystring({ report: reports.at, node, root, messages })
      return
    }
    if (getProp(node.value, "in") !== "querystring") return
    if (getProp(node.value, "content") === undefined) reports.report({ message: messages.content })
    for (const field of SCHEMA_FIELDS)
      if (getProp(node.value, field) !== undefined)
        reports.report({ message: messages.field(field), path: [field], onKey: true })
  }

const querystringBody = (request: NativeRuleRequest): RuleBody<ReturnType<typeof seenSet>> => {
  const check = querystring(request)
  return {
    on: ["oas:Parameter", "oas:PathItem"],
    create: seenSet,
    check: (node, context, seen) => {
      if (!seen.first(node.value)) return
      check(node, context.root, {
        report: (report) => context.report(report),
        at: (message, path) => reportAt(context, node, { message, path }),
      })
    },
  }
}

export const PARAMETER_RULES = {
  "boolean-parameter-prefixes": implementation(
    "boolean-parameter-prefixes",
    "boolean-parameter-prefixes",
    booleanPrefixesBody,
    { prefixes: ["is", "has"] },
  ),
  "array-parameter-serialization": implementation(
    "array-parameter-serialization",
    "array-parameter-serialization",
    arraySerializationBody,
    // absent: every location
    { in: null },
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
