// Responses and media types (C4b): `operation-4xx-problem-details-rfc7807`, `response-contains-header`,
// `response-contains-property`, `request-mime-type`, `response-mime-type`. Redocly-only rules: the native profile is
// Redocly's behaviour without its `x-webhooks` facet, with native locations. Redocly 2.87.0
// `rules/oas3/operation-4xx-problem-details-rfc7807.ts`, `rules/common/response-contains-header.ts`,
// `rules/oas{2,3}/response-contains-property.ts` (MIT, see NOTICE).

import {
  getProp,
  isObject,
  isPlainObject,
  type JsonPath,
  type ModelNode,
  type NativeRuleContext,
} from "@aspec/lint-core"
import { empty, missing, quote } from "../messages.ts"
import { reportAt, resolveSchema, schemaHasProperty } from "./schemas.ts"
import { implementation, isRedocly, keysOf, option, resolveRef, siteKey, worded } from "./support.ts"
import type { NativeRuleRequest, RuleBody } from "./types.ts"
import { seenSet } from "./walk.ts"

/** Redocly's `getMatchingStatusCodeRange`: `404` → `4XX`. */
const codeRange = (code: string): string => code.replace(/^(\d)\d\d$/, (_, digit: string) => `${digit}XX`)

/** The names configured for a status code: by code, then by range (`4XX`, `4xx`). */
const namesFor = (request: NativeRuleRequest, key: string): readonly string[] => {
  const names = option(request, "names")
  const range = codeRange(key)
  for (const candidate of [key, range, range.toLowerCase()]) {
    const value = getProp(names, candidate)
    if (Array.isArray(value) && value.length > 0)
      return value.filter((item): item is string => typeof item === "string")
  }
  return []
}

/** A resolved value with where it is defined (a `$ref` followed), or undefined when the `$ref` does not resolve. */
const located = (root: unknown, value: unknown, at: JsonPath): { value: unknown; path: JsonPath } | undefined =>
  getProp(value, "$ref") === undefined ? { value, path: at } : resolveRef(root, value)

/** The responses of an operation by status code (Redocly's `Operation > Response`; a shared response once per code). */
const operationResponses = (node: ModelNode, root: unknown): { key: string; value: unknown; path: JsonPath }[] => {
  const responses = getProp(node.value, "responses")
  return keysOf(responses).flatMap((key) => {
    const target = located(root, getProp(responses, key), [...node.path, "responses", key])
    return target === undefined ? [] : [{ key, ...target }]
  })
}

const containsHeaderBody = (request: NativeRuleRequest): RuleBody => ({
  on: ["oas:Operation"],
  check: (node, context) => {
    for (const response of operationResponses(node, context.root)) {
      const headers = keysOf(getProp(response.value, "headers")).map((name) => name.toLowerCase())
      for (const header of namesFor(request, response.key))
        if (!headers.includes(header.toLowerCase()))
          reportAt(context, node, {
            message: worded(
              request,
              `Response object must contain a "${header}" header.`,
              `Response ${quote(response.key)} has no header ${quote(header)}`,
            ),
            path: [...response.path, "headers"],
            onKey: true,
          })
    }
  },
})

/** The first schema level of a response: each media type's `schema` (3.x), the response's `schema` (2.0). */
const responseSchemas = (
  root: unknown,
  response: { value: unknown; path: JsonPath },
): { value: unknown; path: JsonPath }[] => {
  if (getProp(root, "swagger") !== undefined) {
    const schema = located(root, getProp(response.value, "schema"), [...response.path, "schema"])
    return schema === undefined ? [] : [schema]
  }
  const content = getProp(response.value, "content")
  return keysOf(content).flatMap((mime) => {
    const media = located(root, getProp(content, mime), [...response.path, "content", mime])
    if (media === undefined) return []
    return ["schema", "itemSchema"].flatMap((member) => {
      const value = getProp(media.value, member)
      const schema = value === undefined ? undefined : located(root, value, [...media.path, member])
      return schema === undefined ? [] : [schema]
    })
  })
}

const containsPropertyBody = (request: NativeRuleRequest): RuleBody => ({
  on: ["oas:Operation"],
  check: (node, context) => {
    for (const response of operationResponses(node, context.root)) {
      if (response.key === "204") continue
      for (const schema of responseSchemas(context.root, response)) {
        if (getProp(schema.value, "type") !== "object") continue
        const properties = getProp(schema.value, "properties")
        for (const name of namesFor(request, response.key))
          if (!getProp(properties, name))
            reportAt(context, node, {
              message: worded(
                request,
                `Response object must contain a top-level "${name}" property.`,
                `Response ${quote(response.key)} schema has no top-level property ${quote(name)}`,
              ),
              path: [...schema.path, "properties"],
              onKey: true,
            })
      }
    }
  },
})

const PROBLEM_JSON = "application/problem+json"

/** A problem details media type without a `schema` (absent) or with an empty one. */
const schemaMessage = (redocly: boolean, absent: boolean): string => {
  if (redocly)
    return absent
      ? "MediaType object should contain `schema` field."
      : "MediaType object `schema` must be non-empty string."
  return absent ? missing("Media type", "schema") : empty("Media type", "schema")
}

/** A problem details schema without a `type` or `title` property. */
const propertyMessage = (redocly: boolean, field: string): string =>
  redocly
    ? `SchemaProperties object should contain \`${field}\` field.`
    : `Problem details schema has no property ${quote(field)}`

/** The `application/problem+json` media type of a 4xx response: its schema has `type` and `title`. */
const problemDetails = (
  node: ModelNode,
  context: NativeRuleContext,
  media: { value: unknown; path: JsonPath },
  redocly: boolean,
): void => {
  if (!isPlainObject(media.value)) return
  const schemaRef = media.value["schema"]
  if (schemaRef === undefined || !schemaRef) {
    const message = schemaMessage(redocly, schemaRef === undefined)
    reportAt(context, node, { message, path: [...media.path, "schema"], onKey: true })
    return
  }
  const schema = resolveSchema(context.root, schemaRef, [...media.path, "schema"])
  if (schema.value === undefined) return
  for (const field of ["type", "title"])
    if (!schemaHasProperty(context.root, schemaRef, field))
      reportAt(context, node, {
        message: propertyMessage(redocly, field),
        path: isObject(getProp(schema.value, "properties")) ? [...schema.path, "properties", field] : schema.path,
        onKey: true,
      })
}

const rfc7807Body = (request: NativeRuleRequest): RuleBody<ReturnType<typeof seenSet>> => ({
  on: ["oas:Response"],
  create: seenSet,
  check: (node, context, seen) => {
    if (!seen.first(node.value) || !/4[Xx0-9]{2}/.test(String(siteKey(node)))) return
    const content = getProp(node.value, "content")
    const written = getProp(content, PROBLEM_JSON)
    if (!isObject(content) || !written) {
      context.report({
        message: worded(
          request,
          "Response `4xx` must have content-type `application/problem+json`.",
          `Response ${quote(siteKey(node))} has no ${quote(PROBLEM_JSON)} content`,
        ),
        onKey: true,
      })
      return
    }
    const target = getProp(written, "$ref") === undefined ? undefined : resolveRef(context.root, written)
    const media = target ?? { value: written, path: [...node.path, "content", PROBLEM_JSON] }
    problemDetails(node, context, media, isRedocly(request))
  },
})

export const RESPONSE_RULES = {
  "operation-4xx-problem-details-rfc7807": implementation(
    "operation-4xx-problem-details-rfc7807",
    "operation-4xx-problem-details-rfc7807",
    rfc7807Body,
  ),
  "response-contains-header": implementation(
    "response-contains-header",
    "response-contains-header",
    containsHeaderBody,
    { names: {} },
  ),
  "response-contains-property": implementation(
    "response-contains-property",
    "response-contains-property",
    containsPropertyBody,
    { names: {} },
  ),
}
