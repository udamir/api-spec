// oxlint-disable unicorn/no-thenable -- Spectral IR rules name their clauses `then`
// fast-lint's own wording for the native profile of Spectral-only rules (and of Spectral's native variants) (`docs/rule-messages.md`, D-75): their
// native profile runs the Spectral implementation (design 14 §14.3) with a native message template per Spectral rule
// id; where the template needs the function's text (`{{error}}`), the rule's functions are wrapped so that text is
// reworded too. The Spectral profile keeps the Spectral rule itself (its text byte for byte).

import type { FunctionOutput, FunctionResult, Rule, RuleFunction, ThenClause } from "@api-spec/lint-core"

type Reword = (text: string, clause: ThenClause) => string

interface Wording {
  /** The message template (Spectral's placeholders: `{{property}}`, `{{error}}`, `#{{print("value")}}`). */
  readonly message: string
  /** Rewords the function's text a `{{error}}` template shows (per clause: a clause's `field`). */
  readonly error?: Reword
}

/** The function's text as one clause: no trailing period, a second sentence after a semicolon. */
export const oneClause = (text: string): string =>
  text
    .trim()
    .replace(/\.$/, "")
    .replace(/\. +([A-Z])/g, (_match, letter: string) => `; ${letter.toLowerCase()}`)

/** The schema validator's text as one clause starting with a capital letter (a root error starts with "must"). */
const SCHEMA_ERROR: Wording = {
  message: "{{error}}",
  error: (text) => {
    const clause = oneClause(text)
    return clause.charAt(0).toUpperCase() + clause.slice(1)
  },
}

/**
 * The native wording of each Spectral-only rule, by Spectral rule id. The Spectral rules the native presets ran on the
 * resolved tree have native ports (`@api-spec/lint-functions/native`, group `spectral`), which word them.
 */
export const NATIVE_WORDING: Readonly<Record<string, Wording>> = {
  "array-items": { message: 'Schema of type "array" has no "items"' },
  "asyncapi-payload": { message: "Payload is not a valid schema: {{error}}", error: oneClause },
  // `document-schema`'s JSON Schema variant (the native default)
  "oas2-schema": SCHEMA_ERROR,
  "oas3-schema": SCHEMA_ERROR,
  "asyncapi-schema": SCHEMA_ERROR,
  "asyncapi-3-document-resolved": SCHEMA_ERROR,
  "asyncapi-3-document-unresolved": SCHEMA_ERROR,
  "arazzo-document-schema": SCHEMA_ERROR,
}

const reword = (output: FunctionOutput, error: (text: string) => string): FunctionOutput =>
  output?.map((result): FunctionResult => ({ ...result, message: error(result.message) }))

/** A rule function whose results' texts are reworded (its options validator and memo key kept). */
const wrapped = (fn: RuleFunction, error: (text: string) => string): RuleFunction => {
  const run = (input: unknown, options: unknown, context: Parameters<RuleFunction>[2]) => {
    const output = fn(input, options, context)
    return output instanceof Promise ? output.then((value) => reword(value, error)) : reword(output, error)
  }
  return Object.assign(run, {
    ...(fn.validator === undefined ? {} : { validator: fn.validator }),
    ...(fn.memoKey === undefined ? {} : { memoKey: fn.memoKey }),
  })
}

const rewordClause = (clause: ThenClause, error: Reword): ThenClause => ({
  ...clause,
  function: wrapped(clause.function, (text) => error(text, clause)),
})

const worded = new WeakMap<Rule, Rule>()

/** The native profile of a Spectral-only rule: its Spectral rule with fast-lint's wording (the rule itself if none). */
export const nativeWorded = (rule: Rule, id: string): Rule => {
  const wording = Object.hasOwn(NATIVE_WORDING, id) ? NATIVE_WORDING[id] : undefined
  if (wording === undefined || rule.type !== "spectral") return rule
  let copy = worded.get(rule)
  if (copy === undefined) {
    const error = wording.error
    copy = {
      ...rule,
      message: wording.message,
      then: error === undefined ? rule.then : rule.then.map((clause) => rewordClause(clause, error)),
    }
    worded.set(rule, copy)
  }
  return copy
}
