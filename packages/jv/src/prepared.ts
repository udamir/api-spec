// One schema prepared for validation: its compiler and root node, and what Ajv would report before validating
// (an indexing error, "schema is invalid", a compile error). Validation runs a verdict pass first and builds error
// objects only for invalid values.

import { compileIssue } from "./compile-issue.ts"
import { someNode } from "./decline.ts"
import type { Compiler } from "./compiler.ts"
import type { SNode } from "./node.ts"
import { State } from "./state.ts"
import type { AjvError, CompileIssue } from "./types.ts"
import { validate } from "./validate.ts"
import { SCOPE_NONE } from "./constants.ts"
import type { FallbackTarget } from "./fallback.ts"
import { OP_DECLARE, OP_DECLARE_CALL, type Op, type PropsProgram } from "./eval-props.ts"

/** What Ajv reports before validating: on every compile, or only on the first one. */
export interface PreparationIssues {
  readonly always: CompileIssue | null
  readonly once: CompileIssue | null
}

export class PreparedSchema implements FallbackTarget {
  readonly compiler: Compiler
  readonly root: SNode
  /** The Spectral Ajv instance (`draft4`, `auto`, `draft2019-09`, `draft2020-12`). */
  instance = "auto"
  /** What Ajv throws on every compile of this schema, or `null`. */
  readonly issue: CompileIssue | null
  /**
   * What Ajv throws only on the first compile: its meta-schema check runs after the schema is cached, so a later
   * compile of the same schema object in the same instance skips it (Spectral reports it once per document).
   */
  private once: CompileIssue | null
  /** The keyword the interpreter declines (the Ajv fallback validates this schema), or `null`. */
  readonly declined: string | null
  private readonly st: State

  get schema(): unknown {
    return this.root.raw
  }

  get unicodeRegExp(): boolean {
    return this.compiler.unicodeRegExp
  }

  /** The validator that prepared the schema (owner of the fallback's Ajv instances). */
  owner: object = this
  /** Schemas the validator knows by key. */
  known: readonly (readonly [string, unknown])[] = []

  constructor(compiler: Compiler, root: SNode, issues: PreparationIssues, declined: string | null) {
    this.compiler = compiler
    this.root = root
    // A declined `errorMessage` (a template, a value ajv-errors' meta-schema rejects) can be what Ajv's compile throws
    // first, so Ajv reports the keyword compile errors of such a schema.
    this.issue = issues.always ?? (declined === "errorMessage" ? null : compileIssue(compiler, root))
    this.once = issues.always === null ? issues.once : null
    this.declined = declined
    this.st = new State(compiler)
    this.st.refPaths = compiler.applyRefSiblings
    this.st.counted = compiler.errorMessages && someNode(compiler, root, (node) => node.em !== null)
    this.st.verdictFirst = !someNode(
      compiler,
      root,
      (node) => node.em !== null && (node.em.props ?? node.em.items) !== null,
    )
  }

  /** The meta-schema issue on the first call, then `null`. */
  takeFirstIssue(): CompileIssue | null {
    const issue = this.once
    this.once = null
    return issue
  }

  /** Replays Ajv's run-time evaluated properties with these programs (eval-props.ts). */
  replay(programs: ReadonlyMap<SNode, PropsProgram> | null): void {
    this.st.programs = programs
    if (programs !== null && aliases(programs)) this.st.verdictFirst = false
  }

  /** Ajv's errors for `value`, `null` when valid, or the error Ajv's generated code throws (stack overflow). */
  errors(value: unknown, allErrors: boolean): AjvError[] | CompileIssue | null {
    this.st.scope = SCOPE_NONE
    return validateWith(this.st, this.root, value, allErrors)
  }
}

/**
 * True when a variable that holds a callee's `evaluated.props` receives keys: Ajv's code then changes the callee's
 * static object for every later call, so only the one error pass replays Ajv's sequence of operations.
 */
const aliases = (programs: ReadonlyMap<SNode, PropsProgram>): boolean => {
  const ops = [...programs.values()].flatMap(allOps)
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
    ...p.dynamic.flat(),
    ...p.anyOf,
    ...p.oneOf,
    ...p.allOf,
    ...p.deps,
    ...p.depSchemas,
  ].flat()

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
    if (!(error instanceof RangeError)) throw error
    return { missing: false, message: error.message }
  }
}

const passes = (st: State, root: SNode, value: unknown, allErrors: boolean): AjvError[] | null => {
  st.reset(allErrors, root)
  if (st.verdictFirst && validate(root, value, st)) return null
  st.startErrors(root)
  validate(root, value, st)
  const errors = st.errors
  st.errors = []
  return errors.length === 0 ? null : errors
}
