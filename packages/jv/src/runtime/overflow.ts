// Depth safety. The reference evaluation recurses once per schema level, and the RangeError its stack overflow
// throws ("Maximum call stack size exceeded") is reported as the schema's message. The interpreter recurses through
// several JavaScript frames per level, so it stops at a fixed nesting of `validate` calls instead of running into the
// real limit: the outcome then does not depend on how deep the caller's stack already is or on V8's tier, and no
// document or schema can make a public method throw. Errors V8 raises while compiling or running a regular expression
// (a pattern too large to compile) are reported the same way: an error thrown during validation becomes the message.

import type { CompileIssue } from "../core/types.ts"

/** The message of V8's stack overflow, reported as the schema's message on too deep a recursion. */
export const OVERFLOW_MESSAGE = "Maximum call stack size exceeded"

export const STACK_OVERFLOW: CompileIssue = { missing: false, message: OVERFLOW_MESSAGE }

/**
 * Nesting of `validate` calls at which validation stops with the overflow. Below what a cold (interpreted) run
 * reaches before V8's own limit from a shallow entry (about 780), so the outcome is the same in every tier.
 */
export const MAX_DEPTH = 640

/** The error the interpreter throws at `MAX_DEPTH` (a RangeError, like V8's). */
export const overflow = (): RangeError => new RangeError(OVERFLOW_MESSAGE)

/** What validation reports instead of throwing: a RangeError (the stack) or a SyntaxError (a regular expression). */
export const issueOf = (error: unknown): CompileIssue | undefined =>
  error instanceof RangeError || error instanceof SyntaxError ? { missing: false, message: error.message } : undefined
