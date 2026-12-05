// The security pack's response rules as tree rules (v1: `../responses.ts`): rate limiting, error responses and CORS
// over the operations below `paths` (callbacks included), every response with its local `$ref` followed and reported
// where it is written.

import { getProp, isObject, type JsonPath, type NodeView, type ParentView, type RuleContext } from "@aspec/lint-core"
import { quote, quoteList } from "../../messages.ts"
import { deref, entriesOf, hasKeyIgnoringCase, strings, type Placed } from "../support.ts"
import { documentOf, isOas3, operationName, port, reportAt } from "./support.ts"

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

export const rateLimit = port({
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

export const rateLimitRetryAfter = port({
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

export const rateLimitResponses429 = errorResponseRule("rate-limit-responses-429", "429")

export const defineErrorResponses401 = errorResponseRule("define-error-responses-401", "401", anonymousOnly)

export const defineErrorResponses500 = errorResponseRule("define-error-responses-500", "500")

export const defineErrorValidation = port({
  id: "define-error-validation",
  kinds: OPERATION,
  visit: (node, ctx) => {
    const codes = strings(ctx.options["codes"])
    const responses = responsesOf(node)
    if (responses === undefined || responses.some(({ code }) => codes.includes(code))) return
    ctx.report({ message: `Operation ${operationName(node)} has no ${quoteList(codes)} response`, path: ["responses"] })
  },
})

export const defineCorsOrigin = port({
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
