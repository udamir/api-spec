// Per-call validation state and Ajv's error construction. The verdict pass (`collect = false`) never touches the
// paths or the error list; the error pass keeps the data path and schema path as stacks and builds error objects
// exactly as Ajv does (`instancePath`, `schemaPath`, `keyword`, `params`, `message`).

import { escapePointerToken, type Segment } from "@fast-lint/core"
import { SCOPE_NONE } from "./constants.ts"
import type { NodeSource, SNode } from "./node.ts"
import type { AjvError } from "./types.ts"

export class State {
  allErrors = false
  collect = false
  /** Depth of composite rules (anyOf, oneOf, contains, propertyNames, if): errors there are kept, not returned. */
  composite = 0
  errors: AjvError[] = []
  /** An error ended the current Ajv function (`returnErrors`): nothing more is reported until a call returns. */
  returned = false
  readonly dpath: Segment[] = []
  spath: string[] = ["#"]
  scope = SCOPE_NONE
  nullableMessage = false
  /** Ajv's schema paths across references (standalone schemas); `false` follows Spectral's resolved tree. */
  refPaths = false
  propertyName: string | undefined = undefined
  readonly source: NodeSource
  /** `$dynamicAnchor` registrations of the current call (first registration wins, as in Ajv). */
  readonly anchors = new Map<string, SNode>()
  /** The node Ajv compiled as the current function (`validateName`), for `$dynamicRef` without a known anchor. */
  env: SNode | null = null
  constructor(source: NodeSource) {
    this.source = source
  }

  /** Prepares a verdict pass. */
  reset(allErrors: boolean, root: SNode): void {
    this.allErrors = allErrors
    this.collect = false
    this.composite = 0
    this.propertyName = undefined
    this.env = root
    if (this.anchors.size > 0) this.anchors.clear()
  }

  /** Prepares the error pass after an invalid verdict. */
  startErrors(root: SNode): void {
    this.collect = true
    this.composite = 0
    this.errors = []
    this.returned = false
    this.dpath.length = 0
    this.spath = ["#"]
    this.propertyName = undefined
    this.env = root
    if (this.anchors.size > 0) this.anchors.clear()
  }
}

/** Ajv's `instancePath` of the current data position. */
export const instancePath = (st: State): string => {
  let out = ""
  for (const segment of st.dpath) out += `/${typeof segment === "number" ? segment : escapePointerToken(segment)}`
  return out
}

/** An error object for `keyword` at the current position. */
export const makeError = (st: State, keyword: string, params: Record<string, unknown>, message: string): AjvError => {
  const error: AjvError = {
    instancePath: instancePath(st),
    schemaPath: `${st.spath.join("/")}/${keyword}`,
    keyword,
    params,
    message,
  }
  if (st.propertyName !== undefined) error.propertyName = st.propertyName
  return error
}

/** Ajv's `reportError`: outside composite rules and without allErrors, the error ends the function. */
export const report = (st: State, error: AjvError): void => {
  if (st.composite === 0 && !st.allErrors) {
    st.errors.length = 0
    st.returned = true
  }
  st.errors.push(error)
}

/**
 * Ajv's `reportExtraError` (anyOf, oneOf, if, propertyNames): the error is added to the others, and outside composite
 * rules without allErrors the function returns them all.
 */
export const append = (st: State, keyword: string, params: Record<string, unknown>, message: string): void => {
  st.errors.push(makeError(st, keyword, params, message))
  if (st.composite === 0 && !st.allErrors) st.returned = true
}

/** Reports `keyword` at the current position. */
export const fail = (st: State, keyword: string, params: Record<string, unknown>, message: string): void => {
  report(st, makeError(st, keyword, params, message))
}

/** A keyword check: false when the keyword fails (reported in the error pass). */
export type Check<K, D> = (k: K, data: D, st: State) => boolean

/** Runs every check (allErrors in the error pass) and tells whether all passed. */
export const allPass = <K, D>(checks: readonly Check<K, D>[], k: K, data: D, st: State): boolean => {
  let valid = true
  for (const check of checks) if (!check(k, data, st)) valid = false
  return valid
}
