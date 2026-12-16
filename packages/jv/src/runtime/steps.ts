// Schema-path steps of keywords. Steps without a data key are constants; steps whose data key changes per value are
// shared and get their key right before the error pass descends.

import { escapePointerToken, type Segment } from "../core/base.ts"
import { ITEMS_STEP, Step } from "../compile/node.ts"

export { ITEMS_STEP }

export const NOT_STEP = new Step("not", null)
export const IF_STEP = new Step("if", null)
export const THEN_STEP = new Step("then", null)
export const ELSE_STEP = new Step("else", null)
export const PROPERTY_NAMES_STEP = new Step("propertyNames", null)
export const ADDITIONAL_PROPERTIES_STEP = new Step("additionalProperties", "", true, true)
export const UNEVALUATED_PROPERTIES_STEP = new Step("unevaluatedProperties", "", false, true)
export const ADDITIONAL_ITEMS_STEP = new Step("additionalItems", 0, true, true)
export const CONTAINS_STEP = new Step("contains", 0, true, true)
export const UNEVALUATED_ITEMS_STEP = new Step("unevaluatedItems", 0, false, true)

/** A schema path segment escaped as a URI fragment (JSON pointer escaping, then percent-encoding). */
export const escapeFragment = (segment: Segment): string =>
  typeof segment === "number" ? String(segment) : encodeURIComponent(escapePointerToken(segment))

/** The step to `keyword/<segment>`, moving the data to `key` (or staying on the value with `null`). */
export const childStep = (keyword: string, segment: Segment, key: Segment | null, scoped = true): Step =>
  new Step(`${keyword}/${escapeFragment(segment)}`, key, scoped)
