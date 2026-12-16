// `path-template-ambiguous`: no request path matches two templates that neither is the more specific of (Paths Object:
// "When matching URLs, concrete (non-templated) paths would be matched before their templated counterparts"). That
// order decides between `/pets/mine` and `/pets/{id}`; it cannot decide between `/{kind}/mine` and `/pets/{id}`, where
// each template is concrete in a segment the other has a variable in. Templates that are the same path with other
// variable names are left to `path-template-unique`.

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { parsedOverlap, parseTemplate, type Template } from "../../shared/paths/index.ts"
import { pathsDocument } from "../support/operation.ts"
import { pathsTree, type PathKey } from "./keys.ts"

/** True when each template is concrete in a segment where the other has a variable (templates of one length). */
const neitherMoreSpecific = (a: Template, b: Template): boolean => {
  const concreteA = a.segments.some((segment, index) => !segment.variable && b.segments[index]?.variable === true)
  const concreteB = b.segments.some((segment, index) => !segment.variable && a.segments[index]?.variable === true)
  return concreteA && concreteB
}

/**
 * Every pair of templates that overlap, are not the same template and neither is the more specific of, in the order
 * of the later template and then the earlier one. Each template is parsed once, and only templates with as many
 * segments are compared (others cannot overlap).
 */
const ambiguousPairs = (keys: readonly PathKey[]): [PathKey, PathKey][] => {
  const pairs: [PathKey, PathKey][] = []
  const byLength = new Map<number, { readonly key: PathKey; readonly template: Template }[]>()
  for (const key of keys) {
    const template = parseTemplate(key.key)
    const length = template.segments.length
    const earlier = byLength.get(length)
    if (earlier === undefined) byLength.set(length, [{ key, template }])
    else {
      for (const before of earlier)
        if (
          parsedOverlap(template, before.template) &&
          template.key !== before.template.key &&
          neitherMoreSpecific(template, before.template)
        )
          pairs.push([key, before.key])
      earlier.push({ key, template })
    }
  }
  return pairs
}

export const pathTemplateAmbiguous = defineNativeRule({
  id: "path-template-ambiguous",
  category: "design",
  families: ["openapi"],
  recommended: true,
  summary: "No request path matches two templates that neither is the more specific of",
  rule: {
    messages: { ambiguous: "Path {path} and {other} can match the same request" },
    paths: {
      openapi: pathsTree((keys, ctx) => {
        for (const [{ key, at }, { key: other }] of ambiguousPairs(keys))
          ctx.report({ message: ctx.message("ambiguous", { path: quote(key), other: quote(other) }), at })
      }),
    },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument("  /pets/{id}: {}\n  /{kind}/mine: {}\n"),
      messages: ['Path "/{kind}/mine" and "/pets/{id}" can match the same request'],
    },
    { kind: "valid", document: pathsDocument("  /pets/{id}: {}\n  /pets/mine: {}\n") },
  ],
})
