// Specification rules of OpenAPI 3.x (C4b, Redocly's `spec-*` rules; natively Redocly's predicates):
// `spec-components-invalid-map-name`, `spec-no-invalid-xml-combinations`, `spec-discriminator-defaultMapping`,
// `spec-no-invalid-additionalOperations`, `spec-no-invalid-encoding-combinations`, `spec-no-invalid-tag-parents`,
// `spec-example-values`. Redocly 2.87.0 `rules/oas3/spec-*.ts` (MIT, see NOTICE).

import {
  getArray,
  getProp,
  getString,
  hasOwn,
  isObject,
  isObjectLike,
  type ModelNode,
  type NativeRuleContext,
} from "@aspec/lint-core"
import { noMatch, notAllowed, notDefined, quote } from "../messages.ts"
import { reportAt } from "./schemas.ts"
import { implementation, isRedocly, keysOf, oasVersion, printed, refTarget, resolveRef, worded } from "./support.ts"
import type { NativeRuleRequest, RuleBody } from "./types.ts"
import { seenSet } from "./walk.ts"

type Seen = ReturnType<typeof seenSet>

/** A body that checks each object of its kinds once (Redocly's top-level visitors). */
const once = (on: readonly string[], check: (node: ModelNode, context: NativeRuleContext) => void): RuleBody<Seen> => ({
  on,
  create: seenSet,
  check: (node, context, seen) => {
    if (seen.first(node.value)) check(node, context)
  },
})

const COMPONENT_MAPS = [
  "schemas",
  "parameters",
  "responses",
  "examples",
  "requestBodies",
  "headers",
  "securitySchemes",
  "links",
  "callbacks",
]
const NAME_PATTERN = "^[a-zA-Z0-9\\.\\-_]+$"
/** The same expression without escapes, as the native message shows it. */
const NAME_PATTERN_TEXT = "^[a-zA-Z0-9._-]+$"

const mapNamesBody = (request: NativeRuleRequest): RuleBody => ({
  on: ["oas:Components"],
  check: (node, context) => {
    const pattern = new RegExp(NAME_PATTERN)
    for (const map of COMPONENT_MAPS) {
      const entries = getProp(node.value, map)
      for (const key of keysOf(entries)) {
        if (pattern.test(key)) continue
        const value = getProp(entries, key)
        const target =
          getString(value, "$ref") === undefined ? { path: [...node.path, map, key] } : resolveRef(context.root, value)
        if (target !== undefined)
          reportAt(context, node, {
            message: worded(
              request,
              `The map key in ${map} "${key}" does not match the regular expression "${NAME_PATTERN}"`,
              noMatch("Component name", key, NAME_PATTERN_TEXT),
            ),
            path: target.path,
            onKey: true,
          })
      }
    }
  },
})

const xmlBody = (request: NativeRuleRequest): RuleBody<Seen> =>
  once(["oas:XML"], (node, context) => {
    if (oasVersion(context.root) !== "oas3_2" || getProp(node.value, "nodeType") === undefined) return
    for (const field of ["attribute", "wrapped"])
      if (getProp(node.value, field) !== undefined)
        context.report({
          message: worded(
            request,
            `Remove the deprecated \`${field}\` field, because \`nodeType\` replaces it.`,
            `XML ${quote(field)} is deprecated; "nodeType" replaces it`,
          ),
          path: [field],
          onKey: true,
        })
  })

/** Redocly's `isDiscriminatorPropertyRequired`: required here, in an `allOf` branch, or in every `oneOf`/`anyOf` one. */
const requiredIn = (root: unknown, schema: unknown, name: string, visited: Set<unknown>): boolean => {
  const target = getString(schema, "$ref") === undefined ? schema : resolveRef(root, schema)?.value
  if (!isObject(target) || visited.has(target)) return true
  visited.add(target)
  const branch = (item: unknown): boolean => requiredIn(root, item, name, visited)
  const list = (keyword: string): readonly unknown[] | undefined => getArray(target, keyword)
  const tests = [
    () => list("required")?.includes(name),
    () => list("allOf")?.some(branch),
    () => list("oneOf")?.every(branch),
    () => list("anyOf")?.every(branch),
  ]
  return tests.some((test) => test() === true)
}

const defaultMappingBody = (request: NativeRuleRequest): RuleBody<Seen> =>
  once(["oas:Schema"], (node, context) => {
    const discriminator = getProp(node.value, "discriminator")
    const name = getProp(discriminator, "propertyName")
    if (typeof name !== "string" || name === "") return
    const mapping = getProp(discriminator, "defaultMapping")
    if (mapping === undefined) {
      if (!requiredIn(context.root, node.value, name, new Set()))
        context.report({
          message: worded(
            request,
            `Discriminator with optional property '${name}' must include a defaultMapping field.`,
            `Discriminator property ${quote(name)} is optional and the discriminator has no "defaultMapping"`,
          ),
          path: ["discriminator"],
        })
      return
    }
    const names = keysOf(getProp(getProp(context.root, "components"), "schemas"))
    const text = printed(mapping)
    if (refTarget(context.root, text) === undefined && !names.includes(text))
      context.report({
        message: worded(
          request,
          `defaultMapping value '${text}' does not point to an existing schema component.`,
          `Discriminator default mapping ${quote(mapping)} does not name a schema component`,
        ),
        path: ["discriminator", "defaultMapping"],
      })
  })

const OWN_FIELD_METHODS = ["GET", "PUT", "POST", "DELETE", "OPTIONS", "HEAD", "PATCH", "TRACE", "QUERY"]

const misplaced = (request: NativeRuleRequest, key: string): string =>
  worded(
    request,
    `The \`${key}\` operation must be defined in the \`${key.toLowerCase()}\` field, not in \`additionalOperations\`.`,
    notAllowed(`Operation ${quote(key)}`, `in "additionalOperations"; use ${quote(key.toLowerCase())}`),
  )

/** Operations of `additionalOperations`, and those written next to a path item's `$ref` (Redocly walks the siblings). */
const additionalOperationsBody = (request: NativeRuleRequest): RuleBody<Seen> =>
  once(["oas:Operation", "oas:Reference"], (node, context) => {
    if (node.kind === "oas:Reference") {
      for (const key of keysOf(getProp(node.value, "additionalOperations")))
        if (OWN_FIELD_METHODS.includes(key))
          context.report({ message: misplaced(request, key), path: ["additionalOperations", key], onKey: true })
      return
    }
    const key = node.key
    if (typeof key === "string" && OWN_FIELD_METHODS.includes(key) && node.path.at(-2) === "additionalOperations")
      context.report({ message: misplaced(request, key), onKey: true })
  })

const encodingBody = (request: NativeRuleRequest): RuleBody<Seen> =>
  once(["oas:MediaType", "oas:Encoding"], (node, context) => {
    const value = node.value
    if (!isObjectLike(value) || !hasOwn(value, "encoding")) return
    if (hasOwn(value, "prefixEncoding") || hasOwn(value, "itemEncoding"))
      context.report({
        message: worded(
          request,
          "The 'encoding' field cannot be used together with 'prefixEncoding' or 'itemEncoding'.",
          notAllowed('"encoding"', 'together with "prefixEncoding" or "itemEncoding"'),
        ),
        path: ["encoding"],
        onKey: true,
      })
  })

/** Redocly seeds the visited names with the characters of the tag's name (`new Set(tag.name)`); natively its name. */
const tagParentsBody = (request: NativeRuleRequest): RuleBody<Seen> =>
  once(["oas:Tag"], (node, context) => {
    const parent = getProp(node.value, "parent")
    if (parent === undefined) return
    const tags = getProp(context.root, "tags")
    const list: unknown[] = [tags].flat()
    const parentOf = (name: unknown): unknown =>
      getProp(
        list.find((tag) => getProp(tag, "name") === name),
        "parent",
      )
    if (!list.some((tag) => getProp(tag, "name") === parent)) {
      context.report({
        message: worded(
          request,
          `Tag parent '${printed(parent)}' is not defined in the API description.`,
          notDefined("Tag parent", parent, 'the root "tags"'),
        ),
        path: ["parent"],
      })
      return
    }
    const name = String(getProp(node.value, "name"))
    const visited = new Set<unknown>(isRedocly(request) ? name : [name])
    for (let current: unknown = parent; current !== undefined; current = parentOf(current)) {
      if (visited.has(current)) {
        context.report({
          message: worded(
            request,
            `Circular reference detected in tag parent hierarchy for tag '${name}'.`,
            `Tag ${quote(name)} has a circular chain of parents`,
          ),
          path: ["parent"],
        })
        return
      }
      visited.add(current)
    }
  })

const EXAMPLE_EXCLUSIVE = [
  ["value", "externalValue"],
  ["value", "dataValue"],
  ["value", "serializedValue"],
  ["externalValue", "serializedValue"],
] as const

const exampleValuesBody = (request: NativeRuleRequest): RuleBody<Seen> =>
  once(["oas:Example"], (node, context) => {
    for (const [field, other] of EXAMPLE_EXCLUSIVE)
      if (getProp(node.value, field) !== undefined && getProp(node.value, other) !== undefined)
        context.report({
          message: worded(
            request,
            `The '${field}' and '${other}' fields of an Example Object are mutually exclusive.`,
            `Example has both ${quote(field)} and ${quote(other)}`,
          ),
          path: [field],
          onKey: true,
        })
  })

export const SPEC_RULES = {
  "spec-components-invalid-map-name": implementation(
    "spec-components-invalid-map-name",
    "spec-components-invalid-map-name",
    mapNamesBody,
  ),
  "spec-no-invalid-xml-combinations": implementation(
    "spec-no-invalid-xml-combinations",
    "spec-no-invalid-xml-combinations",
    xmlBody,
  ),
  "spec-discriminator-defaultMapping": implementation(
    "spec-discriminator-defaultMapping",
    "spec-discriminator-defaultMapping",
    defaultMappingBody,
  ),
  "spec-no-invalid-additionalOperations": implementation(
    "spec-no-invalid-additionalOperations",
    "spec-no-invalid-additionalOperations",
    additionalOperationsBody,
  ),
  "spec-no-invalid-encoding-combinations": implementation(
    "spec-no-invalid-encoding-combinations",
    "spec-no-invalid-encoding-combinations",
    encodingBody,
  ),
  "spec-no-invalid-tag-parents": implementation(
    "spec-no-invalid-tag-parents",
    "spec-no-invalid-tag-parents",
    tagParentsBody,
  ),
  "spec-example-values": implementation("spec-example-values", "spec-example-values", exampleValuesBody),
}
