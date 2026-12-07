// `operation-tags`, `operation-tag-defined` and `operation-singular-tag`: an OpenAPI operation has tags, each declared
// in the root tag list, and at most one. Chapter 15: operation-tags Spectral's predicate (a non-empty array) on every
// operation the specification defines (paths, callbacks, 3.1+ webhooks); the other two common to every vendor. Under
// the Redocly profile both halves are Redocly's `operation-tag-defined` (`missing`: no tags, `undeclared`). Class L
// tree rules: the check of the visited operation; Redocly's `null` operations of path items at the path item.

import { getProp, isObject, type NativeRule } from "../../../core/index.ts"
import { objectPort, xWebhookOperationObjects, type ObjectCheck } from "./operations.ts"
import { implementation, isRedocly, nativeRule, OPENAPI, REDOCLY_DOCS, resolveOptions } from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"
import { notDefined } from "../messages.ts"

const OPERATION = ["oas:Operation"]
const TAG_DEFINED_DOCS = `${REDOCLY_DOCS}/oas/operation-tag-defined`

export const nativeTags: ObjectCheck = (operation, report) => {
  const tags = getProp(operation, "tags")
  if (!Array.isArray(tags) || tags.length === 0)
    report({
      message: Array.isArray(tags) ? 'Operation has an empty "tags"' : 'Operation has no "tags"',
      path: ["tags"],
      onKey: true,
    })
}

/** Redocly: falsy `tags` (an empty array passes). */
export const redoclyTags: ObjectCheck = (operation, report) => {
  if (!getProp(operation, "tags")) report({ message: "Operation tags should be defined", onKey: true })
}

export const operationTags = implementation({
  create: (request: NativeRuleRequest): NativeRule => {
    resolveOptions(request, {}, {})
    const redocly = isRedocly(request)
    const tree = objectPort(request, {
      kinds: OPERATION,
      check: redocly ? redoclyTags : nativeTags,
      xWebhooks: xWebhookOperationObjects,
      ...(redocly ? { nullOperations: { message: "Operation tags should be defined", onKey: true } } : {}),
    })
    return nativeRule(
      "operation-tags",
      { families: OPENAPI, documentationUrl: redocly ? TAG_DEFINED_DOCS : null },
      tree,
    )
  },
})

const declaredCache = new WeakMap<object, ReadonlySet<unknown>>()

/** The names of the root tag list (Redocly: `name` of each item, as written), once per document. */
export const declaredTags = (root: unknown): ReadonlySet<unknown> => {
  if (!isObject(root)) return new Set()
  const cached = declaredCache.get(root)
  if (cached !== undefined) return cached
  const tags = getProp(root, "tags")
  const names = new Set(Array.isArray(tags) ? tags.map((tag: unknown) => getProp(tag, "name")) : [])
  declaredCache.set(root, names)
  return names
}

export const undeclared =
  (redocly: boolean): ObjectCheck =>
  (operation, report, root) => {
    const tags = getProp(operation, "tags")
    if (!Array.isArray(tags)) return
    const declared = declaredTags(root)
    tags.forEach((tag: unknown, i) => {
      if (declared.has(tag)) return
      const message = redocly
        ? "Operation tags should be defined in global tags."
        : notDefined("Tag", tag, 'the root "tags"')
      report({ message, path: ["tags", i] })
    })
  }

export const operationTagDefined = implementation({
  create: (request: NativeRuleRequest): NativeRule => {
    resolveOptions(request, {}, {})
    const redocly = isRedocly(request)
    const tree = objectPort(request, {
      kinds: OPERATION,
      check: undeclared(redocly),
      xWebhooks: xWebhookOperationObjects,
    })
    const documentationUrl = redocly ? TAG_DEFINED_DOCS : null
    return nativeRule("operation-tag-defined", { families: OPENAPI, documentationUrl }, tree)
  },
})

export const singular =
  (redocly: boolean): ObjectCheck =>
  (operation, report) => {
    const tags = getProp(operation, "tags")
    if (!Array.isArray(tags) || tags.length <= 1) return
    const message = redocly
      ? "Operation `tags` object should have only one tag."
      : `Operation has ${tags.length} tags, more than 1`
    report({ message, path: ["tags"], onKey: true })
  }

export const operationSingularTag = implementation({
  create: (request: NativeRuleRequest): NativeRule => {
    resolveOptions(request, {}, {})
    const redocly = isRedocly(request)
    const tree = objectPort(request, {
      kinds: OPERATION,
      check: singular(redocly),
      xWebhooks: xWebhookOperationObjects,
    })
    const documentationUrl = redocly ? `${REDOCLY_DOCS}/oas/operation-singular-tag` : null
    return nativeRule("operation-singular-tag", { families: OPENAPI, documentationUrl }, tree)
  },
})
