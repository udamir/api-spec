// One schema prepared for validation: its compiler and root node, and what Ajv would report before validating
// (an indexing error, "schema is invalid", a compile error). Validation runs a verdict pass first and builds error
// objects only for invalid values.

import { compileIssue } from "./compile-issue.ts"
import type { Compiler } from "./compiler.ts"
import type { SNode } from "./node.ts"
import { State } from "./state.ts"
import type { AjvError, CompileIssue } from "./types.ts"
import { validate } from "./validate.ts"
import { SCOPE_NONE } from "./constants.ts"
import type { FallbackTarget } from "./fallback.ts"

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
    this.issue = issues.always ?? compileIssue(compiler, root)
    this.once = issues.always === null ? issues.once : null
    this.declined = declined
    this.st = new State(compiler)
    this.st.refPaths = compiler.applyRefSiblings
  }

  /** The meta-schema issue on the first call, then `null`. */
  takeFirstIssue(): CompileIssue | null {
    const issue = this.once
    this.once = null
    return issue
  }

  /** Ajv's errors for `value`, `null` when valid, or the error Ajv's generated code throws (stack overflow). */
  errors(value: unknown, allErrors: boolean): AjvError[] | CompileIssue | null {
    this.st.scope = SCOPE_NONE
    return validateWith(this.st, this.root, value, allErrors)
  }
}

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
  if (validate(root, value, st)) return null
  st.startErrors(root)
  validate(root, value, st)
  const errors = st.errors
  st.errors = []
  return errors
}
