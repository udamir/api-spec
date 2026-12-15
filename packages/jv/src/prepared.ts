// One schema prepared for validation: its compiler and root node, and what Ajv would report before validating
// (an indexing error, "schema is invalid", a compile error). Validation runs a verdict pass first and builds error
// objects only for invalid values.

import { rootIssue } from "./compile-issue.ts"
import { someNode } from "./replay.ts"
import type { Compiler } from "./compiler.ts"
import type { SNode } from "./node.ts"
import { ownMember, State } from "./state.ts"
import type { Core } from "./parameters.ts"
import type { AjvError, CompileIssue } from "./types.ts"
import { validate } from "./validate.ts"
import { AjvCodeError } from "./eval-run.ts"
import { SCOPE_NONE } from "./constants.ts"
import { issueOf, STACK_OVERFLOW } from "./overflow.ts"
import { OP_DECLARE, OP_DECLARE_CALL, OP_ITEMS, type Op, type Programs, type PropsProgram } from "./eval-ops.ts"

/** What Ajv reports before validating: on every compile, or only on the first one. */
export interface PreparationIssues {
  readonly always: CompileIssue | null
  readonly once: CompileIssue | null
}

/**
 * A schema prepared by `SchemaValidator.prepare`: an opaque handle of `@api-spec/jv`'s public API (the validator caches
 * it and validates with it). Its members and constructor are internal (stripped from the published types).
 */
export class PreparedSchema {
  /** @internal */
  readonly compiler: Compiler
  /** @internal */
  readonly root: SNode
  /**
   * What Ajv throws on every compile of this schema, or `null`.
   * @internal
   */
  readonly issue: CompileIssue | null
  /**
   * What Ajv throws only on the first compile: its meta-schema check runs after the schema is cached, so a later
   * compile of the same schema object in the same instance skips it (Spectral reports it once per document).
   */
  private once: CompileIssue | null
  private readonly st: State

  private constructor(compiler: Compiler, root: SNode, issues: PreparationIssues) {
    this.compiler = compiler
    this.root = root
    this.issue = issues.always ?? rootIssue(compiler, root)
    this.once = issues.always === null ? issues.once : null
    this.st = new State(compiler)
    this.st.refPaths = compiler.applyRefSiblings
    const [messages, childMessages] = errorMessagesBelow(compiler, root)
    this.st.counted = compiler.errorMessages && messages
    this.st.verdictFirst = !childMessages
  }

  /**
   * The prepared schema of `root` on `compiler`, with what Ajv reports before validating.
   * @internal
   */
  static of(compiler: Compiler, root: SNode, issues: PreparationIssues): PreparedSchema {
    return new PreparedSchema(compiler, root, issues)
  }

  /**
   * The meta-schema issue on the first call, then `null`.
   * @internal
   */
  takeFirstIssue(): CompileIssue | null {
    const issue = this.once
    this.once = null
    return issue
  }

  /**
   * Replays Ajv's run-time evaluated properties and items with these programs (eval-props.ts).
   * @internal
   */
  replay(programs: Programs | null): void {
    this.st.programs = programs
    if (programs !== null && aliases(programs)) this.st.verdictFirst = false
  }

  /**
   * The validation state's engine parameters: Ajv's `multipleOfPrecision`, the depth limit, how data members are read.
   * @internal
   */
  tune(core: Pick<Core, "multipleOfPrecision" | "maxDepth" | "ownPropertiesOnly">): void {
    tuneState(this.st, core)
  }

  /**
   * Ajv's errors for `value`, `null` when valid, or the error Ajv's generated code throws (stack overflow).
   * @internal
   */
  errors(value: unknown, allErrors: boolean): AjvError[] | CompileIssue | null {
    this.st.scope = SCOPE_NONE
    return validateWith(this.st, this.root, value, allErrors)
  }
}

/** Sets the engine parameters a validation state reads. */
export const tuneState = (
  st: State,
  core: Pick<Core, "multipleOfPrecision" | "maxDepth" | "ownPropertiesOnly">,
): void => {
  st.precision = core.multipleOfPrecision
  st.maxDepth = core.maxDepth
  if (core.ownPropertiesOnly) st.read = ownMember
}

/** Whether some node below `root` has `errorMessage`, and whether one has child messages; one walk. */
const errorMessagesBelow = (compiler: Compiler, root: SNode): readonly [boolean, boolean] => {
  let messages = false
  let childMessages = false
  someNode(compiler, root, (node) => {
    if (node.em === null) return false
    messages = true
    childMessages = (node.em.props ?? node.em.items) !== null
    return childMessages
  })
  return [messages, childMessages]
}

/**
 * True when a variable that holds a callee's `evaluated.props` receives keys: Ajv's code then changes the callee's
 * static object for every later call, so only the one error pass replays Ajv's sequence of operations.
 */
const aliases = (programs: Programs): boolean => {
  const ops = programs
    .values()
    .flatMap(allOps)
    .filter((op) => op.kind < OP_ITEMS)
  const calls = new Set(ops.filter((op) => op.kind === OP_DECLARE_CALL).map((op) => op.slot.id))
  return ops.some((op) => op.kind !== OP_DECLARE_CALL && op.kind !== OP_DECLARE && calls.has(op.slot.id))
}

const allOps = (p: PropsProgram): readonly Op[] =>
  [
    p.ref,
    p.ifOps,
    p.thenOps,
    p.elseOps,
    p.props,
    p.pattern,
    p.tuple,
    ...p.dynamic.flat(),
    ...p.anyOf,
    ...p.oneOf,
    ...p.allOf,
    ...p.deps,
    ...p.depSchemas,
  ].flat()

/**
 * When the stack runs out inside V8's own machinery (a function compiled lazily at the limit), it can surface as a
 * `TypeError` ("undefined is not a function") instead of a `RangeError`; deep in the recursion it is the overflow.
 */
const DEEP = 256

/**
 * Runs the verdict pass and, for an invalid value, the error pass (`st.scope` is set by the caller). Endless
 * recursion through dynamic references overflows the stack in Ajv too; Spectral reports the RangeError's message.
 */
export const validateWith = (
  st: State,
  root: SNode,
  value: unknown,
  allErrors: boolean,
): AjvError[] | CompileIssue | null => {
  try {
    return passes(st, root, value, allErrors)
  } catch (error) {
    st.present.length = 0
    const issue = issueOf(error)
    if (issue !== undefined) return issue
    if (error instanceof TypeError && !(error instanceof AjvCodeError) && st.depth > DEEP) return STACK_OVERFLOW
    throw error
  }
}

const passes = (st: State, root: SNode, value: unknown, allErrors: boolean): AjvError[] | null => {
  st.reset(allErrors, root)
  if (st.verdictFirst && validate(root, value, st)) return null
  st.startErrors(root)
  st.dvals.push(value)
  validate(root, value, st)
  const errors = st.errors
  st.errors = []
  return errors.length === 0 ? null : errors
}
