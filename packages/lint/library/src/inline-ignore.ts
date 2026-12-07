// Inline suppressions written in JSON and YAML documents (design 14 §14.5, D-58): vacuum's `x-lint-ignore` member, a
// rule id or a list of them on any object, suppresses those rules' results at the object and below it (at the root:
// in the whole document), as vacuum 0.43.0 applies it (`motor/inline_ignore.go`). The ids match results by rule name,
// result code or canonical id. Only documents whose text has the member are walked.

import { parseDocument, type TextDocument } from "@api-spec/lint-adapters"
import { isObjectLike, type JsonPath, type SuppressionDirective } from "@api-spec/lint-core"

const KEY = "x-lint-ignore"

/** The rule ids an `x-lint-ignore` value names: one id, or a list of ids. */
const idsOf = (value: unknown): string[] =>
  [value].flat().filter((item): item is string => typeof item === "string" && item !== "")

/** The directives of every `x-lint-ignore` member in a document's data. */
export const lintIgnoreDirectives = (data: unknown): SuppressionDirective[] => {
  const directives: SuppressionDirective[] = []
  const seen = new Set<unknown>()
  const walk = (value: unknown, path: JsonPath): void => {
    if (!isObjectLike(value) || seen.has(value)) return
    seen.add(value)
    const rules = Array.isArray(value) ? [] : idsOf(Reflect.get(value, KEY))
    if (rules.length > 0) directives.push({ path, rules, cascade: true })
    for (const [key, item] of Object.entries(value)) walk(item, [...path, Array.isArray(value) ? Number(key) : key])
  }
  walk(data, [])
  return directives
}

/** A JSON or YAML document parsed, with its `x-lint-ignore` directives. */
export const parseText = (text: string, source: string | null): TextDocument => {
  const document = parseDocument(text, source)
  if (!text.includes(KEY)) return document
  const directives = lintIgnoreDirectives(document.data)
  return directives.length === 0
    ? document
    : { ...document, directives: [...(document.directives ?? []), ...directives] }
}
