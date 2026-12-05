// Per-call validation state and Ajv's error construction. The verdict pass (`collect = false`) never touches the
// paths or the error list; the error pass keeps the data path and schema path as stacks and builds error objects
// exactly as Ajv does (`instancePath`, `schemaPath`, `keyword`, `params`, `message`).

import { escapePointerToken, type Segment } from "@fast-lint/core"
import { SCOPE_NONE } from "./constants.ts"
import type { Programs, PropsProgram } from "./eval-ops.ts"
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
  /**
   * ajv-errors' `errorMessage` removes errors, and Ajv's allErrors code takes a subschema as valid when the error
   * count did not change, so schemas with `errorMessage` validate in one error pass where validity is that count.
   */
  counted = false
  /**
   * A valid verdict pass is Ajv's verdict. Not with ajv-errors' child messages (`properties`, `items`), which take
   * errors by data path from anywhere in the function, nor where the replay of evaluated properties changes a
   * callee's static object: then one error pass decides, as Ajv's single run does.
   */
  verdictFirst = true
  /** Evaluated properties and items are replayed at run time (eval-props.ts): the programs of the schema's nodes. */
  programs: Programs | null = null
  /** The program of the node being validated, the code location, Ajv's `var props` of the current function. */
  prog: PropsProgram | null = null
  loc = ""
  slots = new Map<string, unknown>()
  /** `validate.evaluated.props` and `validate.evaluated.items` of the last function called. */
  callee: unknown = undefined
  calleeItems: unknown = undefined
  readonly dpath: Segment[] = []
  /** Per data path segment: Ajv's code builds it from a run-time key (see kw-error-message.ts). */
  readonly dynamic: boolean[] = []
  /** Length of `dpath` when the current Ajv function was called (its `instancePath` argument). */
  fnDepth = 0
  /**
   * Error pass: the data at each level (Ajv's `dataNames`; `propertyNames` adds the key as a level) and the keys of
   * the levels reached through a property or item (Ajv's `dataPathArr`), for ajv-errors' message templates; where the
   * current function starts in each.
   */
  readonly dvals: unknown[] = []
  readonly dkeys: Segment[] = []
  fnLevel = 0
  fnKeys = 0
  spath: string[] = ["#"]
  scope = SCOPE_NONE
  /** Nesting of `validate` calls (left high when an error escapes; reset by every pass). */
  depth = 0
  nullableMessage = false
  /** Ajv's schema paths across references (standalone schemas); `false` follows Spectral's resolved tree. */
  refPaths = false
  propertyName: string | undefined = undefined
  readonly source: NodeSource
  /** `$dynamicAnchor` registrations of the current call (first registration wins, as in Ajv). */
  readonly anchors = new Map<string, SNode>()
  /** The node Ajv compiled as the current function (`validateName`), for `$dynamicRef` without a known anchor. */
  env: SNode | null = null
  /** Ajv's `multipleOfPrecision` (`undefined`: the quotient must be an integer). */
  precision: number | undefined = undefined
  constructor(source: NodeSource) {
    this.source = source
  }

  /** Prepares a verdict pass. */
  reset(allErrors: boolean, root: SNode): void {
    this.allErrors = allErrors
    this.frame()
    this.collect = false
    this.depth = 0
    this.composite = 0
    this.propertyName = undefined
    this.env = root
    if (this.anchors.size > 0) this.anchors.clear()
  }

  /** A fresh call of the root function: no variables, no location. */
  private frame(): void {
    if (this.programs === null) return
    this.slots = new Map()
    this.loc = ""
    this.prog = null
  }

  /** Prepares the error pass after an invalid verdict. */
  startErrors(root: SNode): void {
    this.frame()
    this.collect = true
    this.depth = 0
    this.composite = 0
    this.errors = []
    this.returned = false
    this.dpath.length = 0
    this.dynamic.length = 0
    this.fnDepth = 0
    this.dvals.length = 0
    this.dkeys.length = 0
    this.fnLevel = 0
    this.fnKeys = 0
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
