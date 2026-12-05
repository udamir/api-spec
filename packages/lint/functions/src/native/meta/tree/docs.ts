// `operation-description`, `operation-summary` and `parameter-description` as tree rules (class L): the v1 checks of
// `../docs.ts` on the visited object.

import { nativeMember, parameterName, redoclyMember, redoclyParameter } from "../docs.ts"
import { xWebhookOperationObjects, xWebhookParameters } from "../operations.ts"
import { isRedocly } from "../support.ts"
import type { Port } from "./support.ts"
import { objectPort } from "./operations.ts"

const operationDocs =
  (field: string, families: "oas" | "api"): Port =>
  (request) => {
    const redocly = isRedocly(request)
    return objectPort(request, {
      kinds: redocly || families === "oas" ? ["oas:Operation"] : ["oas:Operation", "asyncapi:Operation"],
      check: redocly ? redoclyMember("Operation", field) : nativeMember(() => "Operation", field),
      xWebhooks: xWebhookOperationObjects,
    })
  }

export const operationDescription = operationDocs("description", "api")
export const operationSummary = operationDocs("summary", "oas")

export const parameterDescription: Port = (request) => {
  const redocly = isRedocly(request)
  return objectPort(request, {
    kinds: redocly ? ["oas:Parameter"] : ["oas:Parameter", "asyncapi:Parameter"],
    check: redocly ? redoclyParameter : nativeMember(parameterName, "description"),
    xWebhooks: xWebhookParameters,
  })
}
