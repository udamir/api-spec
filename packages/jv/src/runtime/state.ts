// Per-call validation state and the error construction. The verdict pass (`collect = false`) never touches the
// paths or the error list; the error pass keeps the data path and schema path as stacks and builds error objects
// in the standard error shape (`instancePath`, `schemaPath`, `keyword`, `params`, `message`).

import { escapePointerToken, type Segment } from "../core/base.ts"
import { SCOPE_NONE } from "../core/constants.ts"
import type { Programs, PropsProgram } from "../evaluation/ops.ts"
import type { NodeSource, SNode } from "../compile/node.ts"
import type { ValidationError } from "../core/types.ts"
import { MAX_DEPTH } from "./overflow.ts"

/** Reads a member of the validated data by name. */
export type MemberReader = (data: Readonly<Record<string, unknown>>, name: string) => unknown

/** `data[name]` with plain property access (inherited members included). */
export const member: MemberReader = (data, name) => Reflect.get(data, name)

/** An own member of the data, `undefined` for an inherited one (`ownPropertiesOnly`). */
export const ownMember: MemberReader = (data, name) => (Object.hasOwn(data, name) ? data[name] : undefined)

export class State {
  allErrors = false
  collect = false
  /** Depth of composite rules (anyOf, oneOf, contains, propertyNames, if): errors there are kept, not returned. */
  composite = 0
  errors: ValidationError[] = []
  /** Depth of error-pass reruns of composites that failed their verdict run (verdict.ts): no nested verdict runs. */
  rebuilding = 0
  /** An error ended the current schema function: nothing more is reported until a call returns. */
  returned = false
  /**
   * `errorMessage` removes errors, and with allErrors a subschema is valid when the error count did not change,
   * so schemas with `errorMessage` validate in one error pass where validity is that count.
   */
  counted = false
  /**
   * A valid verdict pass is the final verdict. Not with `errorMessage` child messages (`properties`, `items`), which
   * take errors by data path from anywhere in the function, nor where the replay of evaluated properties changes a
   * callee's static object: then one error pass decides, as a single run would.
   */
  verdictFirst = true
  /** Evaluated properties and items are replayed at run time (eval-props.ts): the programs of the schema's nodes. */
  programs: Programs | null = null
  /** The program of the node being validated, the code location, the evaluation variables of the current function. */
  prog: PropsProgram | null = null
  loc = ""
  slots = new Map<string, unknown>()
  /** The evaluated properties and items the last function called exposes. */
  callee: unknown = undefined
  calleeItems: unknown = undefined
  readonly dpath: Segment[] = []
  /** Per data path segment: built from a run-time key (see kw-error-message.ts). */
  readonly dynamic: boolean[] = []
  /** Length of `dpath` when the current schema function was called (its `instancePath` argument). */
  fnDepth = 0
  /**
   * Error pass: the data at each level (`propertyNames` adds the key as a level), for the message templates of
   * `errorMessage` (the keys of the levels reached through a property or item are `dpath`); where the current
   * function starts in it.
   */
  readonly dvals: unknown[] = []
  /**
   * The `properties` indexes of the objects being validated (kw-object.ts), one region per object on a shared stack:
   * a nested object pushes above and truncates back to where it started. Only an error thrown out of a pass leaves
   * entries behind, which a region never reads (it starts at the current length); `validateWith` drops them.
   */
  readonly present: number[] = []
  fnLevel = 0
  spath: string[] = ["#"]
  scope = SCOPE_NONE
  /** Nesting of `validate` calls (left high when an error escapes; reset by every pass). */
  depth = 0
  nullableMessage = false
  /** Schema paths across references (standalone schemas); `false` follows the resolved tree (references inlined). */
  refPaths = false
  propertyName: string | undefined = undefined
  readonly source: NodeSource
  /** `$dynamicAnchor` registrations of the current call (the first registration wins). */
  readonly anchors = new Map<string, SNode>()
  /** The node compiled as the current function, for `$dynamicRef` without a known anchor. */
  env: SNode | null = null
  /** `multipleOfPrecision` (`undefined`: the quotient must be an integer). */
  precision: number | undefined = undefined
  /** Nesting of `validate` calls at which validation stops with the overflow (`maxDepth`). */
  maxDepth = MAX_DEPTH
  /** How members of the data are read by name: plain access, or own members only (`ownPropertiesOnly`). */
  read: MemberReader = member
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
    this.rebuilding = 0
    this.errors = []
    this.returned = false
    this.dpath.length = 0
    this.dynamic.length = 0
    this.fnDepth = 0
    this.dvals.length = 0
    this.fnLevel = 0
    this.spath = ["#"]
    this.propertyName = undefined
    this.env = root
    if (this.anchors.size > 0) this.anchors.clear()
  }
}

/** The `instancePath` (JSON pointer) of the current data position. */
export const instancePath = (st: State): string => {
  let out = ""
  for (const segment of st.dpath) out += `/${typeof segment === "number" ? segment : escapePointerToken(segment)}`
  return out
}

/** An error object for `keyword` at the current position. */
export const makeError = (
  st: State,
  keyword: string,
  params: Record<string, unknown>,
  message: string,
): ValidationError => {
  const error: ValidationError = {
    instancePath: instancePath(st),
    schemaPath: `${st.spath.join("/")}/${keyword}`,
    keyword,
    params,
    message,
  }
  if (st.propertyName !== undefined) error.propertyName = st.propertyName
  return error
}

/** Reports an error: outside composite rules and without allErrors, the error ends the function. */
export const report = (st: State, error: ValidationError): void => {
  if (st.composite === 0 && !st.allErrors) {
    st.errors.length = 0
    st.returned = true
  }
  st.errors.push(error)
}

/**
 * Reports a summary error (anyOf, oneOf, if, propertyNames): the error is added to the others, and outside composite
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
