// spectral-rulesets' `serverVariables`: URL template variables of a server and its `variables` object agree,
// enum/default consistency, optional required defaults and URL validity of every substitution.

import type { FunctionResult, JsonPath } from "../../../core/index.ts"
import { checked, defineFunction } from "../define/define.ts"
import { applyUrlVariables, parseUrlVariables } from "./url-variables.ts"

interface ServerVariable {
  readonly enum?: readonly string[]
  readonly default?: string
}

interface Server {
  readonly url: string
  readonly variables?: Readonly<Record<string, ServerVariable>>
}

interface Options {
  readonly checkSubstitutions?: boolean
  readonly requireDefault?: boolean
}

const SERVER = checked<Server>({
  errorMessage: "Invalid Server Object",
  type: "object",
  properties: {
    url: { type: "string" },
    variables: {
      type: "object",
      additionalProperties: {
        type: "object",
        properties: {
          enum: { type: "array", items: { type: "string" } },
          default: { type: "string" },
          description: { type: "string" },
          examples: { type: "string" },
        },
        patternProperties: { "^x-": true },
        additionalProperties: false,
      },
    },
  },
  required: ["url"],
})

const OPTIONS = checked<Options | null>({
  type: ["object", "null"],
  properties: { checkSubstitutions: { type: "boolean" }, requireDefault: { type: "boolean" } },
  additionalProperties: false,
})

interface Check {
  readonly path: JsonPath
  readonly results: FunctionResult[]
}

const unused = (cx: Check, found: readonly string[], defined: readonly string[]): void => {
  for (const name of defined.filter((key) => !found.includes(key)))
    cx.results.push({
      message: `Server's "variables" object has unused defined "${name}" url variable.`,
      path: [...cx.path, "variables", name],
    })
}

const missing = (cx: Check, found: readonly string[], defined: readonly string[]): void => {
  const names = found.filter((name) => !defined.includes(name))
  if (names.length > 0)
    cx.results.push({
      message: `Not all server's variables are described with "variables" object. Missed: ${names.join(", ")}.`,
      path: [...cx.path, "variables"],
    })
}

/** The values each used variable takes (enum, default or none), reporting defaults outside the enum. */
const variableValues = (
  cx: Check,
  variables: Readonly<Record<string, ServerVariable>>,
  found: readonly string[],
  options: Options | null,
): [string, readonly string[]][] => {
  const pairs: [string, readonly string[]][] = []
  for (const [key, variable] of Object.entries(variables)) {
    if (!found.includes(key)) continue
    pairs.push([key, variable.enum ?? (variable.default === undefined ? [] : [variable.default])])
    checkVariable(cx, key, variable, options?.requireDefault === true)
  }
  return pairs
}

const checkVariable = (cx: Check, key: string, variable: ServerVariable, requireDefault: boolean): void => {
  const { enum: values, default: fallback } = variable
  if (values !== undefined && fallback !== undefined && !values.includes(fallback))
    cx.results.push({
      message: `Server Variable "${key}" has a default not listed in the enum.`,
      path: [...cx.path, "variables", key, "default"],
    })
  if (fallback === undefined && requireDefault)
    cx.results.push({
      message: `Server Variable "${key}" has a missing default.`,
      path: [...cx.path, "variables", key],
    })
}

const substitutions = (cx: Check, url: string, pairs: readonly [string, readonly string[]][]): void => {
  if (pairs.length === 0) return
  const invalid: string[] = []
  for (const candidate of applyUrlVariables(url, pairs)) {
    if (URL.canParse(candidate)) continue
    invalid.push(candidate)
    if (invalid.length === 5) break
  }
  if (invalid.length === 5)
    cx.results.push({
      message: `At least 5 substitutions of server variables resulted in invalid URLs: ${invalid.join(", ")} and more`,
      path: [...cx.path, "variables"],
    })
  else if (invalid.length > 0)
    cx.results.push({
      message: `A few substitutions of server variables resulted in invalid URLs: ${invalid.join(", ")}`,
      path: [...cx.path, "variables"],
    })
}

export const serverVariables = defineFunction(
  { name: "serverVariables", input: SERVER, errorOnInvalidInput: true, options: OPTIONS },
  ({ url, variables }, options, context) => {
    const cx: Check = { path: context.path, results: [] }
    const found = parseUrlVariables(url)
    const defined = variables === undefined ? [] : Object.keys(variables)
    if (defined.length > 0) unused(cx, found, defined)
    if (found.length === 0) return cx.results
    missing(cx, found, defined)
    if (variables === undefined) return cx.results
    const pairs = variableValues(cx, variables, found, options)
    if (options?.checkSubstitutions === true) substitutions(cx, url, pairs)
    return cx.results
  },
)
