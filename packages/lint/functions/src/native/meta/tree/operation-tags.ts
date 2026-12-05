// `operation-tags`, `operation-tag-defined` and `operation-singular-tag` as tree rules (class L): the v1 checks of
// `../operation-tags.ts` on the visited operation; Redocly's `null` operations of path items at the path item.

import { nativeTags, redoclyTags, singular, undeclared } from "../operation-tags.ts"
import { xWebhookOperationObjects } from "../operations.ts"
import { isRedocly } from "../support.ts"
import { objectPort } from "./operations.ts"
import type { Port } from "./support.ts"

const OPERATION = ["oas:Operation"]

export const operationTags: Port = (request) => {
  const redocly = isRedocly(request)
  return objectPort(request, {
    kinds: OPERATION,
    check: redocly ? redoclyTags : nativeTags,
    xWebhooks: xWebhookOperationObjects,
    ...(redocly ? { nullOperations: { message: "Operation tags should be defined", onKey: true } } : {}),
  })
}

export const operationTagDefined: Port = (request) =>
  objectPort(request, { kinds: OPERATION, check: undeclared(isRedocly(request)), xWebhooks: xWebhookOperationObjects })

export const operationSingularTag: Port = (request) =>
  objectPort(request, { kinds: OPERATION, check: singular(isRedocly(request)), xWebhooks: xWebhookOperationObjects })
