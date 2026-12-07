// Spectral's message templates: `{{name}}` placeholders and `#{{expression}}` evaluated with Spectral's rewriting
// (spectral-core `Replacer` with the runner's `print` function).

import type { Segment } from "@api-spec/lint-core"
import { compileTemplateExpression } from "@api-spec/lint-query"
import { printValue } from "./print.ts"

/** Spectral's `MessageVars`. */
export interface MessageVars {
  property: Segment
  error: string
  path: string
  description: string | null
  value: unknown
}

const PLACEHOLDER = /#?\{\{([^}\n]+)\}\}/g

type Compiled = ReturnType<typeof compileTemplateExpression>

const CACHE_LIMIT = 4096
const compiled = new Map<string, Compiled>()

const compile = (expression: string): Compiled => {
  let entry = compiled.get(expression)
  if (entry === undefined && !compiled.has(expression)) {
    if (compiled.size >= CACHE_LIMIT) compiled.clear()
    entry = compileTemplateExpression(expression)
    compiled.set(expression, entry)
  }
  return entry ?? null
}

/** The runner's `print(type)`: `print("property")`, `print("value")`, or a variable printed as a string. */
const printer =
  (values: MessageVars) =>
  (type: unknown): string => {
    if (typeof type !== "string") return ""
    if (type === "property") return values.property !== "" ? `"${values.property}" property ` : "The document "
    if (type === "value") return printValue(values.value)
    if (!(type in values)) return ""
    const value: unknown = Reflect.get(values, type)
    // oxlint-disable-next-line typescript/no-base-to-string -- Spectral prints the value with String()
    return value === null ? "" : String(value)
  }

const evaluate = (expression: string, values: MessageVars): string => {
  const run = compile(expression)
  if (run === null) return ""
  try {
    return String(run({ ...values, print: printer(values) }))
  } catch {
    return ""
  }
}

/** Spectral's `message(input, values)`. */
export const renderTemplate = (input: string, values: MessageVars): string => {
  if (!input.includes("{{")) return input
  return input.replace(PLACEHOLDER, (match: string, identifier: string) => {
    if (match.startsWith("#")) return evaluate(identifier, values)
    if (!(identifier in values)) return ""
    return String(Reflect.get(values, identifier))
  })
}

const errorOnly = new Map<string, boolean>()

/**
 * A template whose placeholders are all `{{error}}` rendered with that error (its own text without a placeholder);
 * undefined for a template with other placeholders. Most rules' messages are `{{error}}`.
 */
export const renderError = (template: string, error: string): string | undefined => {
  let only = errorOnly.get(template)
  if (only === undefined) {
    if (errorOnly.size >= CACHE_LIMIT) errorOnly.clear()
    only = [...template.matchAll(PLACEHOLDER)].every(([match]) => match === "{{error}}")
    errorOnly.set(template, only)
  }
  return only ? template.replace(PLACEHOLDER, () => error) : undefined
}
