// Members of the document and its Info object, ported natively from Spectral's rules on the resolved tree
// (spectral-rulesets 1.23.1, Apache-2.0) and parser-js's (`@asyncapi/parser`, Apache-2.0): `info-description`,
// `info-summary`, `info-contact-properties`, `api-tags`, `latest-version`, `default-content-type` and `api-id-uri`.

import { getProp, type Format } from "@aspec/lint-core"
import {
  aas2,
  aas2_0,
  aas2_1,
  aas2_2,
  aas2_3,
  aas2_4,
  aas2_5,
  aas2_6,
  aas3,
  arazzo1_0,
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
} from "@aspec/lint-model"
import { missing, quote } from "../messages.ts"
import type { NativeRuleImplementation } from "../types.ts"
import { member, type Place } from "./resolved.ts"
import {
  documentRule,
  implementation,
  invalidOption,
  isAsyncApi3,
  optionsOf,
  requireNestedTruthy,
  requireTruthy,
  type Check,
  type Run,
} from "./support.ts"

const OPENAPI_FORMATS: readonly Format[] = [oas2, oas3, oas3_0, oas3_1, oas3_2]
const ASYNCAPI_2_MINORS: readonly Format[] = [aas2_6, aas2_5, aas2_4, aas2_3, aas2_2, aas2_1, aas2_0]

/** A member of the Info object that must be truthy (Spectral's field `info.<name>` at the root). */
const infoMember =
  (name: string): Check =>
  (run) => {
    requireNestedTruthy(run, "info", name, missing("Info", name))
  }

export const infoDescription = implementation(["openapi", "asyncapi", "arazzo"], {}, () =>
  documentRule({
    name: "info-description",
    families: ["openapi", "asyncapi", "arazzo"],
    formats: [...OPENAPI_FORMATS, aas2, aas3, arazzo1_0],
    check: infoMember("description"),
  }),
)

export const infoSummary = implementation(["arazzo"], {}, () =>
  documentRule({ name: "info-summary", families: ["arazzo"], formats: [arazzo1_0], check: infoMember("summary") }),
)

// ---------------------------------------------------------------------------------------------------------------
// info-contact-properties
// ---------------------------------------------------------------------------------------------------------------

const CONTACT_DEFAULTS = { properties: ["name", "url", "email"] }

const stringList = (rule: string, name: string, value: unknown): string[] => {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string"))
    throw invalidOption(rule, `"${name}" must be an array of strings`)
  return value.map(String)
}

export const infoContactProperties = implementation(["openapi", "asyncapi"], CONTACT_DEFAULTS, (request) => {
  const options = optionsOf(request, CONTACT_DEFAULTS)
  const properties = stringList("info-contact-properties", "properties", options["properties"])
  const checkContact = (run: Run, contact: Place): void => {
    for (const name of properties) requireTruthy(run, contact, name, missing("Contact", name))
  }
  return documentRule({
    name: "info-contact-properties",
    families: ["openapi", "asyncapi"],
    formats: [...OPENAPI_FORMATS, aas2, aas3],
    options,
    check: (run) => {
      const info = member(run.root, run.document, "info")
      const contact = info === undefined ? undefined : member(run.root, info, "contact")
      if (contact !== undefined) checkContact(run, contact)
    },
    positions: [{ steps: ["info", "contact"], check: checkContact }],
  })
})

// ---------------------------------------------------------------------------------------------------------------
// api-tags
// ---------------------------------------------------------------------------------------------------------------

/** OpenAPI: `tags` is a non-empty array (Spectral's schema). */
const openApiTags = (run: Run): void => {
  const message = 'API "tags" is missing, empty or not an array'
  const tags = member(run.root, run.document, "tags")
  if (tags === undefined) run.report(run.document.path, message)
  else if (!Array.isArray(tags.value) || tags.value.length === 0) run.report(tags.path, message)
}

/** AsyncAPI: `tags` of the document (2.x) or of its Info object (3.x) is truthy. */
const asyncApiTags = (run: Run): void => {
  if (!isAsyncApi3(run)) return requireTruthy(run, run.document, "tags", missing("API", "tags"))
  const info = member(run.root, run.document, "info")
  if (info !== undefined) requireTruthy(run, info, "tags", missing("API", "tags"))
}

export const apiTags = implementation(["openapi", "asyncapi"], {}, () =>
  documentRule({
    name: "api-tags",
    families: ["openapi", "asyncapi"],
    formats: [...OPENAPI_FORMATS, aas2, aas3],
    check: (run) => {
      if (getProp(run.document.value, "asyncapi") === undefined) openApiTags(run)
      else asyncApiTags(run)
    },
  }),
)

// ---------------------------------------------------------------------------------------------------------------
// AsyncAPI document members
// ---------------------------------------------------------------------------------------------------------------

/** A truthy member of an AsyncAPI 2.x document (parser-js's `asyncapi-id`, `asyncapi-defaultContentType`). */
const asyncApiMember = (name: string, field: string): NativeRuleImplementation =>
  implementation(["asyncapi"], {}, () =>
    documentRule({
      name,
      families: ["asyncapi"],
      formats: ASYNCAPI_2_MINORS,
      check: (run) => {
        requireTruthy(run, run.document, field, missing("AsyncAPI document", field))
      },
    }),
  )

export const apiIdUri = asyncApiMember("api-id-uri", "id")
export const defaultContentType = asyncApiMember("default-content-type", "defaultContentType")

const LATEST_DEFAULTS = { latest: "3.1.0" }

/** The document's `asyncapi` is the latest version (option `latest`, a version string). */
export const latestVersion = implementation(["asyncapi"], LATEST_DEFAULTS, (request) => {
  const options = optionsOf(request, LATEST_DEFAULTS)
  const latest = options["latest"]
  if (typeof latest !== "string" || latest === "") throw invalidOption("latest-version", '"latest" must be a version')
  const message = `AsyncAPI version #{{print("value")}} is not the latest, ${quote(latest)}`
  return documentRule({
    name: "latest-version",
    families: ["asyncapi"],
    formats: [aas2, aas3],
    options,
    check: (run) => {
      const version = member(run.root, run.document, "asyncapi")
      if (version !== undefined && version.value !== latest) run.report(version.path, message)
    },
  })
})
