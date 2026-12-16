// The schemas the input-validation rules check: on the request side of the API (parameters and request bodies, a
// referenced schema at each of its request sites), each written place reported once.

import type { NodeView } from "../../../core/index.ts"
import { isRequestSide, SCHEMA_KINDS } from "../support/schemas.ts"

/** The kind targets of an input-validation rule: schema positions, visited once per site so the side is the site's. */
export const INPUT_TARGETS = { kinds: SCHEMA_KINDS, once: false } as const

/** The visit checks the node: a schema on the request side. */
export const isInput = (node: NodeView): boolean => isRequestSide(node)
