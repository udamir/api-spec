// The checks of the response rules (C4b, `./tree/responses.ts`): `operation-4xx-problem-details-rfc7807`,
// `response-contains-header`, `response-contains-property`. Redocly-only rules: the native profile is Redocly's
// behaviour without its `x-webhooks` facet, with native locations. Redocly 2.87.0
// `rules/oas3/operation-4xx-problem-details-rfc7807.ts`, `rules/common/response-contains-header.ts`,
// `rules/oas{2,3}/response-contains-property.ts` (MIT, see NOTICE).

import { getProp, isObject, isPlainObject, type JsonPath } from "../../../core/index.ts"
import { empty, missing, quote } from "../messages.ts"
import { resolveSchema, schemaHasProperty } from "./schemas.ts"
import { isRedocly, keysOf, option, resolveRef, worded } from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"

/** Redocly's `getMatchingStatusCodeRange`: `404` → `4XX`. */
const codeRange = (code: string): string => code.replace(/^(\d)\d\d$/, (_, digit: string) => `${digit}XX`)

/** The names configured for a status code: by code, then by range (`4XX`, `4xx`). */
export const namesFor = (request: NativeRuleRequest, key: string): readonly string[] => {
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
export const operationResponses = (
  node: { readonly value: unknown; readonly path: JsonPath },
  root: unknown,
): { key: string; value: unknown; path: JsonPath }[] => {
  const responses = getProp(node.value, "responses")
  return keysOf(responses).flatMap((key) => {
    const target = located(root, getProp(responses, key), [...node.path, "responses", key])
    return target === undefined ? [] : [{ key, ...target }]
  })
}

/** A report at an absolute path, on the key. */
export type AtKey = (message: string, at: JsonPath) => void

/** The configured headers the responses of an operation lack. */
export const missingHeaders = (
  request: NativeRuleRequest,
  operation: { readonly value: unknown; readonly path: JsonPath },
  root: unknown,
  report: AtKey,
): void => {
  for (const response of operationResponses(operation, root)) {
    const headers = keysOf(getProp(response.value, "headers")).map((name) => name.toLowerCase())
    for (const header of namesFor(request, response.key))
      if (!headers.includes(header.toLowerCase()))
        report(
          worded(
            request,
            `Response object must contain a "${header}" header.`,
            `Response ${quote(response.key)} has no header ${quote(header)}`,
          ),
          [...response.path, "headers"],
        )
  }
}

/** The first schema level of a response: each media type's `schema` (3.x), the response's `schema` (2.0). */
export const responseSchemas = (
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

/** The configured top-level properties the object schemas of the responses of an operation lack. */
export const missingProperties = (
  request: NativeRuleRequest,
  operation: { readonly value: unknown; readonly path: JsonPath },
  root: unknown,
  report: AtKey,
): void => {
  for (const response of operationResponses(operation, root)) {
    if (response.key === "204") continue
    for (const schema of responseSchemas(root, response)) {
      if (getProp(schema.value, "type") !== "object") continue
      const properties = getProp(schema.value, "properties")
      for (const name of namesFor(request, response.key))
        if (!getProp(properties, name))
          report(
            worded(
              request,
              `Response object must contain a top-level "${name}" property.`,
              `Response ${quote(response.key)} schema has no top-level property ${quote(name)}`,
            ),
            [...schema.path, "properties"],
          )
    }
  }
}

export const PROBLEM_JSON = "application/problem+json"

/** A problem details media type without a `schema` (absent) or with an empty one. */
export const schemaMessage = (redocly: boolean, absent: boolean): string => {
  if (redocly)
    return absent
      ? "MediaType object should contain `schema` field."
      : "MediaType object `schema` must be non-empty string."
  return absent ? missing("Media type", "schema") : empty("Media type", "schema")
}

/** A problem details schema without a `type` or `title` property. */
export const propertyMessage = (redocly: boolean, field: string): string =>
  redocly
    ? `SchemaProperties object should contain \`${field}\` field.`
    : `Problem details schema has no property ${quote(field)}`

/** The `application/problem+json` media type of a 4xx response: its schema has `type` and `title`. */
const problemDetails = (
  root: unknown,
  media: { value: unknown; path: JsonPath },
  redocly: boolean,
  report: AtKey,
): void => {
  if (!isPlainObject(media.value)) return
  const schemaRef = media.value["schema"]
  if (schemaRef === undefined || !schemaRef) {
    report(schemaMessage(redocly, schemaRef === undefined), [...media.path, "schema"])
    return
  }
  const schema = resolveSchema(root, schemaRef, [...media.path, "schema"])
  if (schema.value === undefined) return
  for (const field of ["type", "title"])
    if (!schemaHasProperty(root, schemaRef, field))
      report(
        propertyMessage(redocly, field),
        isObject(getProp(schema.value, "properties")) ? [...schema.path, "properties", field] : schema.path,
      )
}

/** A response (with its key at its referencing site) checked against RFC 7807, the problem details media type. */
export interface ProblemResponse {
  readonly key: unknown
  readonly value: unknown
  readonly path: JsonPath
}

/** RFC 7807 problem details of a 4xx response: `own` reports on the response's key, `report` at absolute paths. */
export const problemResponse = (
  request: NativeRuleRequest,
  response: ProblemResponse,
  root: unknown,
  reports: { readonly own: (message: string) => void; readonly at: AtKey },
): void => {
  if (!/4[Xx0-9]{2}/.test(String(response.key))) return
  const content = getProp(response.value, "content")
  const written = getProp(content, PROBLEM_JSON)
  if (!isObject(content) || !written) {
    reports.own(
      worded(
        request,
        "Response `4xx` must have content-type `application/problem+json`.",
        `Response ${quote(response.key)} has no ${quote(PROBLEM_JSON)} content`,
      ),
    )
    return
  }
  const target = getProp(written, "$ref") === undefined ? undefined : resolveRef(root, written)
  const media = target ?? { value: written, path: [...response.path, "content", PROBLEM_JSON] }
  problemDetails(root, media, isRedocly(request), reports.at)
}
