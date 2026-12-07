// The security pack's response rules: rate limiting (OWASP API4:2023, unrestricted resource consumption), error
// responses (API8:2023, security misconfiguration) and CORS. Native behaviour: the Spectral OWASP ruleset's checks
// over the operations of the API's paths (callbacks included), every response with its local `$ref` followed and
// reported where it is written (a missing response at the operation's `responses`, as both vendors report it);
// header names compared without case. Differences from both vendors: a rate-limit header set is accepted when any set
// is complete (Spectral's `oneOf` rejects two) and CORS is checked on every response; a 429 response needs
// `Retry-After` only when it declares headers, and a 401 is not needed where the operation itself allows only
// anonymous access (vacuum's behaviour).

import {
  getProp,
  isObject,
  type JsonPath,
  type NodeView,
  type ParentView,
  type RuleContext,
} from "../../../core/index.ts"
import { quote, quoteList } from "../messages.ts"
import {
  deref,
  documentOf,
  entriesOf,
  hasKeyIgnoringCase,
  isOas3,
  operationName,
  packRule,
  type Placed,
  port,
  reportAt,
  STRINGS,
  strings,
} from "./support.ts"

const OPERATION = ["oas:Operation"]

/** A response of an operation: its code and where its definition is (its `$ref` followed). */
interface CodedResponse {
  readonly code: string
  readonly response: Placed
}

/** An operation's responses (its `$ref` followed), each with its `$ref` followed. */
const placedResponses = (node: NodeView): CodedResponse[] | undefined => {
  const root = documentOf(node)
  const responses = deref(root, { value: getProp(node.value, "responses"), path: [...node.path, "responses"] })
  if (!isObject(responses.value)) return undefined
  return entriesOf(responses.value)
    .filter(([code]) => !code.startsWith("x-"))
    .map(([code, value]) => ({ code, response: deref(root, { value, path: [...responses.path, code] }) }))
}

/** A visit of an operation: the view, the kind node above and the key (which give its value and written path). */
interface Visit {
  readonly node: NodeView
  readonly parent: ParentView | undefined
  readonly key: NodeView["key"]
}

/**
 * The responses of the last operation visit: the pack's response rules run one after another at the same visit, so the
 * first computes them for all. A new run has a new view, so an entry never outlives its run's document.
 */
let last: (Visit & { readonly responses: CodedResponse[] | undefined }) | undefined

const sameVisit = (visit: Visit, node: NodeView, parent: ParentView | undefined): boolean =>
  visit.node === node && visit.parent === parent && visit.key === node.key

/** An operation's responses below `paths` (callbacks included), each with its `$ref` followed. */
const responsesOf = (node: NodeView): CodedResponse[] | undefined => {
  if (node.parent("oas:Paths") === undefined) return undefined
  const parent = node.parent()
  if (last !== undefined && sameVisit(last, node, parent)) return last.responses
  last = { node, parent, key: node.key, responses: placedResponses(node) }
  return last.responses
}

/** Reports below a response at its place in the bundle. */
const atResponse = (ctx: RuleContext, response: Placed, path: JsonPath, message: string): void =>
  reportAt(ctx, [...response.path, ...path], message)

const headersOf = (node: NodeView, response: Placed): unknown =>
  deref(documentOf(node), { value: getProp(response.value, "headers"), path: [] }).value

const headerSetsOf = new WeakMap<object, string[][]>()

/** The header sets of a run's options (computed once per options object). */
const headerSets = (options: object): string[][] => {
  let sets = headerSetsOf.get(options)
  if (sets === undefined)
    headerSetsOf.set(options, (sets = [getProp(options, "headerSets")].flat().map((set: unknown) => strings(set))))
  return sets
}

const rateLimitTree = port({
  id: "rate-limit",
  kinds: OPERATION,
  visit: (node, ctx) => {
    const sets = headerSets(ctx.options)
    for (const { code, response } of responsesOf(node) ?? []) {
      if (!/^[24]/.test(code)) continue
      const headers = headersOf(node, response)
      if (sets.some((set) => set.every((name) => hasKeyIgnoringCase(headers, name)))) continue
      // at the declared headers, else at the response (as vacuum reports it)
      const at = headers === undefined ? [] : ["headers"]
      atResponse(ctx, response, at, `Response ${quote(code)} has no rate-limit headers`)
    }
  },
})

const rateLimitRetryAfterTree = port({
  id: "rate-limit-retry-after",
  kinds: OPERATION,
  visit: (node, ctx) => {
    for (const { code, response } of responsesOf(node) ?? []) {
      const headers = headersOf(node, response)
      if (code !== "429" || headers === undefined || hasKeyIgnoringCase(headers, "Retry-After")) continue
      atResponse(ctx, response, [], `Response "429" has no "Retry-After" header`)
    }
  },
})

/** An operation that allows only anonymous access itself (`security: []` or only `{}`), which needs no 401. */
const anonymousOnly = (node: NodeView): boolean => {
  const security = getProp(node.value, "security")
  return (
    Array.isArray(security) && security.every((entry: unknown) => isObject(entry) && Object.keys(entry).length === 0)
  )
}

/** A response with content whose media types give a schema. */
const hasSchema = (response: unknown): boolean =>
  entriesOf(getProp(response, "content")).some(([, media]) => getProp(media, "schema") !== undefined)

/** A rule that each operation has the response `code` and, in OpenAPI 3.x, that it has `content`. */
const errorResponseRule = (id: string, code: string, skip: (node: NodeView) => boolean = () => false) =>
  port({
    id,
    kinds: OPERATION,
    visit: (node, ctx) => {
      const responses = responsesOf(node)
      if (responses === undefined || skip(node)) return
      const found = responses.find((item) => item.code === code)
      if (found === undefined)
        ctx.report({ message: `Operation ${operationName(node)} has no ${quote(code)} response`, path: ["responses"] })
      else if (isOas3(node) && !hasSchema(found.response.value))
        atResponse(ctx, found.response, [], `Response ${quote(code)} has no "content" with a schema`)
    },
  })

const rateLimitResponses429Tree = errorResponseRule("rate-limit-responses-429", "429")

const defineErrorResponses401Tree = errorResponseRule("define-error-responses-401", "401", anonymousOnly)

const defineErrorResponses500Tree = errorResponseRule("define-error-responses-500", "500")

const defineErrorValidationTree = port({
  id: "define-error-validation",
  kinds: OPERATION,
  visit: (node, ctx) => {
    const codes = strings(ctx.options["codes"])
    const responses = responsesOf(node)
    if (responses === undefined || responses.some(({ code }) => codes.includes(code))) return
    ctx.report({ message: `Operation ${operationName(node)} has no ${quoteList(codes)} response`, path: ["responses"] })
  },
})

const defineCorsOriginTree = port({
  id: "define-cors-origin",
  kinds: OPERATION,
  visit: (node, ctx) => {
    const header = String(ctx.options["header"])
    for (const { code, response } of responsesOf(node) ?? []) {
      if (hasKeyIgnoringCase(headersOf(node, response), header)) continue
      atResponse(ctx, response, ["headers"], `Response ${quote(code)} has no ${quote(header)} header`)
    }
  },
})

// ---------------------------------------------------------------------------------------------------------------
// The rules: each tree rule with its options
// ---------------------------------------------------------------------------------------------------------------

/** The header sets that declare rate limiting: any one complete set is enough. */
const RATE_LIMIT_SETS: readonly (readonly string[])[] = [
  ["RateLimit"],
  ["RateLimit-Limit", "RateLimit-Reset"],
  ["X-RateLimit-Limit"],
  ["X-Rate-Limit-Limit"],
]

/** An option that is a list of header sets (lists of header names). */
const HEADER_SETS = {
  expected: "an array of arrays of strings",
  test: (value: unknown) => Array.isArray(value) && value.every((set: unknown) => STRINGS.test(set)),
}

export const rateLimit = packRule(rateLimitTree, {
  defaults: { headerSets: RATE_LIMIT_SETS },
  checks: { headerSets: HEADER_SETS },
})

export const rateLimitRetryAfter = packRule(rateLimitRetryAfterTree)

export const rateLimitResponses429 = packRule(rateLimitResponses429Tree)

export const defineErrorResponses401 = packRule(defineErrorResponses401Tree)

export const defineErrorResponses500 = packRule(defineErrorResponses500Tree)

export const defineErrorValidation = packRule(defineErrorValidationTree, {
  defaults: { codes: ["400", "422", "4XX"] },
  checks: { codes: STRINGS },
})

export const defineCorsOrigin = packRule(defineCorsOriginTree, {
  defaults: { header: "Access-Control-Allow-Origin" },
  checks: { header: { expected: "a string", test: (value) => typeof value === "string" } },
})
