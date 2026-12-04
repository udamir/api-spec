// oxlint-disable unicorn/no-thenable -- Spectral IR rules name their clauses `then`
// fast-lint's own wording for the native profile of Spectral-only rules (and of Spectral's native variants) (`docs/rule-messages.md`, D-75): their
// native profile runs the Spectral implementation (design 14 §14.3) with a native message template per Spectral rule
// id; where the template needs the function's text (`{{error}}`), the rule's functions are wrapped so that text is
// reworded too. The Spectral profile keeps the Spectral rule itself (its text byte for byte).

import type { FunctionOutput, FunctionResult, Rule, RuleFunction, ThenClause } from "@fast-lint/core"

type Reword = (text: string, clause: ThenClause) => string

interface Wording {
  /** The message template (Spectral's placeholders: `{{property}}`, `{{error}}`, `#{{print("value")}}`). */
  readonly message: string
  /** Rewords the function's text a `{{error}}` template shows (per clause: a clause's `field`). */
  readonly error?: Reword
}

const VALUE = '#{{print("value")}}'
const ID_PATTERN = '"^[A-Za-z0-9_\\-]+$"'

/** The function's text as one clause: no trailing period, a second sentence after a semicolon. */
export const oneClause = (text: string): string =>
  text
    .trim()
    .replace(/\.$/, "")
    .replace(/\. +([A-Z])/g, (_match, letter: string) => `; ${letter.toLowerCase()}`)

const quoted = (names: readonly string[]): string => {
  const items = names.map((name) => `"${name}"`)
  return items.length === 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.slice(-1).join("")}`
}

/** `asyncApiChannelParameters`: parameters the address names but `parameters` lacks, or the reverse. */
const channelParameters = (text: string): string => {
  const missed = /Missed: (.*)\.$/.exec(text)
  if (missed !== null) {
    const names = String(missed[1]).split(", ")
    const subject = names.length === 1 ? "Channel parameter" : "Channel parameters"
    return `${subject} ${quoted(names)} ${names.length === 1 ? "is" : "are"} not defined in "parameters"`
  }
  const redundant = /redundant defined "(.*)" parameter/.exec(text)
  return redundant === null ? oneClause(text) : `Channel parameter "${String(redundant[1])}" is not used in the address`
}

/** `oasDiscriminator`: the discriminator property is not a property, or not required. */
const discriminator = (text: string): string =>
  text.includes("required property list")
    ? 'Discriminator property is not in the schema\'s "required" list'
    : text.includes("must be defined")
      ? 'Discriminator property is not defined in the schema\'s "properties"'
      : oneClause(text)

/** `truthy` on each of the contact's members: the clause's field names the missing member. */
const CONTACT: Wording = { message: "{{error}}", error: (_text, clause) => `Contact has no "${String(clause.field)}"` }

const MISSING_DESCRIPTION = (subject: string): Wording => ({ message: `${subject} has no "description"` })
const NOT_ALLOWED = (member: string, where: string): Wording => ({ message: `"${member}" is not allowed in ${where}` })

/** The schema validator's text as one clause starting with a capital letter (a root error starts with "must"). */
const SCHEMA_ERROR: Wording = {
  message: "{{error}}",
  error: (text) => {
    const clause = oneClause(text)
    return clause.charAt(0).toUpperCase() + clause.slice(1)
  },
}

/** The native wording of each Spectral-only rule, by Spectral rule id. */
export const NATIVE_WORDING: Readonly<Record<string, Wording>> = {
  "contact-properties": CONTACT,
  "asyncapi-info-contact-properties": CONTACT,
  "info-description": MISSING_DESCRIPTION("Info"),
  "asyncapi-info-description": MISSING_DESCRIPTION("Info"),
  "arazzo-info-description": MISSING_DESCRIPTION("Info"),
  "arazzo-info-summary": { message: 'Info has no "summary"' },
  "openapi-tags": { message: 'API "tags" is missing, empty or not an array' },
  "asyncapi-tags": { message: 'API has no "tags"' },
  "asyncapi-3-tags": { message: 'API has no "tags"' },
  "asyncapi-server-no-empty-variable": { message: `Server URL ${VALUE} has an empty variable "{}"` },
  "asyncapi-3-server-no-empty-variable": { message: `Server {{property}} ${VALUE} has an empty variable "{}"` },
  "oas2-api-host": { message: 'API has no "host"' },
  "oas2-api-schemes": { message: 'API "schemes" is missing, empty or not an array of strings' },
  "oas3_1-servers-in-webhook": NOT_ALLOWED("servers", "a webhook"),
  "oas2-discriminator": { message: "{{error}}", error: discriminator },
  "oas2-anyOf": NOT_ALLOWED("anyOf", "OpenAPI 2.0"),
  "oas2-oneOf": NOT_ALLOWED("oneOf", "OpenAPI 2.0"),
  "oas2-operation-formData-consume-check": {
    message: 'Operation has "formData" parameters, but "consumes" has no form media type',
  },
  "oas3-callbacks-in-callbacks": NOT_ALLOWED("callbacks", "a callback"),
  "oas3_1-callbacks-in-webhook": NOT_ALLOWED("callbacks", "a webhook"),
  "oas3_2-no-deprecated-xml-attribute": { message: 'XML "attribute" is deprecated in OpenAPI 3.2; use "nodeType"' },
  "array-items": { message: 'Schema of type "array" has no "items"' },
  "asyncapi-channel-no-empty-parameter": { message: 'Channel address "{{property}}" has an empty parameter "{}"' },
  "asyncapi-3-channel-no-empty-parameter": { message: `Channel address ${VALUE} has an empty parameter "{}"` },
  "asyncapi-channel-no-query-nor-fragment": { message: 'Channel address "{{property}}" contains "?" or "#"' },
  "asyncapi-3-channel-no-query-nor-fragment": { message: `Channel address ${VALUE} contains "?" or "#"` },
  "asyncapi-channel-parameters": { message: "{{error}}", error: channelParameters },
  "asyncapi-channel-servers": { message: `Server ${VALUE} is not defined in the root "servers"` },
  "asyncapi-3-channel-servers": {
    message: `Channel server ${VALUE} does not reference a server of the root "servers"`,
  },
  "asyncapi-headers-schema-type-object": { message: 'Headers schema is not of type "object"' },
  "asyncapi-3-headers-schema-type-object": { message: 'Headers schema is not of type "object"' },
  "asyncapi-latest-version": { message: `AsyncAPI version ${VALUE} is not the latest, "3.1.0"` },
  "asyncapi-message-messageId-uniqueness": { message: `Message ID ${VALUE} is not unique` },
  "asyncapi-payload": { message: "Payload is not a valid schema: {{error}}", error: oneClause },
  "asyncapi-payload-unsupported-schemaFormat": {
    message: `Schema format ${VALUE} is not validated; only the default schema format is`,
  },
  "asyncapi-3-payload-unsupported-schemaFormat": {
    message: `Schema format ${VALUE} is not validated; only the default schema format is`,
  },
  "arazzo-workflow-workflowId": { message: `Workflow ID ${VALUE} does not match ${ID_PATTERN}` },
  "arazzo-workflow-description": MISSING_DESCRIPTION("Workflow"),
  "arazzo-workflow-summary": { message: 'Workflow has no "summary"' },
  "arazzo-step-description": MISSING_DESCRIPTION("Step"),
  "arazzo-step-stepId": { message: `Step ID ${VALUE} does not match ${ID_PATTERN}` },
  "arazzo-step-operationPath": { message: 'Step has "operationPath"; use "operationId"' },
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
