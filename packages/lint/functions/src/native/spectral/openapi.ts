// OpenAPI rules of Spectral's `spectral:oas` that read the resolved tree, ported natively: `oas2-api-host`,
// `oas2-api-schemes`, `oas2-discriminator`, `oas2-anyOf`, `oas2-oneOf`, `oas2-operation-formData-consume-check`,
// `oas3-callbacks-in-callbacks`, `oas3_1-callbacks-in-webhook`, `oas3_1-servers-in-webhook` and
// `oas3_2-no-deprecated-xml-attribute` (spectral-rulesets 1.23.1, Apache-2.0). Same results as Spectral's rules, with
// fast-lint's wording; none has options.

import { isObject, isObjectLike, type Format } from "@aspec/lint-core"
import { oas2, oas3, oas3_1, oas3_2 } from "@aspec/lint-model"
import type { NativeRuleImplementation } from "../types.ts"
import { notAllowed } from "../messages.ts"
import { member, members, placesAt, type Place } from "./resolved.ts"
import {
  documentRule,
  implementation,
  requireTruthy,
  type Check,
  type Position,
  type Run,
  type Step,
} from "./support.ts"
import { resolvedObjects } from "./walk.ts"

const OPENAPI = ["openapi"] as const
const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"]

/** A rule without options on OpenAPI documents of `formats` (a path rule where it has positions). */
const openApiRule = (
  name: string,
  formats: readonly Format[],
  check: Check,
  positions?: readonly Position[],
): NativeRuleImplementation =>
  implementation(OPENAPI, {}, () =>
    documentRule({ name, families: OPENAPI, formats, check, ...(positions === undefined ? {} : { positions }) }),
  )

/** A check of each place `chains` reach: the model engine's walk of them, the tree engine's positions. */
const atPlaces = (
  name: string,
  formats: readonly Format[],
  chains: readonly (readonly Step[])[],
  check: (run: Run, place: Place) => void,
): NativeRuleImplementation =>
  openApiRule(
    name,
    formats,
    (run) => {
      for (const steps of chains) for (const place of placesAt(run.root, run.document, steps)) check(run, place)
    },
    chains.map((steps) => ({ steps, check })),
  )

/** Reports every place `chains` reach (Spectral's `undefined` function: the member must not be there). */
const forbidden = (
  name: string,
  formats: readonly Format[],
  message: string,
  ...chains: (readonly Step[])[]
): NativeRuleImplementation =>
  atPlaces(name, formats, chains, (run, place) => {
    run.report(place.path, message)
  })

export const oas2ApiHost = openApiRule("oas2-api-host", [oas2], (run) => {
  requireTruthy(run, run.document, "host", 'API has no "host"')
})

/** `schemes`: a non-empty array of strings (Spectral's schema: the first error only). */
export const oas2ApiSchemes = openApiRule("oas2-api-schemes", [oas2], (run) => {
  const message = 'API "schemes" is missing, empty or not an array of strings'
  const schemes = member(run.root, run.document, "schemes")
  if (schemes === undefined) return run.report(run.document.path, message)
  if (!Array.isArray(schemes.value) || schemes.value.length === 0) return run.report(schemes.path, message)
  const item = members(run.root, schemes).find((place) => typeof place.value !== "string")
  if (item !== undefined) run.report(item.path, message)
})

// ---------------------------------------------------------------------------------------------------------------
// oas2-discriminator
// ---------------------------------------------------------------------------------------------------------------

/** `oasDiscriminator` on a definition with a string `discriminator`: it names a property, and a required one. */
const checkDiscriminator = (run: Run, schema: Place): void => {
  const name = member(run.root, schema, "discriminator")?.value
  if (typeof name !== "string") return
  const properties = member(run.root, schema, "properties")
  if (!namesProperty(properties, name))
    run.report((properties ?? schema).path, 'Discriminator property is not defined in the schema\'s "properties"')
  const required = member(run.root, schema, "required")
  const names = required === undefined ? undefined : listValues(run, required)
  if (names === undefined || !names.includes(name))
    run.report((required ?? schema).path, 'Discriminator property is not in the schema\'s "required" list')
}

/** `properties` is an object (or array) with a member of that name. */
const namesProperty = (properties: Place | undefined, name: string): boolean =>
  properties !== undefined && isObjectLike(properties.value) && Object.keys(properties.value).includes(name)

/** The items of an array place, resolved; undefined for another value. */
const listValues = (run: Run, place: Place): unknown[] | undefined =>
  Array.isArray(place.value) ? members(run.root, place).map((item) => item.value) : undefined

export const oas2Discriminator = atPlaces("oas2-discriminator", [oas2], [["definitions", "*"]], (run, schema) => {
  if (isObject(schema.value) && member(run.root, schema, "discriminator")?.value) checkDiscriminator(run, schema)
})

// ---------------------------------------------------------------------------------------------------------------
// oas2-anyOf, oas2-oneOf, oas3_2-no-deprecated-xml-attribute: anywhere in the document
// ---------------------------------------------------------------------------------------------------------------

/** `$..<keyword>`: every member of that name in the resolved tree (the root's own included). */
const keywordAnywhere = (name: string, keyword: string): NativeRuleImplementation => {
  const message = notAllowed(`"${keyword}"`, "in OpenAPI 2.0")
  const report = (run: Run, place: Place): void => {
    run.report(place.path, message)
  }
  return openApiRule(
    name,
    [oas2],
    (run) => {
      for (const object of resolvedObjects(run.root, run.entry)) {
        const found = Array.isArray(object.value) ? undefined : member(run.root, object, keyword)
        if (found !== undefined) run.report(found.path, message)
      }
    },
    [
      { steps: [keyword], check: report },
      { steps: ["**", keyword], check: report },
    ],
  )
}

export const oas2AnyOf = keywordAnywhere("oas2-anyOf", "anyOf")
export const oas2OneOf = keywordAnywhere("oas2-oneOf", "oneOf")

/** An `xml` that is not an object, or one whose `attribute` is `true` (Spectral's schema `not { attribute: true }`). */
const deprecatedXml = (run: Run, xml: Place): boolean =>
  !isObject(xml.value) || member(run.root, xml, "attribute")?.value === true

const XML_MESSAGE = 'XML "attribute" is deprecated in OpenAPI 3.2; use "nodeType"'

export const oas3_2NoDeprecatedXmlAttribute = openApiRule(
  "oas3_2-no-deprecated-xml-attribute",
  [oas3_2],
  (run) => {
    for (const object of resolvedObjects(run.root, run.entry)) {
      // `$..[?(@ && @.xml)].xml`: objects below the root whose `xml` is truthy
      if (!object.nested || Array.isArray(object.value)) continue
      const xml = member(run.root, object, "xml")
      if (xml?.value && deprecatedXml(run, xml)) run.report(xml.path, XML_MESSAGE)
    }
  },
  [
    {
      steps: ["**", "xml"],
      check: (run, xml) => {
        if (xml.value && deprecatedXml(run, xml)) run.report(xml.path, XML_MESSAGE)
      },
    },
  ],
)

// ---------------------------------------------------------------------------------------------------------------
// oas2-operation-formData-consume-check
// ---------------------------------------------------------------------------------------------------------------

const FORM_CONSUMES = /(application\/x-www-form-urlencoded|multipart\/form-data)/

/** `oasOpFormDataConsumeCheck` on an operation with `consumes` and `parameters` arrays. */
const formDataWithoutForm = (run: Run, operation: Place): boolean => {
  if (!isObject(operation.value)) return false
  const consumes = member(run.root, operation, "consumes")
  const parameters = member(run.root, operation, "parameters")
  const types = consumes === undefined ? undefined : listValues(run, consumes)
  if (types === undefined || parameters === undefined || !Array.isArray(parameters.value)) return false
  const formData = members(run.root, parameters).some((param) => member(run.root, param, "in")?.value === "formData")
  return formData && !FORM_CONSUMES.test(types.join(","))
}

export const oas2OperationFormDataConsumeCheck = atPlaces(
  "oas2-operation-formData-consume-check",
  [oas2],
  [["paths", "*", METHODS]],
  (run, operation) => {
    if (formDataWithoutForm(run, operation))
      run.report(operation.path, 'Operation has "formData" parameters, but "consumes" has no form media type')
  },
)

// ---------------------------------------------------------------------------------------------------------------
// Callbacks and servers where OpenAPI does not allow them
// ---------------------------------------------------------------------------------------------------------------

export const oas3CallbacksInCallbacks = forbidden(
  "oas3-callbacks-in-callbacks",
  [oas3],
  notAllowed('"callbacks"', "in a callback"),
  ["paths", "*", METHODS, "callbacks", "*", "*", "*", "callbacks"],
)

export const oas3_1CallbacksInWebhook = forbidden(
  "oas3_1-callbacks-in-webhook",
  [oas3_1, oas3_2],
  notAllowed('"callbacks"', "in a webhook"),
  ["webhooks", "*", "*", "callbacks"],
)

export const oas3_1ServersInWebhook = forbidden(
  "oas3_1-servers-in-webhook",
  [oas3_1, oas3_2],
  notAllowed('"servers"', "in a webhook"),
  ["webhooks", "servers"],
  ["webhooks", "*", "*", "servers"],
)
