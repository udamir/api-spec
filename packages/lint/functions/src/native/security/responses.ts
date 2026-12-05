// The security pack's response rules: rate limiting (OWASP API4:2023, unrestricted resource consumption), error
// responses (API8:2023, security misconfiguration) and CORS. Native behaviour: the Spectral OWASP ruleset's checks
// over the operations of the API's paths (callbacks included), every response with its local `$ref` followed and
// reported where it is written (a missing response at the operation's `responses`, as both vendors report it);
// header names compared without case. Differences from both vendors: a rate-limit header set is accepted when any set
// is complete (Spectral's `oneOf` rejects two) and CORS is checked on every response; a 429 response needs
// `Retry-After` only when it declares headers, and a 401 is not needed where the operation itself allows only
// anonymous access (vacuum's behaviour).

import { getProp, isObject, type JsonPath } from "@aspec/lint-core"
import { quote, quoteList } from "../messages.ts"
import {
  deref,
  entriesOf,
  hasKeyIgnoringCase,
  isOas3,
  operationName,
  packRule,
  reportAt,
  rootOf,
  STRINGS,
  strings,
  type CheckInput,
  type Placed,
} from "./support.ts"

const OPERATION = ["oas:Operation"]

/** An operation's responses below `paths` (callbacks included), each with its `$ref` followed. */
const responsesOf = (input: CheckInput): { readonly code: string; readonly response: Placed }[] | undefined => {
  const { node, context } = input
  if (node.parent("oas:Paths") === undefined) return undefined
  const responses = deref(rootOf(context), {
    value: getProp(node.value, "responses"),
    path: [...node.path, "responses"],
  })
  if (!isObject(responses.value)) return undefined
  return entriesOf(responses.value)
    .filter(([code]) => !code.startsWith("x-"))
    .map(([code, value]) => ({ code, response: deref(rootOf(context), { value, path: [...responses.path, code] }) }))
}

/** Reports below a response at its place in the bundle. */
const atResponse = (input: CheckInput, response: Placed, path: JsonPath, message: string): void =>
  reportAt(input, [...response.path, ...path], message)

const responsesPath = (input: CheckInput): JsonPath => [...input.node.path, "responses"]

/** The header sets that declare rate limiting: any one complete set is enough. */
const RATE_LIMIT_SETS: readonly (readonly string[])[] = [
  ["RateLimit"],
  ["RateLimit-Limit", "RateLimit-Reset"],
  ["X-RateLimit-Limit"],
  ["X-Rate-Limit-Limit"],
]

const headersOf = (input: CheckInput, response: Placed): unknown =>
  deref(rootOf(input.context), { value: getProp(response.value, "headers"), path: [] }).value

/** An option that is a list of header sets (lists of header names). */
const HEADER_SETS = {
  expected: "an array of arrays of strings",
  test: (value: unknown) => Array.isArray(value) && value.every((set: unknown) => STRINGS.test(set)),
}

const headerSets = (value: unknown): string[][] => [value].flat().map((set: unknown) => strings(set))

export const rateLimit = packRule({
  id: "rate-limit",
  on: OPERATION,
  defaults: { headerSets: RATE_LIMIT_SETS },
  checks: { headerSets: HEADER_SETS },
  check: (input) => {
    const sets = headerSets(input.options["headerSets"])
    for (const { code, response } of responsesOf(input) ?? []) {
      if (!/^[24]/.test(code)) continue
      const headers = headersOf(input, response)
      if (sets.some((set) => set.every((name) => hasKeyIgnoringCase(headers, name)))) continue
      // at the declared headers, else at the response (as vacuum reports it)
      atResponse(
        input,
        response,
        headers === undefined ? [] : ["headers"],
        `Response ${quote(code)} has no rate-limit headers`,
      )
    }
  },
})

export const rateLimitRetryAfter = packRule({
  id: "rate-limit-retry-after",
  on: OPERATION,
  check: (input) => {
    for (const { code, response } of responsesOf(input) ?? []) {
      const headers = headersOf(input, response)
      if (code !== "429" || headers === undefined || hasKeyIgnoringCase(headers, "Retry-After")) continue
      atResponse(input, response, [], `Response "429" has no "Retry-After" header`)
    }
  },
})

/** An operation that allows only anonymous access itself (`security: []` or only `{}`), which needs no 401. */
const anonymousOnly = (input: CheckInput): boolean => {
  const security = getProp(input.node.value, "security")
  return (
    Array.isArray(security) && security.every((entry: unknown) => isObject(entry) && Object.keys(entry).length === 0)
  )
}

/** A response with content whose media types give a schema. */
const hasSchema = (response: unknown): boolean =>
  entriesOf(getProp(response, "content")).some(([, media]) => getProp(media, "schema") !== undefined)

/** A rule that each operation has the response `code` and, in OpenAPI 3.x, that it has `content`. */
const errorResponseRule = (id: string, code: string, skip: (input: CheckInput) => boolean = () => false) =>
  packRule({
    id,
    on: OPERATION,
    check: (input) => {
      const responses = responsesOf(input)
      if (responses === undefined || skip(input)) return
      const found = responses.find((item) => item.code === code)
      if (found === undefined) {
        const message = `Operation ${operationName(input.node)} has no ${quote(code)} response`
        reportAt(input, responsesPath(input), message)
      } else if (isOas3(input.node) && !hasSchema(found.response.value))
        atResponse(input, found.response, [], `Response ${quote(code)} has no "content" with a schema`)
    },
  })

export const rateLimitResponses429 = errorResponseRule("rate-limit-responses-429", "429")

export const defineErrorResponses401 = errorResponseRule("define-error-responses-401", "401", anonymousOnly)

export const defineErrorResponses500 = errorResponseRule("define-error-responses-500", "500")

export const defineErrorValidation = packRule({
  id: "define-error-validation",
  on: OPERATION,
  defaults: { codes: ["400", "422", "4XX"] },
  checks: { codes: STRINGS },
  check: (input) => {
    const codes = strings(input.options["codes"])
    const responses = responsesOf(input)
    if (responses === undefined || responses.some(({ code }) => codes.includes(code))) return
    const message = `Operation ${operationName(input.node)} has no ${quoteList(codes)} response`
    reportAt(input, responsesPath(input), message)
  },
})

export const defineCorsOrigin = packRule({
  id: "define-cors-origin",
  on: OPERATION,
  defaults: { header: "Access-Control-Allow-Origin" },
  checks: { header: { expected: "a string", test: (value) => typeof value === "string" } },
  check: (input) => {
    const header = String(input.options["header"])
    for (const { code, response } of responsesOf(input) ?? []) {
      if (hasKeyIgnoringCase(headersOf(input, response), header)) continue
      const message = `Response ${quote(code)} has no ${quote(header)} header`
      atResponse(input, response, ["headers"], message)
    }
  },
})
