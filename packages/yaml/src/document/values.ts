// Scalar values of `parseDocument`: as `parse` reads them, or in the JSON model with its warnings. Where `parse`
// throws for a tagged scalar that does not fit its tag, the document records the error and keeps the text.

import type { Scalar } from "../parse/schema.ts"
import { isKnownTag, scalarValue } from "../parse/tags.ts"
import { YamlSyntaxError } from "../scanner/input/syntax-error.ts"
import { PLAIN } from "../scanner/tokens/queue.ts"
import type { ComposerBase } from "./composer-base.ts"
import { inexactInteger, strictValue } from "./json-model.ts"

/**
 * A scalar's value as `parse` reads it; a tag the schema does not know is an `unknown-tag` warning (on `start`,
 * `end`), and an error `parse` throws (a value that does not fit its tag, a plain scalar the JSON schema does not
 * resolve) is recorded, the value then being the text. An integer a number cannot hold exactly is read rounded, with
 * an `inexact-integer` warning (10.2.1.3: truncated with a warning).
 */
export const looseValue = (c: ComposerBase, start: number, end: number): Scalar => {
  const p = c.p
  const tag = p.tag
  if (tag !== undefined) {
    if (!isKnownTag(tag, c.schema)) c.issueAt("unknown-tag", true, start, end)
    return checkedValue(c, start, end)
  }
  if (p.style !== PLAIN) return p.value()
  const value = c.resolve(p.value())
  if (typeof value !== "number") return value === undefined ? checkedValue(c, start, end) : value
  if (!Number.isSafeInteger(value)) rounded(c, value, start, end)
  return value
}

/** A tagged scalar's value (or a plain one the schema does not resolve), its error recorded. */
const checkedValue = (c: ComposerBase, start: number, end: number): Scalar => {
  const p = c.p
  try {
    return scalarValue(p, c.resolve, c.schema)
  } catch (error) {
    /* v8 ignore next -- only syntax errors are thrown on input */
    if (!(error instanceof YamlSyntaxError)) throw error
    c.issues.push({ code: error.code, message: bare(error), warning: false, row: -1, start, end, related: undefined })
    return p.value()
  }
}

/** An `inexact-integer` warning for an integer of the core or JSON schema that a number holds rounded. */
const rounded = (c: ComposerBase, value: number, start: number, end: number): void => {
  const text = c.p.value()
  if (!Number.isInteger(value) || !INTEGER.test(text)) return
  if (BigInt(text.replace(/^\+/, "")) !== BigInt(value)) c.issueAt("inexact-integer", true, start, end)
}

const INTEGER = /^(?:[-+]?[0-9]+|0x[0-9a-fA-F]+|0o[0-7]+)$/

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
