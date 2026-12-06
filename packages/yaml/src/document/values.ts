// Scalar values of `parseDocument`: as `parse` reads them, or in the JSON model with its warnings. Where `parse`
// throws for a tagged scalar that does not fit its tag, the document records the error and keeps the text.

import type { Scalar } from "../parse/schema.ts"
import { isKnownTag, scalarValue } from "../parse/tags.ts"
import { YamlSyntaxError } from "../scanner/error.ts"
import { PLAIN } from "../scanner/tokens.ts"
import type { ComposerBase } from "./base.ts"
import { inexactInteger, strictValue } from "./strict.ts"

/**
 * A scalar's value as `parse` reads it; a tag the schema does not know is an `unknown-tag` warning (on `start`,
 * `end`), and an error `parse` throws (a value that does not fit its tag, a plain scalar the JSON schema does not
 * resolve) is recorded, the value then being the text.
 */
export const looseValue = (c: ComposerBase, start: number, end: number): Scalar => {
  const p = c.p
  const tag = p.tag
  if (tag === undefined && p.style !== PLAIN) return p.value()
  if (tag === undefined) {
    const value = c.resolve(p.value())
    if (value !== undefined) return value
  } else if (!isKnownTag(tag, c.schema)) c.issueAt("unknown-tag", true, start, end)
  try {
    return scalarValue(p, c.resolve, c.schema)
  } catch (error) {
    /* v8 ignore next -- only syntax errors are thrown on input */
    if (!(error instanceof YamlSyntaxError)) throw error
    c.issues.push({ code: error.code, message: bare(error), warning: false, row: -1, start, end, related: undefined })
    return p.value()
  }
}

/** A syntax error's message without the position the scanner appends. */
export const bare = (error: YamlSyntaxError): string => error.message.replace(/ at line \d+, column \d+$/, "")

/**
 * A scalar's value in the JSON model with its warnings, on `row`, in aspec's CLI's order: the anchor and the tag,
 * then nesting too deep (the value is null), a number that is not finite (null) or an inexact integer.
 */
export const strictScalar = (c: ComposerBase, row: number, depth: number): unknown => {
  c.props(row)
  if (depth > c.settings.maxDepth) {
    c.issue("too-deep", true, row)
    return null
  }
  const p = c.p
  const value = strictValue(p, c.resolve)
  if (typeof value !== "number" || Number.isSafeInteger(value)) return value
  if (!Number.isFinite(value)) {
    c.issue("non-finite-number", true, row)
    return null
  }
  if (inexactInteger(p.value(), value)) c.issue("inexact-integer", true, row)
  return value
}
