// `operation-description`, `operation-summary` and `parameter-description`: operations and parameters are documented.
// Chapter 15: operation-description and parameter-description Spectral's predicate (a truthy member) on every
// operation and parameter of OpenAPI and AsyncAPI; operation-summary Redocly's rule (OpenAPI). Redocly's profile:
// OpenAPI only, its messages and locations, OpenAPI 3.0 `x-webhooks` under its vendor facet.

import { getProp, getString, type NativeRule } from "@aspec/lint-core"
import { objectRule, xWebhookOperationObjects, xWebhookParameters, type ObjectCheck } from "./operations.ts"
import {
  API,
  emptyField,
  implementation,
  isRedocly,
  missingField,
  OPENAPI,
  REDOCLY_DOCS,
  resolveOptions,
} from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"
import { empty, missing, quote } from "../messages.ts"

/** Redocly's `validateDefinedAndNonEmpty` on an object of a Redocly type. */
export const redoclyMember =
  (type: string, field: string): ObjectCheck =>
  (value, report) => {
    const member = getProp(value, field)
    if (member === undefined) report({ message: missingField(type, field), path: [field], onKey: true })
    else if (!member) report({ message: emptyField(type, field), path: [field], onKey: true })
  }

/** A truthy member, with the native messages. */
export const nativeMember =
  (subject: (value: unknown) => string, field: string): ObjectCheck =>
  (value, report) => {
    const member = getProp(value, field)
    if (member) return
    const message = member === "" ? empty(subject(value), field) : missing(subject(value), field)
    report({ message, path: [field], onKey: true })
  }

const operationDocs = (name: string, field: string, families: typeKind) =>
  implementation({
    create: (request: NativeRuleRequest): NativeRule => {
      resolveOptions(request, {}, {})
      const redocly = isRedocly(request)
      return objectRule(request, {
        name,
        on: redocly || families === "oas" ? ["oas:Operation"] : ["oas:Operation", "asyncapi:Operation"],
        families: redocly || families === "oas" ? OPENAPI : API,
        documentationUrl: redocly ? `${REDOCLY_DOCS}/oas/${name}` : null,
        check: redocly ? redoclyMember("Operation", field) : nativeMember(() => "Operation", field),
        xWebhooks: xWebhookOperationObjects,
      })
    },
  })

type typeKind = "oas" | "api"

export const operationDescription = operationDocs("operation-description", "description", "api")
export const operationSummary = operationDocs("operation-summary", "summary", "oas")

// ---------------------------------------------------------------------------------------------------------------
// parameter-description
// ---------------------------------------------------------------------------------------------------------------

/** Redocly: no `description` member at the parameter's key, a falsy one at the member. */
export const redoclyParameter: ObjectCheck = (value, report) => {
  const description = getProp(value, "description")
  if (description === undefined) report({ message: "Parameter object description must be present.", onKey: true })
  else if (!description)
    report({ message: "Parameter object description must be non-empty string.", path: ["description"] })
}

export const parameterName = (value: unknown): string => {
  const name = getString(value, "name")
  return name === undefined ? "Parameter" : `Parameter ${quote(name)}`
}

export const parameterDescription = implementation({
  create: (request: NativeRuleRequest): NativeRule => {
    resolveOptions(request, {}, {})
    const redocly = isRedocly(request)
    return objectRule(request, {
      name: "parameter-description",
      on: redocly ? ["oas:Parameter"] : ["oas:Parameter", "asyncapi:Parameter"],
      families: redocly ? OPENAPI : API,
      documentationUrl: redocly ? `${REDOCLY_DOCS}/oas/parameter-description` : null,
      check: redocly ? redoclyParameter : nativeMember(parameterName, "description"),
      xWebhooks: xWebhookParameters,
    })
  },
})
